omniDefine('accounts', function (module, require) {
// Connected accounts: connect, disconnect and the recent Gmail inbox on the Profile page.
const app = require('./app');
const sync = require('./sync');
const profile = require('./profile');
const { h, empty, confirmDialog, openExternal } = require('./shared');

const feedback = document.getElementById('account-feedback');
const inbox = document.getElementById('gmail-inbox');
const label = provider => ({ gmail: 'Gmail', clickup: 'ClickUp', slack: 'Slack', linkedin: 'LinkedIn' }[provider]);

function setFeedback(message, isError = false) {
  feedback.textContent = message;
  feedback.classList.toggle('error', isError);
}

function apply(result) {
  app.accounts = result.accounts || {};
  app.role = result.role || 'Employee';
  app.permissions = result.permissions || [];
  app.roleInfo = result.roleInfo || '';
  app.username = result.username || '';
  document.getElementById('rbac-access-pill').textContent = { Admin: 'You are an Admin', Manager: 'You are a Manager' }[app.role] || 'You are an Employee';
  document.getElementById('btn-quick-onboard').hidden = !app.can('hiring.run');
  app.applyPermissions();

  const preferred = ['gmail', 'slack', 'linkedin', 'clickup'].map(p => app.accounts[p]?.account).find(Boolean);
  const displayName = app.workspace.profileName || preferred?.name || result.username || 'OmniDesk User';
  document.getElementById('profile-display-name').textContent = displayName;
  document.getElementById('profile-full-name').textContent = displayName;
  document.getElementById('profile-username').textContent = result.username || 'Signed in';
  document.getElementById('profile-email').textContent = preferred?.email || 'Connect an account to display your email';
  profile.renderSettings(displayName);

  document.querySelectorAll('.account-row').forEach(row => {
    const provider = row.dataset.provider;
    const saved = app.accounts[provider];
    const who = saved?.connected ? saved.account?.email || saved.account?.name || 'Connected' : 'Not connected';
    row.querySelector('.account-email').textContent = who;
    const button = row.querySelector('.account-connect');
    button.textContent = saved?.connected ? 'Disconnect' : 'Connect';
    button.classList.toggle('account-disconnect', Boolean(saved?.connected));
    const homeState = document.getElementById(`home-${provider}-state`);
    if (homeState) homeState.textContent = who;
  });
  inbox.hidden = !app.accounts.gmail?.connected;
  app.renderAll({ background: true });
}

async function load() {
  try { apply(await app.invoke('get-connected-accounts')); }
  catch (error) {
    setFeedback(app.readableError(error), true);
    app.reportError(error, 'Connected accounts');
  }
}

/** Names and pictures may have changed at the provider; checked after the app is already usable. */
async function refreshProfiles() {
  if (!Object.keys(app.accounts).length) return;
  try { apply(await app.invoke('refresh-account-profiles')); }
  catch (error) { app.reportError(error, 'Connected accounts'); }
}

function renderInbox(result) {
  const list = document.getElementById('gmail-message-list');
  list.replaceChildren(...(result.emails.length ? result.emails.map(email => h('article', { class: `gmail-message${email.unread ? ' unread' : ''}` },
    h('div', { class: 'gmail-message-copy' }, h('strong', { text: email.subject }), h('span', { text: email.from }), h('p', { text: email.snippet })),
    h('time', { text: email.date ? new Date(email.date).toLocaleDateString() : '' }))) : [empty('No inbox messages were returned.')]));
  document.getElementById('gmail-sync-time').textContent = `Synced ${new Date(result.syncedAt).toLocaleTimeString()} · ${result.unreadCount} unread in this view`;
  document.getElementById('home-gmail-state').textContent = `${result.unreadCount} unread in latest ${result.emails.length}`;
  document.getElementById('home-gmail-count').textContent = `${result.unreadCount} unread`;
}

sync.register('gmail', async () => {
  const result = await app.invoke('sync-gmail');
  app.workspace.detectedCandidates = result.detectedCandidates || [];
  app.saveWorkspace();
  renderInbox(result);
  return result;
});

async function disconnect(provider) {
  const result = await app.invoke('disconnect-account', provider);
  const w = app.workspace;
  if (provider === 'clickup') {
    w.clickupTasks = w.clickupTasks.filter(t => t.source !== 'clickup-live');
    w.clickupProjects = [];
    w.clickupMembers = [];
    w.clickupSpaces = [];
    w.clickupTeams = [];
  }
  if (provider === 'slack') {
    w.slackWorkspace = null;
    w.slackMembers = [];
    w.slackChannels = w.slackChannels.filter(c => c.source !== 'slack-live');
  }
  app.saveWorkspace();
  await load();
  if (result?.revoked) {
    setFeedback(`${label(provider)} disconnected. Its access was also cancelled at ${label(provider)}.`);
    return;
  }
  setFeedback(`${label(provider)} disconnected from this device. ${label(provider)} still lists OmniDesk until you remove it there.`);
  if (result?.removeAt) {
    const open = await confirmDialog({
      title: `Remove OmniDesk in ${label(provider)}?`,
      message: `${label(provider)} has no way for OmniDesk to cancel its own access, so it stays allowed there. Open ${label(provider)}'s settings to remove OmniDesk from your authorized apps.`,
      confirmText: `Open ${label(provider)} settings`
    });
    if (open) openExternal(result.removeAt);
  }
}

async function connect(provider) {
  await app.invoke('connect-account', provider);
  await load();
  setFeedback('Account connected successfully.');
  app.addNotification(provider, `${label(provider)} connected`, 'Live account linked to OmniDesk');
  app.saveWorkspace();
  if (provider !== 'linkedin') await sync.run(provider, { manual: true });
}

document.querySelectorAll('.account-connect').forEach(button => {
  button.addEventListener('click', async () => {
    const provider = button.dataset.provider;
    const isConnected = button.classList.contains('account-disconnect');
    button.disabled = true;
    button.textContent = isConnected ? 'Disconnecting…' : 'Opening sign-in…';
    setFeedback('');
    try {
      await (isConnected ? disconnect(provider) : connect(provider));
    } catch (error) {
      await load();
      setFeedback(app.readableError(error), true);
    } finally {
      button.disabled = false;
    }
  });
});

module.exports = { load, refreshProfiles };
});
