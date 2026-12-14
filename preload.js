// Preload bridge. The pages run with contextIsolation + sandbox and no Node access;
// this file exposes only the IPC channels OmniDesk actually uses.
const { contextBridge, ipcRenderer } = require('electron');

const INVOKE_CHANNELS = new Set([
  'change-password', 'logout-user',
  'connect-account', 'get-connected-accounts', 'disconnect-account',
  'sync-gmail', 'sync-clickup', 'sync-slack',
  'get-activity-logs', 'log-activity', 'get-team-users',
  'get-workspace-state', 'save-workspace-state',
  'execute-hiring-pipeline', 'update-clickup-task',
  'gmail-list', 'gmail-linkedin-feed',
  'slack-channel-history', 'slack-post-message',
  'clickup-set-task-status', 'clickup-task-comments',
  'open-external'
]);
const SEND_CHANNELS = new Set(['attempt-login', 'attempt-signup']);
const RECEIVE_CHANNELS = new Set(['login-response', 'signup-response']);

contextBridge.exposeInMainWorld('omniIpc', {
  invoke(channel, payload) {
    if (!INVOKE_CHANNELS.has(channel)) return Promise.reject(new Error(`Blocked IPC channel: ${channel}`));
    return ipcRenderer.invoke(channel, payload);
  },
  send(channel, payload) {
    if (!SEND_CHANNELS.has(channel)) throw new Error(`Blocked IPC channel: ${channel}`);
    ipcRenderer.send(channel, payload);
  },
  on(channel, listener) {
    if (!RECEIVE_CHANNELS.has(channel) || typeof listener !== 'function') return;
    // Never hand the raw IpcRendererEvent (it exposes `sender`) to the page.
    ipcRenderer.on(channel, (_event, ...args) => listener({}, ...args));
  }
});
