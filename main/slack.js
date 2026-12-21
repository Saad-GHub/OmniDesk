// Slack: workspace sync, channel chat and creating channels.
const { apiJson, jsonBody, collectPages, mapLimit, isMissingScope } = require('./api');
const { recordActivity } = require('./db');
const { handle, requireUser } = require('./ipc');
const { accessToken, requireSaved, markSynced } = require('./accounts');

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
      return {
        id: `sl-${ch.id}`,
        name: `#${ch.name}`,
        workspace: workspaceName,
        linkedProject: ch.topic?.value || ch.purpose?.value || 'Slack Channel',
        isPrivate: Boolean(ch.is_private),
        members: names || [],
        memberCount: ch.num_members ?? names?.length ?? 0,
        messages: [],
        source: 'slack-live'
      };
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

handle('slack-channel-history', async ({ channelId, limit = 25 }) => {
  if (!String(channelId || '').startsWith('sl-')) return { messages: [], live: false };
  const token = await accessToken('slack');
  try {
    const res = await apiJson(`${API}/conversations.history?channel=${encodeURIComponent(String(channelId).slice(3))}&limit=${Math.min(Number(limit) || 25, 100)}`, token);
    const messages = [];
    for (const m of (res.messages || []).filter(x => !x.subtype || x.subtype === 'bot_message' || x.subtype === 'thread_broadcast')) {
      messages.push({
        ts: m.ts,
        author: m.user ? await slackUserName(token, m.user) : (m.username || m.bot_profile?.name || 'Bot'),
        text: m.text || '',
        time: new Date(Number(m.ts) * 1000).toISOString()
      });
    }
    return { messages: messages.reverse(), live: true };
  } catch (error) {
    if (isMissingScope(error)) return { messages: [], live: true, missingScope: error.needed || 'channels:history' };
    throw error;
  }
});

handle('slack-post-message', async ({ channelId, text }) => {
  const message = String(text || '').trim().slice(0, 3000);
  if (!message) throw new Error('Message is empty.');
  if (!String(channelId || '').startsWith('sl-')) return { posted: false, live: false };
  const token = await accessToken('slack');
  try {
    await apiJson(`${API}/chat.postMessage`, token, jsonBody('POST', { channel: String(channelId).slice(3), text: message }));
    await recordActivity('slack', 'Posted Slack message', message.slice(0, 120));
    return { posted: true, live: true };
  } catch (error) {
    if (isMissingScope(error)) return { posted: false, live: true, missingScope: error.needed || 'chat:write' };
    throw error;
  }
});

handle('slack-create-channel', async ({ name, isPrivate }) => {
  requireUser();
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
