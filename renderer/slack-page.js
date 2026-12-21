omniDefine('slack-page', function (module, require) {
// Slack page: channel list, workspace sync and creating channels.
const app = require('./app');
const sync = require('./sync');
const { empty, toast } = require('./shared');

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
  wsPill.textContent = slConn?.connected ? `Connected: ${workspaceName}` : 'Not connected — connect in Profile';
  wsPill.className = `pill ${slConn?.connected ? 'pill-live' : 'pill-pending'}`;

  const wsSummary = document.getElementById('slack-workspaces-summary');
  wsSummary.replaceChildren();
  if (slConn?.connected) {
    const wsRow = document.createElement('div');
    wsRow.className = 'sub-row';
    const wsInfo = document.createElement('div');
    wsInfo.className = 'sub-row-info';
    const wsTitle = document.createElement('strong');
    wsTitle.textContent = `${workspaceName} Workspace`;
    const wsSub = document.createElement('small');
    wsSub.textContent = `${app.workspace.slackChannels.length} channels · ${uniqueMembers.size} live members`;
    wsInfo.append(wsTitle, wsSub);
    wsRow.append(wsInfo, app.makePill('Live Connected', 'pill-live'));
    wsSummary.append(wsRow);
  } else {
    wsSummary.append(empty('Connect your Slack account in Profile → Connected Accounts to load your live workspace & members.'));
  }

  const list = document.getElementById('slack-channels-list');
  list.replaceChildren();
  if (!app.workspace.slackChannels.length) {
    const msg = app.workspace.slackMissingChannelsScope
      ? 'Slack workspace & members loaded live. To list live Slack channels too, add "channels:read" under User Token Scopes in Slack Dashboard and reconnect, or click "+ Create Channel".'
      : slConn?.connected
        ? 'No channels loaded yet. Click "+ Create Channel" or run the Hiring Pipeline.'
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
    sub.textContent = `Project: ${channel.linkedProject} · ${memberCount(channel)} member${memberCount(channel) === 1 ? '' : 's'}`;
    titleWrap.append(title, sub);

    const right = document.createElement('div');
    right.className = 'expand-right';
    right.append(app.makePill(channel.linkedProject, 'pill-slack'));
    const chev = document.createElement('span');
    chev.className = 'chevron';
    chev.textContent = '▾';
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

sync.register('slack', async ({ manual }) => {
  const result = await app.invoke('sync-slack');
  const w = app.workspace;
  w.slackWorkspace = result.workspace;
  w.slackMembers = result.members || [];
  w.slackMissingChannelsScope = Boolean(result.missingChannelsScope);
  // Keep the last known channels when Slack could not list them this time.
  const listed = result.channels.length || !(result.missingChannelsScope || result.warnings.length);
  if (listed) w.slackChannels = [...result.channels, ...w.slackChannels.filter(c => c.source !== 'slack-live')];
  if (manual) app.addNotification('slack', `Synced ${result.workspace.name}`, `${w.slackMembers.length} members, ${result.channels.length} channels`);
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

module.exports = { render: renderSlack };
});
