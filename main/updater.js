// Auto-update from GitHub Releases. Only works in the installed app: `npm start` has nothing to update.
const { app } = require('electron');
const { handle, sendToRenderer } = require('./ipc');

const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
let status = { state: app.isPackaged ? 'idle' : 'development' };
let updater = null;

function setStatus(next) {
  status = next;
  sendToRenderer('update-status', { ...status, version: app.getVersion() });
}

function check() {
  return updater.checkForUpdates().catch(error => {
    console.error('Update check failed:', error.message);
    // A 404 means no release has been published on GitHub yet.
    setStatus(/404|no published versions/i.test(error.message) ? { state: 'unpublished' } : { state: 'error' });
  });
}

function startUpdater() {
  if (!app.isPackaged) return;
  updater = require('electron-updater').autoUpdater;
  updater.logger = null;
  updater.on('checking-for-update', () => setStatus({ state: 'checking' }));
  updater.on('update-not-available', () => setStatus({ state: 'current' }));
  updater.on('update-available', info => setStatus({ state: 'downloading', next: info.version, percent: 0 }));
  updater.on('download-progress', progress => setStatus({ state: 'downloading', next: status.next, percent: Math.round(progress.percent) }));
  updater.on('update-downloaded', info => setStatus({ state: 'ready', next: info.version }));
  updater.on('error', () => {}); // reported by check()
  setTimeout(check, 10000);
  setInterval(() => { if (status.state !== 'ready') check(); }, CHECK_EVERY_MS);
}

handle('get-update-status', async () => ({ ...status, version: app.getVersion() }));
handle('check-for-updates', async () => {
  if (updater && !['checking', 'downloading', 'ready'].includes(status.state)) await check();
  return { ...status, version: app.getVersion() };
});
handle('install-update', async () => {
  if (status.state !== 'ready') throw new Error('No update is ready to install.');
  setImmediate(() => updater.quitAndInstall());
  return { installing: true };
});

module.exports = { startUpdater };
