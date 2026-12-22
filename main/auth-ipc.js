// Sign-in, registration, password reset, password change and two-step verification.
const QRCode = require('qrcode');
const auth = require('../auth');
const security = require('../security');
const totp = require('../totp');
const state = require('./state');
const { sql, DB_DOWN, connectDB, query, recordActivity } = require('./db');
const { saveSession, hasSession, clearSession, setCurrentUser, signOut, showPage } = require('./session');
const { handle, onTrusted, requireUser } = require('./ipc');

const loginLimiter = security.createLoginLimiter();
// Compared against when the username does not exist, so both cases take bcrypt time.
let dummyHash = null;
const wasteTime = async password => {
  dummyHash = dummyHash || await auth.hashPassword('omnidesk-dummy');
  await auth.verifyPassword(password, dummyHash);
};
const text = (value, max) => String(value ?? '').slice(0, max);
const lockMessage = ms => `Too many failed attempts. Try again in ${Math.ceil(ms / 1000)} seconds.`;

// Failed attempts are also kept in SQL Server (LoginLimits), so closing OmniDesk or using another
// PC does not reset a lock. When the database is down, the in-memory count still applies.
async function lockRemaining(key) {
  try {
    const { recordset } = await query('SELECT Failures, LockedUntilMs FROM LoginLimits WHERE LimitKey = @key', { key: [sql.NVarChar, loginLimiter.keyOf(key)] });
    if (recordset[0]) loginLimiter.restore(key, { failures: recordset[0].Failures, lockedUntil: Number(recordset[0].LockedUntilMs) });
  } catch { /* database down: the memory copy decides */ }
  return loginLimiter.lockRemaining(key);
}

async function recordFailure(key) {
  const entry = loginLimiter.recordFailure(key);
  try {
    await query(`UPDATE LoginLimits SET Failures = @failures, LockedUntilMs = @until, UpdatedAt = GETDATE() WHERE LimitKey = @key;
      IF @@ROWCOUNT = 0 INSERT INTO LoginLimits (LimitKey, Failures, LockedUntilMs) VALUES (@key, @failures, @until);`, {
      key: [sql.NVarChar, loginLimiter.keyOf(key)], failures: [sql.Int, entry.failures], until: [sql.BigInt, entry.lockedUntil || 0]
    });
  } catch { /* kept in memory */ }
  return entry;
}

async function recordSuccess(key) {
  loginLimiter.recordSuccess(key);
  try { await query('DELETE FROM LoginLimits WHERE LimitKey = @key', { key: [sql.NVarChar, loginLimiter.keyOf(key)] }); } catch { /* nothing saved */ }
}

async function findUser(username) {
  const result = await query('SELECT UserID, Username, Role, PasswordHash, IsActive, MustChangePassword, RecoveryHash, TotpSecret, TotpEnabled, TotpLastStep FROM Users WHERE Username = @username', {
    username: [sql.VarChar, username]
  });
  return result.recordset[0] || null;
}

async function setPassword(userId, password) {
  const hash = await auth.hashPassword(password);
  await query('UPDATE Users SET PasswordHash = @hash, MustChangePassword = 0 WHERE UserID = @id', { hash: [sql.VarChar, hash], id: [sql.Int, userId] });
  return hash;
}

async function issueRecoveryCode(userId) {
  const code = totp.createRecoveryCode();
  await query('UPDATE Users SET RecoveryHash = @hash WHERE UserID = @id', {
    hash: [sql.VarChar, await auth.hashPassword(totp.normalizeRecoveryCode(code))],
    id: [sql.Int, userId]
  });
  return code;
}

async function matchesRecovery(row, code) {
  const clean = totp.normalizeRecoveryCode(code);
  if (clean.length !== 16 || !row?.RecoveryHash) return false;
  return (await auth.verifyPassword(clean, row.RecoveryHash)).valid;
}

/** Consumes a code; the WHERE clause makes sure one code works only once. */
async function useTotp(row, code) {
  const step = totp.verifyCode(row.TotpSecret, code, { lastStep: row.TotpLastStep });
  if (step === null) return false;
  const result = await query('UPDATE Users SET TotpLastStep = @step WHERE UserID = @id AND (TotpLastStep IS NULL OR TotpLastStep < @step)', {
    step: [sql.BigInt, step], id: [sql.Int, row.UserID]
  });
  return result.rowsAffected[0] === 1;
}

