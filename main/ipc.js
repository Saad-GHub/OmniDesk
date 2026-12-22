// IPC guards: only OmniDesk's own pages may call in, and roles are checked here, not in the UI.
const { ipcMain } = require('electron');
const path = require('path');
const security = require('../security');
const state = require('./state');
const { sql, query } = require('./db');
const { signOut } = require('./session');
const { plainError } = require('./api');
const { can, normalRole, PERMISSIONS } = require('../roles');

const APP_ROOT = path.normalize(path.join(__dirname, '..')).toLowerCase();
const APP_PAGES = new Set(['login.html', 'index.html']);
const USER_CHECK_MS = 30000;

function isAppPageUrl(rawUrl) {
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== 'file:') return false;
    const filePath = path.normalize(decodeURIComponent(url.pathname).replace(/^\/([A-Za-z]:)/, '$1'));
    return path.dirname(filePath).toLowerCase() === APP_ROOT && APP_PAGES.has(path.basename(filePath));
  } catch {
    return false;
  }
}

function assertTrustedSender(event) {
  const win = state.mainWindow;
  if (!win || win.isDestroyed() || event.sender !== win.webContents || !isAppPageUrl(event.senderFrame?.url || '')) {
    throw new Error('Blocked IPC request from an untrusted page.');
  }
}

/** Re-reads role and status from SQL so an admin's change applies without a restart. */
async function refreshCurrentUser(force = false) {
  const user = state.currentUser;
  if (!user || (!force && Date.now() - state.userCheckedAt < USER_CHECK_MS)) return;
  state.userCheckedAt = Date.now();
  let row;
  try {
    const result = await query('SELECT Role, IsActive, PasswordHash FROM Users WHERE UserID = @id', { id: [sql.Int, user.id] });
    row = result.recordset[0];
  } catch (error) {
    if (force) throw error;
    return;
  }
  if (state.currentUser !== user) return;
  if (!row || !row.IsActive || security.passwordStamp(row.PasswordHash) !== user.stamp) {
    signOut();
    throw new Error('Your account was changed by an admin. Please sign in again.');
  }
  user.role = normalRole(row.Role);
}

function handle(channel, listener) {
  ipcMain.handle(channel, async (event, payload) => {
    assertTrustedSender(event);
    if (state.currentUser) await refreshCurrentUser();
    try {
      return await listener(payload ?? {});
    } catch (error) {
      error.message = plainError(error.message);
      throw error;
    }
  });
}

/** One-way message with a reply channel (login page, before anyone is signed in). */
function onTrusted(channel, listener) {
  ipcMain.on(channel, (event, payload) => {
    try { assertTrustedSender(event); } catch { return; }
    listener(event, payload ?? {});
  });
}

function requireUser() {
  if (!state.currentUser) throw new Error('Please sign in to OmniDesk first.');
  return state.currentUser;
}

async function requireAdmin() {
  requireUser();
  await refreshCurrentUser(true);
  if (requireUser().role !== 'Admin') throw new Error('Only an Admin can do this.');
  return state.currentUser;
}

/** Re-reads the role from SQL Server, then refuses unless that role has the permission (roles.js). */
async function requirePermission(permission) {
  requireUser();
  await refreshCurrentUser(true);
  if (!can(requireUser().role, permission)) {
    const who = PERMISSIONS[permission]?.length === 1 ? 'an Admin' : 'an Admin or a Manager';
    throw new Error(`Only ${who} can do this.`);
  }
  return state.currentUser;
}

/** Tells the renderer about something that happened in the background. */
function sendToRenderer(channel, payload) {
  const win = state.mainWindow;
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

module.exports = { isAppPageUrl, handle, onTrusted, requireUser, requireAdmin, requirePermission, sendToRenderer };
