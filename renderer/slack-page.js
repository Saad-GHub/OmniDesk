omniDefine('slack-page', function (module, require) {
// Slack page: channel list, workspace sync, creating and joining channels.
const app = require('./app');
const sync = require('./sync');
const { icon, empty, toast } = require('./shared');
const joinRequests = require('./join-requests');

const memberCount = channel => channel.memberCount ?? (channel.members || []).length;
/** Slack's count can be higher than the names we have: bots, big channels, or no permission. */
function membersText(channel) {
  const names = channel.members || [];
  const others = memberCount(channel) - names.length;
  if (!names.length) return others > 0 ? `Members: ${others} (names not loaded)` : 'Members: none yet';
  return `Members: ${names.slice(0, 30).join(', ')}${others + Math.max(0, names.length - 30) > 0 ? ` and ${others + Math.max(0, names.length - 30)} more` : ''}`;
}

function renderSlack() {
  const slConn = app.accounts.slack;
  const workspaceName = app.workspace.slackWorkspace?.name || slConn?.account?.workspace || 'Not connected';
  document.getElementById('sl-stat-workspaces').textContent = slConn?.connected ? '1' : '0';
  document.getElementById('sl-workspace-name').textContent = workspaceName;
  document.getElementById('sl-stat-channels').textContent = String(app.workspace.slackChannels.length);

  const uniqueMembers = new Set([
    ...(app.workspace.slackMembers || []).map(m => m.name),
    ...app.workspace.slackChannels.flatMap(c => c.members || [])
  ]);
  document.getElementById('sl-stat-members').textContent = String(uniqueMembers.size);
  const slackUnread = app.workspace.notifications.filter(n => n.app === 'slack' && n.unread).length;
  document.getElementById('sl-stat-alerts').textContent = String(slackUnread);

  const wsPill = document.getElementById('slack-workspace-pill');
  wsPill.textContent = slConn?.connected ? `Connected: ${workspaceName}` : 'Not connected — connect in Settings';
  wsPill.className = `pill ${slConn?.connected ? 'pill-live' : 'pill-pending'}`;

  const wsSummary = document.getElementById('slack-workspaces-summary');
  wsSummary.replaceChildren();
  if (slConn?.connected) {
    const wsRow = document.createElement('div');
    wsRow.className = 'sub-row';
    const wsInfo = document.createElement('div');
    wsInfo.className = 'sub-row-info';
    const wsTitle = document.createElement('strong');
    wsTitle.textContent = workspaceName;
    const wsSub = document.createElement('small');
    wsSub.textContent = `${app.plural(app.workspace.slackChannels.length, 'channel')} · ${app.plural(uniqueMembers.size, 'member')}`;
    wsInfo.append(wsTitle, wsSub);
    wsRow.append(wsInfo);
    wsSummary.append(wsRow);
  } else {
    wsSummary.append(empty('Connect your Slack account in Settings → Connected Accounts to load your live workspace & members.'));
  }

  const list = document.getElementById('slack-channels-list');
  list.replaceChildren();
  if (!app.workspace.slackChannels.length) {
    const msg = app.workspace.slackMissingChannelsScope
      ? 'Slack workspace & members loaded live. To list live Slack channels too, add "channels:read" under User Token Scopes in Slack Dashboard and reconnect, or click "New channel".'
      : slConn?.connected
        ? 'No channels loaded yet. Click "New channel" or use Hire someone.'
        : 'No Slack channels to show yet.';
    list.append(empty(msg));
    return;
  }

  app.workspace.slackChannels.forEach(channel => {
    const card = document.createElement('div');
    const isOpen = app.expandedIds.has(channel.id);
    card.className = `expand-card${isOpen ? ' open' : ''}`;

    const summary = document.createElement('button');
    summary.type = 'button';
    summary.className = 'expand-summary';
    const titleWrap = document.createElement('div');
    titleWrap.className = 'expand-title-wrap';
    const title = document.createElement('strong');
    title.textContent = channel.name;
    const sub = document.createElement('small');
    sub.textContent = [app.plural(memberCount(channel), 'member'), channel.linkedProject].filter(Boolean).join(' · ');
    titleWrap.append(title, sub);

    const right = document.createElement('div');
    right.className = 'expand-right';
    const chev = document.createElement('span');
    chev.className = 'chevron';
    chev.append(icon('chevron-down'));
    right.append(chev);
    summary.append(titleWrap, right);
    summary.addEventListener('click', () => {
      if (app.expandedIds.has(channel.id)) app.expandedIds.delete(channel.id);
      else app.expandedIds.add(channel.id);
      renderSlack();
    });

    const body = document.createElement('div');
    body.className = 'expand-body';
    const membersLine = document.createElement('p');
    membersLine.className = 'card-sub';
    membersLine.textContent = membersText(channel);
    body.append(membersLine);

    const msgList = document.createElement('div');
    msgList.className = 'sub-list';
    (channel.messages || []).slice(-5).forEach(msg => {
      const mRow = document.createElement('div');
      mRow.className = 'sub-row';
      const mInfo = document.createElement('div');
      mInfo.className = 'sub-row-info';
      const mAuthor = document.createElement('strong');
      mAuthor.textContent = `${msg.author} · ${msg.time}`;
      const mText = document.createElement('small');
      mText.textContent = msg.text;
      mInfo.append(mAuthor, mText);
      mRow.append(mInfo);
      msgList.append(mRow);
    });
    body.append(msgList);

    if (channel.isMember === false) {
      const joinButton = document.createElement('button');
      joinButton.type = 'button';
      joinButton.className = 'btn-primary btn-sm';
      joinButton.textContent = 'Join channel';
      joinButton.addEventListener('click', async () => {
        joinButton.disabled = true;
        try { await joinSlackChannel({ channelId: channel.id }); } finally { joinButton.disabled = false; }
      });
      body.append(joinButton);
    }

    const chatButton = document.createElement('button');
    chatButton.type = 'button';
    chatButton.className = 'btn-secondary btn-sm';
    chatButton.textContent = 'Open chat';
    chatButton.addEventListener('click', () => window.omniViews.openChannel(channel.id));
    body.append(chatButton);
    card.append(summary, body);
    list.append(card);
  });
}

/** New hires who were not in Slack yet: adds them to their channel once they have joined. */
async function addWaitingHires() {
  const w = app.workspace;
  const keep = [];
  for (const wait of w.slackWaiting || []) {
    if (Date.now() - new Date(wait.since).getTime() > 30 * 864e5) continue; // gives up after 30 days
    try {
      const res = await app.invoke('slack-add-waiting-hire', wait);
      if (!res.added) { keep.push(wait); continue; }
      const worker = (w.hiredWorkers || []).find(h => h.id === wait.hireId);
      if (worker) {
        worker.slackChannel = wait.channelName;
        const step = worker.checklist?.find(c => c.label === 'Added to Slack');
        if (step && !step.done) Object.assign(step, { done: true, doneAt: new Date().toISOString() });
      }
      const candidate = (w.candidates || []).find(c => c.id === wait.candidateId);
      if (candidate?.hire) Object.assign(candidate.hire, { slackAdded: true, slackWaiting: false });
      app.addNotification('slack', `${res.name} joined Slack`, `Added to ${wait.channelName}`);
    } catch (error) {
      console.warn('Waiting hire:', error);
      keep.push(wait);
    }
  }
  w.slackWaiting = keep;
}

sync.register('slack', async ({ manual }) => {
  const result = await app.invoke('sync-slack');
  const w = app.workspace;
  w.slackWorkspace = result.workspace;
  w.slackMembers = result.members || [];
  w.slackMissingChannelsScope = Boolean(result.missingChannelsScope);
  // Keep the last known channels when Slack could not list them this time.
  const listed = result.channels.length || !(result.missingChannelsScope || result.warnings.length);
  if (listed) w.slackChannels = [...result.channels, ...w.slackChannels.filter(c => c.source !== 'slack-live')];
  await addWaitingHires();
  if (manual) app.addNotification('slack', `Synced ${result.workspace.name}`, `${app.plural(w.slackMembers.length, 'member')}, ${app.plural(result.channels.length, 'channel')}`);
  app.saveWorkspace();
  return result;
});

// ---------------------------------------------------------------- new channel
const form = document.getElementById('channel-form');
const target = document.getElementById('new-channel-target');
const syncFields = () => { document.getElementById('new-channel-private-wrap').hidden = target.value !== 'slack'; };
target.addEventListener('change', syncFields);

document.getElementById('btn-new-channel').addEventListener('click', () => {
  const connected = Boolean(app.accounts.slack?.connected);
  form.reset();
  target.options[0].disabled = !connected;
  target.value = connected ? 'slack' : 'local';
  syncFields();
  document.getElementById('channel-modal').hidden = false;
  document.getElementById('new-channel-name').focus();
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  const name = document.getElementById('new-channel-name').value.trim().replace(/^#/, '');
  const linkedProject = document.getElementById('new-channel-project').value.trim() || 'General';
  const inSlack = target.value === 'slack';
  const button = form.querySelector('[type="submit"]');
  button.disabled = true;
  try {
    let channel = { id: `ch-${Date.now()}`, name: `#${name}`, source: 'workspace' };
    if (inSlack) {
      const result = await app.invoke('slack-create-channel', { name, isPrivate: document.getElementById('new-channel-private').checked });
      if (result.missingScope) {
        toast(`Slack needs the "${result.missingScope}" permission to create channels. Add it to your Slack app and to SLACK_EXTRA_USER_SCOPES in .env, then reconnect Slack.`, 'error');
        return;
      }
      channel = { ...result.channel, source: 'slack-live', memberCount: 1 };
    }
    app.workspace.slackChannels.unshift({ ...channel, workspace: app.workspace.slackWorkspace?.name || 'Slack Workspace', linkedProject, members: [], messages: [] });
    app.expandedIds.add(channel.id);
    app.addNotification('slack', `Channel ${channel.name} created`, inSlack ? 'In your Slack workspace' : 'Only in OmniDesk');
    if (inSlack) toast(`${channel.name} was created in Slack`, 'success');
    document.getElementById('channel-modal').hidden = true;
    app.saveWorkspace();
    app.renderAll();
  } catch (error) {
    app.reportError(error, 'Channel was not created');
  } finally {
    button.disabled = false;
  }
});

// ---------------------------------------------------------------- join channel
/**
 * Joins a channel from a pasted link or name, or { channelId } for a listed one.
 * Returns the channel, { canRequest } for a private channel, or null when it did not work.
 */
async function joinSlackChannel(ref) {
  try {
    const result = await app.invoke('slack-join-channel', typeof ref === 'object' ? ref : { channel: ref });
    if (result.canRequest) return { canRequest: result.canRequest };
    if (result.missingScope) {
      toast(`Slack needs the "${result.missingScope}" permission to join channels. Add it to your Slack app and to SLACK_EXTRA_USER_SCOPES in .env, then reconnect Slack.`, 'error');
      return null;
    }
    const w = app.workspace;
    const old = w.slackChannels.find(c => c.id === result.channel.id);
    const channel = old
      ? Object.assign(old, { isMember: true, memberCount: Math.max(result.channel.memberCount || 0, (old.memberCount || 0) + (result.already ? 0 : 1)) })
      : { ...result.channel };
    if (!old) w.slackChannels.unshift(channel);
    if (!result.already) app.addNotification('slack', `Joined ${channel.name}`, 'You can now read and post here');
    toast(result.already ? `You are already in ${channel.name}` : `Joined ${channel.name}`, 'success');
    app.saveWorkspace();
    app.renderAll();
    return channel;
  } catch (error) {
    app.reportError(error, 'Could not join the channel');
    return null;
  }
}
app.joinSlackChannel = joinSlackChannel;

// A private channel cannot be joined directly: the dialog then turns into a join request.
const joinForm = document.getElementById('join-channel-form');
const joinSubmit = document.getElementById('join-channel-submit');
let requestFor = null; // channel ID the request would be for
function setRequestMode(info) {
  requestFor = info?.channelId || null;
  document.getElementById('join-channel-request').hidden = !requestFor;
  document.getElementById('join-channel-reason').textContent = info ? `${info.reason} You can ask its members to add you: they see your request on their Slack page in OmniDesk.` : '';
  joinSubmit.textContent = requestFor ? 'Send join request' : 'Join channel';
}
document.getElementById('join-channel-ref').addEventListener('input', () => setRequestMode(null));

document.getElementById('btn-join-channel').addEventListener('click', () => {
  if (!app.accounts.slack?.connected) { toast('Connect Slack in Settings first.', 'error'); return; }
  joinForm.reset();
  setRequestMode(null);
  document.getElementById('join-channel-modal').hidden = false;
  document.getElementById('join-channel-ref').focus();
});

joinForm.addEventListener('submit', async event => {
  event.preventDefault();
  joinSubmit.disabled = true;
  try {
    if (requestFor) {
      if (await joinRequests.send('slack', { channelId: requestFor, note: document.getElementById('join-channel-note').value })) {
        document.getElementById('join-channel-modal').hidden = true;
      }
      return;
    }
    const result = await joinSlackChannel(document.getElementById('join-channel-ref').value.trim());
    if (result?.canRequest) { setRequestMode(result.canRequest); document.getElementById('join-channel-note').focus(); return; }
    if (result) {
      document.getElementById('join-channel-modal').hidden = true;
      window.omniViews?.openChannel?.(result.id);
    }
  } finally {
    joinSubmit.disabled = false;
  }
});
document.getElementById('btn-slack-requests-refresh').addEventListener('click', () => joinRequests.refresh('slack', true));

module.exports = { render: renderSlack, joinSlackChannel };
});
