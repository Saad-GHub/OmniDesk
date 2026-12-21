// Preload bridge. The pages run with contextIsolation + sandbox and no Node access;
// this file exposes only the IPC channels OmniDesk actually uses.
const { contextBridge, ipcRenderer } = require('electron');

const INVOKE_CHANNELS = new Set([
  'change-password', 'logout-user', 'get-security-status', 'create-recovery-code',
  'two-step-start', 'two-step-enable', 'two-step-disable',
  'get-team-users', 'admin-set-role', 'admin-set-active', 'admin-reset-password',
  'get-activity-logs', 'export-activity-csv', 'log-activity',
  'connect-account', 'get-connected-accounts', 'refresh-account-profiles', 'disconnect-account',
  'get-workspace-state', 'save-workspace-state',
  'sync-gmail', 'gmail-list', 'gmail-linkedin-feed', 'gmail-read', 'gmail-compose',
  'sync-clickup', 'clickup-create-task', 'update-clickup-task', 'clickup-set-task-status', 'clickup-task-comments',
  'sync-slack', 'slack-channel-history', 'slack-post-message', 'slack-create-channel',
  'preview-hiring-pipeline', 'execute-hiring-pipeline',
  'resume-attach', 'resume-open', 'resume-remove', 'open-external',
  'get-update-status', 'check-for-updates', 'install-update'
]);
const SEND_CHANNELS = new Set(['attempt-login', 'attempt-signup', 'attempt-reset']);
const RECEIVE_CHANNELS = new Set(['login-response', 'signup-response', 'reset-response', 'update-status']);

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
