// "Keep me signed in" (encrypted with Windows safeStorage) and signing out.
const { normalRole } = require('../roles');
const { app, safeStorage } = require('electron');
const fs = require('fs');
const path = require('path');
const security = require('../security');
const state = require('./state');
const { sql, query, recordActivity } = require('./db');

const sessionPath = () => path.join(app.getPath('userData'), 'session.dat');

// The session file holds a fingerprint of the password hash and an expiry date,
// so it stops working after 14 days or as soon as the password changes.
function saveSession(user, storedHash) {
  try {
    if (!safeStorage.isEncryptionAvailable()) return;
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    fs.writeFileSync(sessionPath(), safeStorage.encryptString(JSON.stringify(security.createSessionRecord(user, storedHash))));
  } catch (error) {
    console.error('Could not save session:', error.message);
  }
}

const hasSession = () => fs.existsSync(sessionPath());

function clearSession() {
  try { fs.rmSync(sessionPath(), { force: true }); } catch (error) { console.error('Could not clear session:', error.message); }
}

function setCurrentUser(row, storedHash = row.PasswordHash) {
  state.currentUser = { id: row.UserID, username: row.Username, role: normalRole(row.Role), stamp: security.passwordStamp(storedHash) };
  state.userCheckedAt = Date.now();
}

function showPage(page) {
  if (state.mainWindow && !state.mainWindow.isDestroyed()) state.mainWindow.loadFile(path.join(__dirname, '..', page));
}

function signOut() {
  state.currentUser = null;
  clearSession();
  showPage('login.html');
}

async function restoreSession() {
  try {
    if (!hasSession() || !safeStorage.isEncryptionAvailable()) return false;
    let saved;
    try { saved = JSON.parse(safeStorage.decryptString(fs.readFileSync(sessionPath()))); } catch { clearSession(); return false; }
    const result = await query('SELECT UserID, Username, Role, PasswordHash, IsActive, MustChangePassword FROM Users WHERE UserID = @userId AND Username = @username', {
      userId: [sql.Int, saved.id],
      username: [sql.VarChar, saved.username]
    });
    const row = result.recordset[0];
    if (!security.isSessionValid(saved, row) || !row.IsActive || row.MustChangePassword) { clearSession(); return false; }
    setCurrentUser(row);
    await recordActivity('auth', 'Session restored', `Role: ${state.currentUser.role}`);
    showPage('index.html');
    return true;
  } catch (error) {
    // Database down: keep the session file so the next start can use it.
    console.error('Could not restore session:', error.message);
    return false;
  }
}

module.exports = { saveSession, hasSession, clearSession, setCurrentUser, signOut, restoreSession, showPage };
