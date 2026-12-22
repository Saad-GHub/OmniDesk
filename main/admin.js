// Team management. Every change here re-checks in SQL Server that the caller is an Admin.
const crypto = require('crypto');
const auth = require('../auth');
const { sql, query, transaction, recordActivity } = require('./db');
const { handle, requireUser, requireAdmin } = require('./ipc');

const { ROLES: ROLE_LIST, can } = require('../roles');

const ROLES = new Set(ROLE_LIST);

// Admins and Managers get the full team list; employees only get their own row.
handle('get-team-users', async () => {
  const user = requireUser();
  const isAdmin = can(user.role, 'team.view');
  const { recordset } = await query(`SELECT UserID, Username, Role, IsActive, MustChangePassword, TotpEnabled, CreatedAt, LastLoginAt
    FROM Users ${isAdmin ? '' : 'WHERE UserID = @id'} ORDER BY UserID ASC`, isAdmin ? {} : { id: [sql.Int, user.id] });
  return recordset.map(row => ({ ...row, isSelf: row.UserID === user.id }));
});

async function targetUser(userId, run = query) {
  const { recordset } = await run('SELECT UserID, Username, Role, IsActive FROM Users WITH (UPDLOCK, HOLDLOCK) WHERE UserID = @id', { id: [sql.Int, Number(userId)] });
  if (!recordset[0]) throw new Error('That user no longer exists.');
  return recordset[0];
}

/** Changes a user inside a transaction and refuses to leave the workspace without an Admin. */
async function changeUser(userId, statement, params) {
  const admin = await requireAdmin();
  if (Number(userId) === admin.id) throw new Error('You cannot change your own role or status. Ask another admin.');
  return transaction(async run => {
    const target = await targetUser(userId, run);
    await run(statement, { ...params, id: [sql.Int, target.UserID] });
    const { recordset } = await run("SELECT COUNT(*) AS n FROM Users WITH (UPDLOCK, HOLDLOCK) WHERE Role = 'Admin' AND IsActive = 1");
    if (!recordset[0].n) throw new Error('The workspace needs at least one active Admin.');
    return target;
  });
}

handle('admin-set-role', async ({ userId, role }) => {
  if (!ROLES.has(role)) throw new Error('Unknown role.');
  const target = await changeUser(userId, 'UPDATE Users SET Role = @role WHERE UserID = @id', { role: [sql.VarChar, role] });
  await recordActivity('admin', `Changed role of ${target.Username}`, `${target.Role} → ${role}`);
  return { updated: true };
});

handle('admin-set-active', async ({ userId, active }) => {
  const target = await changeUser(userId, 'UPDATE Users SET IsActive = @active WHERE UserID = @id', { active: [sql.Bit, Boolean(active)] });
  await recordActivity('admin', `${active ? 'Turned on' : 'Turned off'} account ${target.Username}`);
  return { updated: true };
});

// Sets a temporary password that must be changed at the next sign-in. It is returned once
// and never written to the log.
handle('admin-reset-password', async ({ userId, clearTwoStep }) => {
  const admin = await requireAdmin();
  if (Number(userId) === admin.id) throw new Error('Use Settings → Security to change your own password.');
  const target = await targetUser(userId);
  const temporaryPassword = `Omni-${crypto.randomBytes(6).toString('base64url')}-${crypto.randomInt(10, 100)}`;
  await query(`UPDATE Users SET PasswordHash = @hash, MustChangePassword = 1, RecoveryHash = NULL
    ${clearTwoStep ? ', TotpEnabled = 0, TotpSecret = NULL, TotpLastStep = NULL' : ''} WHERE UserID = @id`, {
    hash: [sql.VarChar, await auth.hashPassword(temporaryPassword)], id: [sql.Int, target.UserID]
  });
  await recordActivity('admin', `Reset password of ${target.Username}`, clearTwoStep ? 'Two-step verification also turned off' : '');
  return { username: target.Username, temporaryPassword };
});
