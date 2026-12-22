// Join requests: asking to be added to a private Slack channel or a ClickUp task.
// Slack and ClickUp have no "request access" API for these, so OmniDesk keeps the request in the
// company database. Someone who is already in the channel, or can open the task, approves it, and
// OmniDesk then adds the requester with that person's own account (Slack invite, ClickUp assignee).
const { sql, query, recordActivity } = require('./db');
const { handle, requireUser } = require('./ipc');

const PROVIDERS = ['slack', 'clickup'];
const MAX_OPEN_PER_USER = 30;

const row = r => ({
  id: r.RequestID,
  provider: r.Provider,
  teamId: r.TeamID,
  targetId: r.TargetID,
  targetName: r.TargetName || '',
  requester: r.RequesterName,
  requesterLabel: r.RequesterLabel || r.RequesterName,
  note: r.Note || '',
  status: r.Status,
  decidedBy: r.DecidedBy || '',
  createdAt: r.CreatedAt,
  decidedAt: r.DecidedAt,
  mine: false
});

/** Saves a pending request; asking twice for the same thing returns the open one. */
async function createRequest(provider, { teamId = '', targetId, targetName = '', externalId, label = '', email = '', note = '' }) {
  const user = requireUser();
  if (!PROVIDERS.includes(provider) || !targetId || !externalId) throw new Error('This request is missing details.');
  const key = {
    provider: [sql.VarChar, provider],
    target: [sql.VarChar, String(targetId).slice(0, 64)],
    userId: [sql.Int, user.id]
  };
  const open = await query(`SELECT * FROM AccessRequests WHERE Provider = @provider AND TargetID = @target AND RequesterID = @userId AND Status = 'pending'`, key);
  if (open.recordset.length) return { request: row(open.recordset[0]), existing: true };
  const count = await query(`SELECT COUNT(*) AS n FROM AccessRequests WHERE RequesterID = @userId AND Status = 'pending'`, { userId: key.userId });
  if (count.recordset[0].n >= MAX_OPEN_PER_USER) throw new Error(`You already have ${MAX_OPEN_PER_USER} open requests. Cancel some of them first.`);
  const added = await query(`
    INSERT INTO AccessRequests (Provider, TeamID, TargetID, TargetName, RequesterID, RequesterName, RequesterExternalID, RequesterLabel, RequesterEmail, Note)
    OUTPUT INSERTED.*
    VALUES (@provider, @team, @target, @name, @userId, @username, @external, @label, @email, @note)`, {
    ...key,
    team: [sql.VarChar, String(teamId || '').slice(0, 40)],
    name: [sql.NVarChar, String(targetName || '').slice(0, 200) || null],
    username: [sql.VarChar, user.username],
    external: [sql.VarChar, String(externalId).slice(0, 64)],
    label: [sql.NVarChar, String(label || '').slice(0, 150) || null],
    email: [sql.NVarChar, String(email || '').slice(0, 254) || null],
    note: [sql.NVarChar, String(note || '').trim().slice(0, 300) || null]
  });
  await recordActivity(provider, 'Asked to join', `${targetName || targetId}`);
  return { request: row(added.recordset[0]), existing: false };
}

/**
 * The current user's own recent requests, and open requests from other people in the given teams.
 * The page shows an incoming request only when this person has the channel or task, since only
 * they can add someone to it.
 */
async function listRequests(provider, teamIds) {
  const user = requireUser();
  const mine = await query(`SELECT TOP 20 * FROM AccessRequests WHERE Provider = @provider AND RequesterID = @userId ORDER BY CreatedAt DESC`, {
    provider: [sql.VarChar, provider], userId: [sql.Int, user.id]
  });
  const teams = [...new Set(['', ...teamIds.map(String)])].slice(0, 20);
  const params = { provider: [sql.VarChar, provider], userId: [sql.Int, user.id] };
  teams.forEach((t, i) => { params[`t${i}`] = [sql.VarChar, t]; });
  const incoming = await query(`
    SELECT TOP 100 * FROM AccessRequests
    WHERE Provider = @provider AND Status = 'pending' AND RequesterID <> @userId
      AND TeamID IN (${teams.map((_, i) => `@t${i}`).join(', ')})
    ORDER BY CreatedAt DESC`, params);
  return {
    mine: mine.recordset.map(r => ({ ...row(r), mine: true })),
    incoming: incoming.recordset.map(row)
  };
}

/** Loads an open request that someone else made, for approving or declining. */
async function openRequest(requestId, provider) {
  const user = requireUser();
  const found = await query('SELECT * FROM AccessRequests WHERE RequestID = @id AND Provider = @provider', {
    id: [sql.Int, Number(requestId) || 0], provider: [sql.VarChar, provider]
  });
  const r = found.recordset[0];
  if (!r) throw new Error('This request no longer exists.');
  if (r.Status !== 'pending') throw new Error(`This request was already ${r.Status}${r.DecidedBy ? ` by ${r.DecidedBy}` : ''}.`);
  if (r.RequesterID === user.id) throw new Error('You cannot approve your own request.');
  return { request: r, externalId: r.RequesterExternalID };
}

/** Marks the request; returns false when someone else decided it first. */
async function finishRequest(requestId, status, detail) {
  const user = requireUser();
  const done = await query(`
    UPDATE AccessRequests SET Status = @status, DecidedBy = @by, DecidedAt = GETDATE()
    WHERE RequestID = @id AND Status = 'pending'`, {
    id: [sql.Int, Number(requestId)], status: [sql.VarChar, status], by: [sql.VarChar, user.username]
  });
  if (done.rowsAffected[0]) await recordActivity('team', status === 'approved' ? 'Approved join request' : 'Declined join request', detail);
  return Boolean(done.rowsAffected[0]);
}

handle('access-request-decline', async ({ provider, requestId }) => {
  requireUser();
  const { request } = await openRequest(requestId, provider);
  await finishRequest(request.RequestID, 'declined', `${request.RequesterName} → ${request.TargetName || request.TargetID}`);
  return { declined: true };
});

handle('access-request-cancel', async ({ requestId }) => {
  const user = requireUser();
  const done = await query(`
    UPDATE AccessRequests SET Status = 'cancelled', DecidedBy = @by, DecidedAt = GETDATE()
    WHERE RequestID = @id AND RequesterID = @userId AND Status = 'pending'`, {
    id: [sql.Int, Number(requestId) || 0], userId: [sql.Int, user.id], by: [sql.VarChar, user.username]
  });
  return { cancelled: Boolean(done.rowsAffected[0]) };
});

module.exports = { createRequest, listRequests, openRequest, finishRequest };
