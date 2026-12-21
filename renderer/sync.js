omniDefine('sync', function (module, require) {
// Runs provider syncs, on demand and on a timer, and shows when each one last worked.
const app = require('./app');
const { h, brand, icon, timeAgo } = require('./shared');

const LABEL = { gmail: 'Gmail', clickup: 'ClickUp', slack: 'Slack' };
const jobs = {}; // provider -> async function that fetches and stores its data
const status = {}; // provider -> { running, at, error, warnings }
let lastAutoRun = 0;

const connected = provider => Boolean(app.accounts[provider]?.connected);
const register = (provider, work) => { jobs[provider] = work; status[provider] = {}; };

/** Syncs one provider. Manual runs report the outcome; automatic runs stay quiet unless something breaks. */
async function run(provider, { manual = false } = {}) {
  const entry = status[provider];
  if (!connected(provider) || entry.running) return;
  entry.running = true;
  render();
  try {
    const result = await jobs[provider]({ manual });
    const recovered = Boolean(entry.error);
    entry.at = result?.syncedAt || new Date().toISOString();
    entry.error = '';
    entry.warnings = result?.warnings || [];
    if (manual) {
      if (entry.warnings.length) window.omniToast?.(`${LABEL[provider]} synced, but some data is missing. ${entry.warnings[0]}`, 'error');
      else window.omniToast?.(`${LABEL[provider]} synced`, 'success');
    } else if (recovered) window.omniToast?.(`${LABEL[provider]} is syncing again`, 'success');
  } catch (error) {
    const text = app.readableError(error);
    // An automatic sync repeats every few minutes: say it once, not every time.
    if (manual || text !== entry.error) window.omniToast?.(`${LABEL[provider]} sync failed: ${text}`, 'error');
    entry.error = text;
  } finally {
    entry.running = false;
    app.renderAll({ background: !manual });
  }
}

async function runAll({ manual = false } = {}) {
  lastAutoRun = Date.now();
  document.dispatchEvent(new CustomEvent('omni:sync-all'));
  await Promise.all(Object.keys(jobs).map(provider => run(provider, { manual })));
}

function chip(provider) {
  const entry = status[provider];
  const last = entry.at || app.accounts[provider]?.syncedAt;
  const problem = entry.error || app.accounts[provider]?.profileError;
  const text = entry.running ? 'Syncing…' : problem ? 'Sync failed' : last ? timeAgo(last) : 'Not synced';
  const details = [problem, ...(entry.warnings || [])].filter(Boolean).join('\n') || (last ? `Last synced ${new Date(last).toLocaleString()}` : '');
  return h('button', {
    type: 'button', title: `${details}\nClick to sync now`.trim(), disabled: entry.running || undefined,
    class: `sync-chip${problem ? ' is-error' : entry.warnings?.length ? ' is-warning' : ''}`,
    on: { click: () => run(provider, { manual: true }) }
  }, brand(provider), h('span', {}, h('strong', { text: LABEL[provider] }), ` ${text}`), problem || entry.warnings?.length ? icon('triangle-alert', 'mini-icon') : null);
}

function render() {
  const bar = document.getElementById('sync-status');
  const providers = Object.keys(jobs).filter(connected);
  bar.hidden = !providers.length;
  const minutes = Number(app.workspace.autoSyncMinutes);
  bar.replaceChildren(...providers.map(chip), h('small', { class: 'muted-text', text: minutes ? `Syncs by itself every ${minutes} minutes` : 'Automatic sync is off' }));
  document.getElementById('pref-auto-sync').value = String(minutes || 0);
}

/** Puts a sync button into its busy state without touching the icon and label inside it. */
async function withButton(id, work) {
  const button = document.getElementById(id);
  button.disabled = true;
  button.classList.add('is-loading');
  try { await work(); } finally {
    button.disabled = false;
    button.classList.remove('is-loading');
  }
}

document.getElementById('btn-sync-clickup').addEventListener('click', () => withButton('btn-sync-clickup', () => run('clickup', { manual: true })));
document.getElementById('btn-sync-slack').addEventListener('click', () => withButton('btn-sync-slack', () => run('slack', { manual: true })));
document.getElementById('btn-sync-gmail').addEventListener('click', () => withButton('btn-sync-gmail', () => run('gmail', { manual: true })));
document.getElementById('btn-sync-all').addEventListener('click', async () => {
  const button = document.getElementById('btn-sync-all');
  button.classList.add('spinning');
  button.disabled = true;
  try {
    await Promise.all([runAll({ manual: true }), require('./accounts').refreshProfiles()]);
  } finally {
    button.classList.remove('spinning');
    button.disabled = false;
  }
});
document.getElementById('pref-auto-sync').addEventListener('change', event => {
  app.workspace.autoSyncMinutes = Number(event.target.value);
  app.saveWorkspace();
  render();
});

function start() {
  runAll();
  setInterval(() => {
    const every = Number(app.workspace.autoSyncMinutes) * 60000;
    if (every && Date.now() - lastAutoRun >= every) runAll();
    else render(); // keeps "3m ago" current
  }, 30000);
}

module.exports = { register, run, start, render };
});
