// Saves and loads the workspace. Candidates live in SQL Server; everything else (settings,
// cached provider data) stays in one JSON file per user on this PC.
const { app } = require('electron');
const fs = require('fs');
const path = require('path');
const { MAX_CANDIDATES, toRow, fromRow, diffCandidates, mergeCandidates } = require('../candidate-store');
const { sql, query, transaction } = require('./db');
const { handle, requireUser } = require('./ipc');

const MAX_STATE_BYTES = 20 * 1024 * 1024;
const statePath = userId => path.join(app.getPath('userData'), `workspace-state-${userId}.json`);

// What SQL Server holds for a user: { userId, map: id -> details JSON }. Stays null until the
// rows were really read, because "not loaded" must never be mistaken for "deleted by the user".
let known = null;
let queue = Promise.resolve();

/** Runs database work for candidates one at a time and in order. */
function inOrder(work) {
  const result = queue.then(work);
  queue = result.catch(() => {});
  return result;
}

async function loadCandidates(userId) {
  const { recordset } = await query('SELECT CandidateID, Name, Email, JobTitle, Stage, Rating, Details FROM Candidates WHERE UserID = @user', { user: [sql.Int, userId] });
  known = { userId, map: new Map(recordset.map(row => [row.CandidateID, row.Details])) };
  return recordset.map(fromRow);
}

async function storeCandidates(userId, candidates) {
  const { upserts, deletes } = diffCandidates(known.map, candidates);
  if (!upserts.length && !deletes.length) return;
  await transaction(async run => {
    for (const candidate of upserts) {
      const row = toRow(candidate);
      await run(`
        UPDATE Candidates SET Name = @name, Email = @email, JobTitle = @job, Stage = @stage, Rating = @rating,
          NextInterviewAt = @next, HiredFor = @hiredFor, Details = @details, UpdatedAt = GETDATE()
        WHERE UserID = @user AND CandidateID = @id;
        IF @@ROWCOUNT = 0
          INSERT INTO Candidates (UserID, CandidateID, Name, Email, JobTitle, Stage, Rating, NextInterviewAt, HiredFor, Details)
          VALUES (@user, @id, @name, @email, @job, @stage, @rating, @next, @hiredFor, @details);`, {
        user: [sql.Int, userId], id: [sql.NVarChar, row.id], name: [sql.NVarChar, row.name], email: [sql.NVarChar, row.email],
        job: [sql.NVarChar, row.jobTitle], stage: [sql.VarChar, row.stage], rating: [sql.TinyInt, row.rating],
        next: [sql.DateTime, row.nextInterviewAt], hiredFor: [sql.NVarChar, row.hiredFor], details: [sql.NVarChar(sql.MAX), row.details]
      });
    }
    for (const id of deletes) {
      await run('DELETE FROM Candidates WHERE UserID = @user AND CandidateID = @id', { user: [sql.Int, userId], id: [sql.NVarChar, id] });
    }
  });
  for (const candidate of upserts) known.map.set(candidate.id, JSON.stringify(candidate));
  for (const id of deletes) known.map.delete(id);
}

function readStateFile(userId) {
  const file = statePath(userId);
  if (!fs.existsSync(file)) return { state: null };
  try {
    return { state: JSON.parse(fs.readFileSync(file, 'utf8')) };
  } catch (error) {
    // Keep the damaged file so nothing is lost for good, and start clean.
    const backup = `${file}.damaged-${Date.now()}`;
    try { fs.renameSync(file, backup); } catch (renameError) { console.error('Could not set aside the damaged workspace file:', renameError.message); }
    console.error('Workspace file is damaged:', error.message);
    return { state: null, warning: `Your saved workspace file was damaged and has been set aside (${path.basename(backup)}).` };
  }
}

function writeStateFile(userId, state) {
  const file = statePath(userId);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(state), 'utf8');
  fs.renameSync(`${file}.tmp`, file);
}

handle('get-workspace-state', async () => {
  const user = requireUser();
  known = null;
  return inOrder(async () => {
    const { state, warning } = readStateFile(user.id);
    try {
      const candidates = mergeCandidates(await loadCandidates(user.id), state?.candidates);
      return { state: { ...state, candidates }, isNew: !state, warning };
    } catch (error) {
      known = null;
      console.error('Could not load candidates:', error.message);
      return { state, isNew: !state, warning: 'Candidates could not be read from SQL Server. Changes are kept on this PC and saved to the database the next time OmniDesk opens.' };
    }
  });
});

handle('save-workspace-state', async state => {
  const user = requireUser();
  if (!state || typeof state !== 'object' || Array.isArray(state)) throw new Error('Invalid workspace state.');
  if (Buffer.byteLength(JSON.stringify(state), 'utf8') > MAX_STATE_BYTES) throw new Error('Workspace is too large to save.');
  const { candidates = [], ...rest } = state;
  if (!Array.isArray(candidates) || candidates.length > MAX_CANDIDATES) throw new Error('Too many candidates to save.');
  return inOrder(async () => {
    if (known?.userId === user.id) {
      try {
        await storeCandidates(user.id, candidates);
        writeStateFile(user.id, rest);
        return { saved: true };
      } catch (error) {
        console.error('Could not save candidates:', error.message);
      }
    }
    // Database not reachable: keep the candidates in the file; they are merged at the next start.
    writeStateFile(user.id, { ...rest, candidates });
    return { saved: true, candidatesPending: true };
  });
});