async function login(credentials) {
  const username = text(credentials.username, 50).trim();
  const password = text(credentials.password, 200);
  if (!username || !password) return { success: false, error: 'Enter your username and password.' };
  const waitMs = await lockRemaining(username);
  if (waitMs) return { success: false, error: lockMessage(waitMs) };
  if (!(await connectDB())) return { success: false, error: DB_DOWN };

  const fail = async (reason, reply) => {
    const entry = await recordFailure(username);
    const locked = loginLimiter.lockRemaining(username);
    await recordActivity('auth', 'Failed sign-in attempt', `Username: ${username} · ${reason} · attempt ${entry.failures}`, null);
    return locked ? { success: false, error: lockMessage(locked) } : { success: false, ...reply };
  };

  const row = await findUser(username);
  if (!row) {
    await wasteTime(password);
    return fail('unknown user', {});
  }
  const check = await auth.verifyPassword(password, row.PasswordHash);
  if (!check.valid) return fail('wrong password', {});
  if (!row.IsActive) return { success: false, error: 'This account has been turned off. Ask an admin to turn it back on.' };

  const code = text(credentials.code, 40).trim();
  const next = text(credentials.newPassword, 200);
  let problem = null;
  if (row.MustChangePassword && next) {
    problem = auth.validatePassword(next) || (next === password ? 'Choose a password different from the temporary one.' : null);
  }

  if (row.TotpEnabled) {
    if (!code) return { success: false, needsCode: true };
    // Ask for the new password before using up the one-time code.
    if (row.MustChangePassword && (!next || problem)) return { success: false, mustChange: true, error: problem || undefined };
    if (!(await useTotp(row, code))) {
      if (!(await matchesRecovery(row, code))) {
        return fail('wrong two-step code', { needsCode: true, error: 'That code is not correct or was already used. Try the newest one.' });
      }
      // A recovery code stands in for a lost phone: it works once and turns two-step off.
      await query('UPDATE Users SET TotpEnabled = 0, TotpSecret = NULL, TotpLastStep = NULL, RecoveryHash = NULL WHERE UserID = @id', { id: [sql.Int, row.UserID] });
      await recordActivity('auth', 'Two-step verification turned off with recovery code', '', { id: row.UserID, username: row.Username });
    }
  } else if (row.MustChangePassword && (!next || problem)) {
    return { success: false, mustChange: true, error: problem || undefined };
  }

  let storedHash = row.PasswordHash;
  if (row.MustChangePassword) {
    storedHash = await setPassword(row.UserID, next);
  } else if (check.needsUpgrade) {
    // Legacy plaintext row: replace it with a bcrypt hash now that we know the password.
    storedHash = await setPassword(row.UserID, password);
  }

  await recordSuccess(username);
  setCurrentUser(row, storedHash);
  if (credentials.remember) saveSession(state.currentUser, storedHash); else clearSession();
  await query('UPDATE Users SET LastLoginAt = GETDATE() WHERE UserID = @id', { id: [sql.Int, row.UserID] });
  await recordActivity('auth', 'Signed in to OmniDesk', `Role: ${state.currentUser.role}`);
  return { success: true };
}

onTrusted('attempt-login', async (event, credentials) => {
  let reply;
  try {
    reply = await login(credentials);
  } catch (error) {
    console.error('Sign-in failed:', error.message);
    reply = { success: false, error: 'Sign-in failed because of a database error. Please try again.' };
  }
  event.reply('login-response', reply);
  if (reply.success) showPage('index.html');
});

onTrusted('attempt-signup', async (event, credentials) => {
  const username = text(credentials.username, 60).trim();
  const password = text(credentials.password, 200);
  const problem = auth.validateUsername(username) || auth.validatePassword(password);
  if (problem) return event.reply('signup-response', { success: false, error: problem });
  try {
    if (!(await connectDB())) return event.reply('signup-response', { success: false, error: DB_DOWN });
    // The first account on a fresh database becomes the Admin (no default admin password
    // ships with OmniDesk); everyone after that registers as an Employee.
    const inserted = await query(`
      INSERT INTO Users (Username, PasswordHash, Role)
      OUTPUT INSERTED.UserID, INSERTED.Role
      VALUES (@username, @hash, CASE WHEN EXISTS (SELECT 1 FROM Users WHERE Role = 'Admin') THEN 'Employee' ELSE 'Admin' END)`, {
      username: [sql.VarChar, username],
      hash: [sql.VarChar, await auth.hashPassword(password)]
    });
    const row = inserted.recordset[0];
    const recoveryCode = await issueRecoveryCode(row.UserID);
    await recordActivity('auth', 'Account created', `Role: ${row.Role}`, { id: row.UserID, username });
    event.reply('signup-response', { success: true, role: row.Role, recoveryCode });
  } catch (error) {
    const duplicate = /UNIQUE|duplicate/i.test(error.message);
    if (!duplicate) console.error('Registration failed:', error.message);
    event.reply('signup-response', { success: false, error: duplicate ? 'That username is already taken.' : 'Registration failed. Please try again.' });
  }
});

