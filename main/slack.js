// Slack: workspace sync, channel chat with threads, reactions and files, direct messages,
// creating, joining and leaving channels.
const { apiJson, jsonBody, collectPages, mapLimit, isMissingScope } = require('./api');
const { recordActivity } = require('./db');
const { handle, requireUser, requirePermission } = require('./ipc');
const { accessToken, requireSaved, markSynced } = require('./accounts');
const { parseChannelRef } = require('./slack-link');
const { createRequest, listRequests, openRequest, finishRequest } = require('./access-requests');

const API = 'https://slack.com/api';
const MAX_MEMBERS = 2000;
const MAX_CHANNELS = 500;
const MAX_CHANNELS_WITH_MEMBERS = 60; // one request per channel, so keep it bounded

/** Follows Slack's cursor pagination. */
function slackPages(url, key, token, maxItems) {
  return collectPages(async cursor => {
    const page = await apiJson(`${url}&limit=200${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, token);
    return { items: page[key] || [], next: page.response_metadata?.next_cursor || undefined };
  }, maxItems);
}

/** A Slack channel as OmniDesk keeps it. */
const channelRow = (ch, workspace) => ({
  id: `sl-${ch.id}`,
  name: `#${ch.name}`,
  workspace,
  linkedProject: ch.topic?.value || ch.purpose?.value || '',
  isPrivate: Boolean(ch.is_private),
  isMember: ch.is_member !== false,
  members: [],
  memberCount: ch.num_members ?? 0,
  messages: [],
  source: 'slack-live'
});

const displayName = user => user.real_name || user.profile?.display_name || user.name;
const listUsers = async token => {
  const { items, truncated } = await slackPages(`${API}/users.list?`, 'members', token, MAX_MEMBERS);
  return { users: items.filter(m => !m.deleted && !m.is_bot && m.id !== 'USLACKBOT'), truncated };
};

async function listChannels(token) {
  try {
    return await slackPages(`${API}/conversations.list?types=public_channel,private_channel&exclude_archived=true`, 'channels', token, MAX_CHANNELS);
  } catch (error) {
    // Without groups:read Slack refuses the whole request, so try public channels alone.
    if (!isMissingScope(error)) throw error;
    return slackPages(`${API}/conversations.list?types=public_channel&exclude_archived=true`, 'channels', token, MAX_CHANNELS);
  }
}

handle('sync-slack', async () => {
  const token = await accessToken('slack');
  const saved = requireSaved('slack');
  const auth = await apiJson(`${API}/auth.test`, token);
  const workspaceName = auth.team || saved.account?.workspace || 'Slack Workspace';
  const warnings = [];

  let members = [];
  try {
    const { users, truncated } = await listUsers(token);
    members = users.map(m => ({ id: m.id, name: displayName(m), email: m.profile?.email || '' }));
    if (truncated) warnings.push(`Only the first ${MAX_MEMBERS} Slack members are shown.`);
  } catch (error) {
    warnings.push(`Slack members: ${error.message}`);
    if (saved.account?.name) members = [{ id: saved.account.id, name: saved.account.name, email: saved.account.email || '' }];
  }

  const nameById = new Map(members.map(m => [m.id, m.name]));
  let channels = [];
  let missingChannelsScope = false;
  try {
    const { items, truncated } = await listChannels(token);
    if (truncated) warnings.push(`Only the first ${MAX_CHANNELS} Slack channels are shown.`);
    items.sort((a, b) => Number(b.is_member) - Number(a.is_member));
    let memberError = null;
    channels = await mapLimit(items, 4, async (ch, index) => {
      let names = null;
      if (index < MAX_CHANNELS_WITH_MEMBERS && !memberError) {
        try {
          const page = await apiJson(`${API}/conversations.members?channel=${encodeURIComponent(ch.id)}&limit=200`, token);
          names = (page.members || []).map(userId => nameById.get(userId)).filter(Boolean);
        } catch (error) { memberError = error; }
      }
      return { ...channelRow(ch, workspaceName), members: names || [], memberCount: ch.num_members ?? names?.length ?? 0 };
    });
    if (memberError) warnings.push(`Channel members: ${memberError.message}`);
  } catch (error) {
    if (isMissingScope(error)) missingChannelsScope = true;
    else warnings.push(`Slack channels: ${error.message}`);
  }

  return {
    workspace: { id: auth.team_id, name: workspaceName, url: auth.url },
    members,
    channels,
    missingChannelsScope,
    warnings,
    syncedAt: markSynced('slack')
  };
});

// Names for message authors; cached per token.
let userNames = { token: null, names: new Map() };
async function slackUserName(token, userId) {
  if (userNames.token !== token) userNames = { token, names: new Map() };
  if (userNames.names.has(userId)) return userNames.names.get(userId);
  let name = userId;
  try {
    name = displayName((await apiJson(`${API}/users.info?user=${encodeURIComponent(userId)}`, token)).user || {}) || userId;
  } catch { /* show the id when the name is not readable */ }
  userNames.names.set(userId, name);
  return name;
}

// Signed-in Slack user, to tell which reactions are your own; cached per token.
let me = { token: null, id: null };
async function myUserId(token) {
  if (me.token !== token) me = { token, id: (await apiJson(`${API}/auth.test`, token)).user_id };
  return me.id;
}

const SHOWN = x => !x.subtype || ['bot_message', 'thread_broadcast', 'file_share'].includes(x.subtype);
async function toMessages(token, list, myId) {
  const messages = [];
  for (const m of (list || []).filter(SHOWN)) {
    messages.push({
      ts: m.ts,
      threadTs: m.thread_ts || '',
      replyCount: m.reply_count || 0,
      author: m.user ? await slackUserName(token, m.user) : (m.username || m.bot_profile?.name || 'Bot'),
      text: m.text || '',
      time: new Date(Number(m.ts) * 1000).toISOString(),
      reactions: (m.reactions || []).map(r => ({ name: r.name, count: r.count || (r.users || []).length, mine: (r.users || []).includes(myId) })),
      files: (m.files || []).filter(f => f.permalink).slice(0, 10).map(f => ({ name: f.name || f.title || 'File', type: f.pretty_type || f.filetype || '', url: f.permalink }))
    });
  }
  return messages;
}

const rawChannel = channelId => {
  const id = String(channelId || '').replace(/^sl-/, '');
  if (!/^[CGD][A-Z0-9]{6,}$/.test(id)) throw new Error('This is not a Slack conversation.');
  return id;
};
const validTs = ts => /^\d{6,12}\.\d{1,8}$/.test(String(ts || ''));

handle('slack-thread', async ({ channelId, ts }) => {
  if (!validTs(ts)) throw new Error('This message is not valid.');
  const token = await accessToken('slack');
  try {
    const res = await apiJson(`${API}/conversations.replies?channel=${encodeURIComponent(rawChannel(channelId))}&ts=${encodeURIComponent(ts)}&limit=100`, token);
    return { messages: await toMessages(token, res.messages, await myUserId(token)) };
  } catch (error) {
    if (isMissingScope(error)) return { messages: [], missingScope: error.needed || 'channels:history' };
    throw error;
  }
});

const EMOJI = new Set(['+1', 'white_check_mark', 'eyes', 'tada', 'heart', 'raised_hands', 'joy', 'pray']);
handle('slack-react', async ({ channelId, ts, name, remove }) => {
  if (!validTs(ts) || !(EMOJI.has(name) || /^[a-z0-9_+-]{1,40}$/.test(String(name || '')))) throw new Error('This reaction is not valid.');
  const token = await accessToken('slack');
  try {
    await apiJson(`${API}/reactions.${remove ? 'remove' : 'add'}`, token, jsonBody('POST', { channel: rawChannel(channelId), timestamp: ts, name }));
  } catch (error) {
    if (isMissingScope(error)) return { missingScope: error.needed || 'reactions:write' };
    if (!['already_reacted', 'no_reaction'].includes(error.message)) throw error;
  }
  return { done: true };
});

handle('slack-leave-channel', async ({ channelId }) => {
  requireUser();
  const id = rawChannel(channelId);
  const token = await accessToken('slack');
  try {
    await apiJson(`${API}/conversations.leave`, token, jsonBody('POST', { channel: id }));
  } catch (error) {
    if (isMissingScope(error)) return { missingScope: error.needed || 'channels:write' };
    if (error.message === 'cant_leave_general') throw new Error('Nobody can leave the workspace\'s general channel.', { cause: error });
    if (error.message !== 'not_in_channel') throw error;
  }
  await recordActivity('slack', 'Left Slack channel', id);
  return { left: true };
});

// A direct message, for example a welcome note to a new hire. Needs im:write and chat:write.
handle('slack-direct-message', async ({ userId, text }) => {
  requireUser();
  const message = String(text || '').trim().slice(0, 3000);
  if (!message) throw new Error('Message is empty.');
  if (!/^[UW][A-Z0-9]{6,}$/.test(String(userId || ''))) throw new Error('This is not a Slack member.');
  const token = await accessToken('slack');
  try {
    const { channel } = await apiJson(`${API}/conversations.open`, token, jsonBody('POST', { users: userId }));
    await apiJson(`${API}/chat.postMessage`, token, jsonBody('POST', { channel: channel.id, text: message }));
  } catch (error) {
    if (isMissingScope(error)) return { missingScope: error.needed || 'im:write' };
    throw error;
  }
  await recordActivity('slack', 'Sent Slack direct message', message.slice(0, 120));
  return { sent: true };
});

handle('slack-channel-history', async ({ channelId, limit = 25 }) => {
  if (!String(channelId || '').startsWith('sl-')) return { messages: [], live: false };
  const token = await accessToken('slack');
  try {
    const res = await apiJson(`${API}/conversations.history?channel=${encodeURIComponent(String(channelId).slice(3))}&limit=${Math.min(Number(limit) || 25, 100)}`, token);
    const auth = await myUserId(token);
    const messages = await toMessages(token, res.messages, auth);
    return { messages: messages.reverse(), live: true };
  } catch (error) {
    if (isMissingScope(error)) return { messages: [], live: true, missingScope: error.needed || 'channels:history' };
    if (error.message === 'not_in_channel') return { messages: [], live: true, notMember: true };
    throw error;
  }
});

handle('slack-post-message', async ({ channelId, text, threadTs }) => {
  const message = String(text || '').trim().slice(0, 3000);
  if (!message) throw new Error('Message is empty.');
  if (!String(channelId || '').startsWith('sl-')) return { posted: false, live: false };
  const token = await accessToken('slack');
  try {
    await apiJson(`${API}/chat.postMessage`, token, jsonBody('POST', { channel: String(channelId).slice(3), text: message, ...(validTs(threadTs) ? { thread_ts: threadTs } : {}) }));
    await recordActivity('slack', threadTs ? 'Replied in a Slack thread' : 'Posted Slack message', message.slice(0, 120));
    return { posted: true, live: true };
  } catch (error) {
    if (isMissingScope(error)) return { posted: false, live: true, missingScope: error.needed || 'chat:write' };
    throw error;
  }
});

handle('slack-create-channel', async ({ name, isPrivate }) => {
  await requirePermission('slack.channel.create');
  // Slack allows lowercase letters, numbers, hyphens and underscores, up to 80 characters.
  const clean = String(name || '').trim().toLowerCase().replace(/^#/, '').replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
  if (!clean) throw new Error('Channel name needs at least one letter or number.');
  const token = await accessToken('slack');
  try {
    const { channel } = await apiJson(`${API}/conversations.create`, token, jsonBody('POST', { name: clean, is_private: Boolean(isPrivate) }));
    await recordActivity('slack', 'Created Slack channel', `#${channel.name}`);
    return { channel: { id: `sl-${channel.id}`, name: `#${channel.name}`, isPrivate: Boolean(channel.is_private) } };
  } catch (error) {
    if (isMissingScope(error)) return { missingScope: isPrivate ? 'groups:write' : 'channels:write' };
    if (error.message === 'name_taken') throw new Error(`Slack already has a channel called #${clean}.`, { cause: error });
    throw error;
  }
});

// Joining works for public channels of the connected workspace. For a private channel OmniDesk offers a
// join request instead (see access-requests.js), and a channel of another company comes through a
// Slack Connect invite, which is accepted in Slack itself.
handle('slack-join-channel', async ({ channel: input, channelId }) => {
  requireUser();
  // channelId: a channel OmniDesk already listed. input: what the person typed or pasted.
  const known = String(channelId || '').replace(/^sl-/, '');
  const ref = known ? { id: known } : parseChannelRef(input);
  if (!ref) throw new Error('Paste a Slack channel link, or type the channel name, such as #general.');
  const token = await accessToken('slack');
  const auth = await apiJson(`${API}/auth.test`, token);
  const workspace = auth.team || 'your Slack workspace';
  if (ref.team && ref.team !== auth.team_id) {
    throw new Error(`That link is from another Slack workspace. OmniDesk is connected to ${workspace}. A channel from another company is shared with a Slack Connect invite: accept it in Slack, then click Sync Slack here.`);
  }

  let id = ref.id;
  if (!id) {
    let items;
    try {
      ({ items } = await listChannels(token));
    } catch (error) {
      if (isMissingScope(error)) return { missingScope: 'channels:read' };
      throw error;
    }
    const found = items.find(c => c.name === ref.name);
    if (!found) throw new Error(`${workspace} has no public channel called #${ref.name}. For a private channel, ask one of its members to add you.`);
    if (found.is_private) return { canRequest: { channelId: found.id, reason: `#${found.name} is private.` } };
    id = found.id;
  }

  let joined;
  try {
    joined = await apiJson(`${API}/conversations.join`, token, jsonBody('POST', { channel: id }));
  } catch (error) {
    if (isMissingScope(error)) return { missingScope: error.needed || 'channels:write' };
    // A private channel looks the same as a missing one from outside, so both can be asked for.
    if (error.message === 'method_not_supported_for_channel_type') return { canRequest: { channelId: id, reason: 'This channel is private.' } };
    if (error.message === 'channel_not_found') return { canRequest: { channelId: id, reason: `OmniDesk cannot see this channel in ${workspace}. It may be private.` } };
    const why = {
      is_archived: 'This channel is archived, so nobody can join it.',
      restricted_action: 'Your Slack workspace does not allow you to join this channel.'
    }[error.message];
    if (why) throw new Error(why, { cause: error });
    throw error;
  }
  const ch = joined.channel || { id, name: ref.name || id };
  const already = joined.warning === 'already_in_channel' || joined.already_in_channel === true;
  if (!already) await recordActivity('slack', 'Joined Slack channel', `#${ch.name}`);
  return { channel: { ...channelRow({ ...ch, is_member: true }, workspace), memberCount: ch.num_members ?? 1 }, already };
});

// ---------------------------------------------------------------- join requests
handle('slack-request-join', async ({ channelId, note }) => {
  const id = String(channelId || '').replace(/^sl-/, '');
  if (!/^[CG][A-Z0-9]{6,}$/.test(id)) throw new Error('This is not a Slack channel ID.');
  const token = await accessToken('slack');
  const auth = await apiJson(`${API}/auth.test`, token);
  return createRequest('slack', { teamId: auth.team_id, targetId: id, externalId: auth.user_id, label: auth.user, note });
});

handle('slack-requests', async () => {
  const token = await accessToken('slack');
  const auth = await apiJson(`${API}/auth.test`, token);
  return listRequests('slack', [auth.team_id]);
});

handle('slack-approve-request', async ({ requestId }) => {
  const { request, externalId } = await openRequest(requestId, 'slack');
  const token = await accessToken('slack');
  let channel = { id: request.TargetID, name: request.TargetName || request.TargetID };
  try {
    const res = await apiJson(`${API}/conversations.invite`, token, jsonBody('POST', { channel: request.TargetID, users: externalId }));
    channel = res.channel || channel;
  } catch (error) {
    if (isMissingScope(error)) return { missingScope: error.needed || 'groups:write' };
    const why = {
      not_in_channel: 'Only someone who is in this channel can add people. You are not in it.',
      channel_not_found: 'You are not in this channel either, so OmniDesk cannot add anyone to it.',
      user_not_found: `${request.RequesterLabel || request.RequesterName} is not in this Slack workspace.`,
      cant_invite: 'Slack does not allow adding this person to the channel.',
      is_archived: 'This channel is archived.'
    }[error.message];
    if (error.message !== 'already_in_channel') throw why ? new Error(why, { cause: error }) : error;
  }
  const name = channel.name ? `#${channel.name}` : request.TargetID;
  const recorded = await finishRequest(request.RequestID, 'approved', `${request.RequesterName} → ${name} (Slack)`);
  if (!recorded) throw new Error('Someone else answered this request first.');
  return { approved: true, channel: name };
});

// A new hire who was not in Slack when they were hired: once they have joined the workspace, they are
// added to their channel. Called on each Slack sync until it works (the page gives up after 30 days).
handle('slack-add-waiting-hire', async ({ channelId, email, name }) => {
  requireUser();
  const channel = rawChannel(channelId);
  const token = await accessToken('slack');
  const user = await findSlackUser(token, { email: String(email || '').trim(), name: String(name || '').trim() });
  if (!user) return { added: false };
  try {
    await apiJson(`${API}/conversations.invite`, token, jsonBody('POST', { channel, users: user.id }));
  } catch (error) {
    if (isMissingScope(error)) return { added: false, missingScope: error.needed || 'channels:write' };
    if (error.message !== 'already_in_channel') throw error;
  }
  await recordActivity('slack', 'Added new hire to channel', `${user.name} → ${channel}`);
  return { added: true, name: user.name };
});

/** Finds a workspace member by email, or by exact full name when there is no email. */
async function findSlackUser(token, { email, name }) {
  if (email) {
    try {
      const { user } = await apiJson(`${API}/users.lookupByEmail?email=${encodeURIComponent(email)}`, token);
      return { id: user.id, name: displayName(user), matchedBy: 'email' };
    } catch (error) {
      if (error.message === 'users_not_found') return null;
      throw error;
    }
  }
  const { users } = await listUsers(token);
  const matches = users.filter(u => String(displayName(u) || '').toLowerCase() === String(name).toLowerCase());
  return matches.length === 1 ? { id: matches[0].id, name: displayName(matches[0]), matchedBy: 'name' } : null;
}

module.exports = { findSlackUser };