onTrusted('attempt-reset', async (event, credentials) => {
  const username = text(credentials.username, 50).trim();
  const newPassword = text(credentials.newPassword, 200);
  const limiterKey = `reset:${username}`;
  const respond = reply => event.reply('reset-response', reply);
  const waitMs = await lockRemaining(limiterKey);
  if (waitMs) return respond({ success: false, error: lockMessage(waitMs) });
  const problem = auth.validatePassword(newPassword);
  if (problem) return respond({ success: false, error: problem });
  try {
    if (!(await connectDB())) return respond({ success: false, error: DB_DOWN });
    const row = await findUser(username);
    const valid = row?.RecoveryHash ? await matchesRecovery(row, credentials.recoveryCode) : (await wasteTime('x'), false);
    if (!valid || !row.IsActive) {
      await recordFailure(limiterKey);
      await recordActivity('auth', 'Failed password reset', `Username: ${username}`, null);
      return respond({ success: false, error: 'Username or recovery code is not correct. An admin can also reset your password.' });
    }
    await setPassword(row.UserID, newPassword);
    const recoveryCode = await issueRecoveryCode(row.UserID);
    await recordSuccess(limiterKey);
    await recordSuccess(username);
    await recordActivity('auth', 'Password reset with recovery code', '', { id: row.UserID, username: row.Username });
    respond({ success: true, recoveryCode });
  } catch (error) {
    console.error('Password reset failed:', error.message);
    respond({ success: false, error: 'Password reset failed. Please try again.' });
  }
});

/** Sensitive changes ask for the current password again. */
async function confirmPassword(password) {
  const user = requireUser();
  const key = `confirm:${user.username}`;
  const waitMs = await lockRemaining(key);
  if (waitMs) throw new Error(lockMessage(waitMs));
  const row = await findUser(user.username);
  if (!row || !(await auth.verifyPassword(text(password, 200), row.PasswordHash)).valid) {
    await recordFailure(key);
    throw new Error('Current password is incorrect.');
  }
  await recordSuccess(key);
  return row;
}

handle('change-password', async ({ currentPassword, newPassword }) => {
  requireUser();
  if (!currentPassword || !newPassword) throw new Error('Both current and new passwords are required.');
  const problem = auth.validatePassword(newPassword);
  if (problem) throw new Error(problem);
  const row = await confirmPassword(currentPassword);
  const hash = await setPassword(row.UserID, newPassword);
  state.currentUser.stamp = security.passwordStamp(hash);
  // Old remembered sessions no longer match the new hash; keep this device signed in.
  if (hasSession()) saveSession(state.currentUser, hash);
  await recordActivity('auth', 'Changed password');
  return { updated: true };
});

handle('get-security-status', async () => {
  const row = await findUser(requireUser().username);
  return { twoStep: Boolean(row?.TotpEnabled), hasRecoveryCode: Boolean(row?.RecoveryHash) };
});

handle('create-recovery-code', async ({ password }) => {
  const row = await confirmPassword(password);
  const recoveryCode = await issueRecoveryCode(row.UserID);
  await recordActivity('auth', 'Created a new recovery code');
  return { recoveryCode };
});

let pendingTotp = null; // { userId, secret } until the first code confirms it

handle('two-step-start', async ({ password }) => {
  const row = await confirmPassword(password);
  if (row.TotpEnabled) throw new Error('Two-step verification is already on.');
  pendingTotp = { userId: row.UserID, secret: totp.createSecret() };
  return {
    secret: pendingTotp.secret.match(/.{1,4}/g).join(' '),
    qr: await QRCode.toDataURL(totp.otpauthUrl(row.Username, pendingTotp.secret), { margin: 1, width: 220 })
  };
});

handle('two-step-enable', async ({ code }) => {
  const user = requireUser();
  if (pendingTotp?.userId !== user.id) throw new Error('Start two-step setup again.');
  const step = totp.verifyCode(pendingTotp.secret, code);
  if (step === null) throw new Error('That code is not correct. Check that the time on your phone and PC is right, then try the newest code.');
  await query('UPDATE Users SET TotpSecret = @secret, TotpEnabled = 1, TotpLastStep = @step WHERE UserID = @id', {
    secret: [sql.VarChar, pendingTotp.secret], step: [sql.BigInt, step], id: [sql.Int, user.id]
  });
  pendingTotp = null;
  const recoveryCode = await issueRecoveryCode(user.id);
  await recordActivity('auth', 'Turned on two-step verification');
  return { enabled: true, recoveryCode };
});

handle('two-step-disable', async ({ password }) => {
  const row = await confirmPassword(password);
  await query('UPDATE Users SET TotpSecret = NULL, TotpEnabled = 0, TotpLastStep = NULL WHERE UserID = @id', { id: [sql.Int, row.UserID] });
  await recordActivity('auth', 'Turned off two-step verification');
  return { enabled: false };
});

handle('logout-user', async () => {
  if (state.currentUser) await recordActivity('auth', 'Signed out');
  pendingTotp = null;
  signOut();
  return { loggedOut: true };
});
