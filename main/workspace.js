// Saves and loads the workspace.
//   - Team data lives in SQL Server and is shared by everyone who hires (Admins and Managers):
//     candidates (Candidates table) and new hires, jobs, the onboarding checklist and more
//     (TeamItems table, see team-store.js).
//   - Everything else (settings, notifications, cached Gmail/Slack/ClickUp data) is personal and
//     stays in one file per user on this PC, encrypted with Windows safeStorage.
// The page sends only the parts of the workspace that changed.
const { app, safeStorage } = require('electron');
const fs = require('fs');
const path = require('path');
const { MAX_CANDIDATES, toRow, fromRow, diffCandidates, mergeCandidates } = require('../candidate-store');
const { TEAM_FIELDS, toItems, fromItems, diffItems } = require('../team-store');
const { can } = require('../roles');
const { sql, query, transaction } = require('./db');
const { handle, requireUser } = require('./ipc');

const MAX_STATE_BYTES = 20 * 1024 * 1024;
const SHARED_KEYS = ['candidates', ...TEAM_FIELDS];
const filePath = (userId, ext) => path.join(app.getPath('userData'), `workspace-state-${userId}.${ext}`);

// What SQL Server holds: { userId, shared, candidates: Map id -> JSON, items: Map "kind|id" -> JSON }.
// Stays null until the rows were really read, because "not loaded" must never be mistaken for
// "deleted by the user". `cache` is the whole workspace as last loaded or saved.
let known = null;
let cache = null;
let queue = Promise.resolve();

/** Runs workspace work one call at a time and in order. */
function inOrder(work) {
  const result = queue.then(work);
  queue = result.catch(() => {});
  return result;
}

const omit = (state, keys) => Object.fromEntries(Object.entries(state || {}).filter(([k]) => !keys.includes(k)));
const pick = (state, keys) => Object.fromEntries(keys.filter(k => state?.[k] !== undefined).map(k => [k, state[k]]));

// ---------------------------------------------------------------- the file on this PC
const canEncrypt = () => {
  try { return safeStorage.isEncryptionAvailable(); } catch { return false; }
};

function readStateFile(userId) {
  const encrypted = filePath(userId, 'dat');
  const plain = filePath(userId, 'json'); // older versions kept it unencrypted
  const file = fs.existsSync(encrypted) ? encrypted : fs.existsSync(plain) ? plain : null;
  if (!file) return { state: null };
  try {
    const text = file === encrypted ? safeStorage.decryptString(fs.readFileSync(file)) : fs.readFileSync(file, 'utf8');
    return { state: JSON.parse(text) };
  } catch (error) {
    // Keep the damaged file so nothing is lost for good, and start clean.
    const backup = `${file}.damaged-${Date.now()}`;
    try { fs.renameSync(file, backup); } catch (renameError) { console.error('Could not set aside the damaged workspace file:', renameError.message); }
    console.error('Workspace file is damaged:', error.message);
    return { state: null, warning: `Your saved workspace file was damaged and has been set aside (${path.basename(backup)}).` };
  }
}

function writeStateFile(userId, state) {
  const secure = canEncrypt();
  const file = filePath(userId, secure ? 'dat' : 'json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const text = JSON.stringify(state);
  fs.writeFileSync(`${file}.tmp`, secure ? safeStorage.encryptString(text) : text);
  fs.renameSync(`${file}.tmp`, file);
  // Once the encrypted copy is written, the old readable one goes.
  if (secure) fs.rmSync(filePath(userId, 'json'), { force: true });
}

// ---------------------------------------------------------------- team data in SQL Server
async function loadTeam() {
  const [cands, items] = await Promise.all([
    query('SELECT CandidateID, Name, Email, JobTitle, Stage, Rating, Details FROM Candidates ORDER BY UpdatedAt DESC'),
    query('SELECT Kind, ItemID, Data FROM TeamItems')
  ]);
  // Before sharing, two people could each have saved a candidate with the same ID: the newest wins.
  const seen = new Map();
  for (const row of cands.recordset) if (!seen.has(row.CandidateID)) seen.set(row.CandidateID, row);
  return {
    candidateRows: [...seen.values()],
    candidates: [...seen.values()].map(fromRow),
    itemRows: items.recordset,
    fields: fromItems(items.recordset)
  };
}

/** The company's jobs, without anything about candidates: what Employees may see. */
async function loadOpenJobs() {
  const { recordset } = await query("SELECT Kind, ItemID, Data FROM TeamItems WHERE Kind = 'job'");
  return (fromItems(recordset).linkedinJobs || []).filter(job => job.status !== 'closed').map(job => ({
    id: job.id, title: job.title, department: job.department || '', url: job.url || '', createdAt: job.createdAt || ''
  }));
}

function rememberTeam(userId, team) {
  known = {
    userId, shared: true,
    candidates: new Map(team.candidateRows.map(row => [row.CandidateID, row.Details])),
    items: new Map(team.itemRows.map(row => [`${row.Kind}|${row.ItemID}`, row.Data]))
  };
}

/** Writes the changed candidates and team items; only fields present in `changes` are compared. */
async function storeTeam(userId, changes) {
  const candidates = changes.candidates;
  if (candidates !== undefined && (!Array.isArray(candidates) || candidates.length > MAX_CANDIDATES)) throw new Error('Too many candidates to save.');
  const cand = candidates ? diffCandidates(known.candidates, candidates) : { upserts: [], deletes: [] };
  const team = diffItems(known.items, pick(changes, TEAM_FIELDS));
  if (!cand.upserts.length && !cand.deletes.length && !team.upserts.length && !team.deletes.length) return;
  await transaction(async run => {
    for (const candidate of cand.upserts) {
      const row = toRow(candidate);
      await run(`
        UPDATE Candidates SET Name = @name, Email = @email, JobTitle = @job, Stage = @stage, Rating = @rating,
          NextInterviewAt = @next, HiredFor = @hiredFor, Details = @details, UpdatedAt = GETDATE()
        WHERE CandidateID = @id;
        IF @@ROWCOUNT = 0
          INSERT INTO Candidates (UserID, CandidateID, Name, Email, JobTitle, Stage, Rating, NextInterviewAt, HiredFor, Details)
          VALUES (@user, @id, @name, @email, @job, @stage, @rating, @next, @hiredFor, @details);`, {
        user: [sql.Int, userId], id: [sql.NVarChar, row.id], name: [sql.NVarChar, row.name], email: [sql.NVarChar, row.email],
        job: [sql.NVarChar, row.jobTitle], stage: [sql.VarChar, row.stage], rating: [sql.TinyInt, row.rating],
        next: [sql.DateTime, row.nextInterviewAt], hiredFor: [sql.NVarChar, row.hiredFor], details: [sql.NVarChar(sql.MAX), row.details]
      });
    }
    for (const id of cand.deletes) await run('DELETE FROM Candidates WHERE CandidateID = @id', { id: [sql.NVarChar, id] });
    for (const item of team.upserts) {
      await run(`
        UPDATE TeamItems SET Data = @data, UpdatedBy = @user, UpdatedAt = GETDATE() WHERE Kind = @kind AND ItemID = @id;
        IF @@ROWCOUNT = 0 INSERT INTO TeamItems (Kind, ItemID, Data, UpdatedBy) VALUES (@kind, @id, @data, @user);`, {
        kind: [sql.VarChar, item.kind], id: [sql.NVarChar, item.id], data: [sql.NVarChar(sql.MAX), item.json], user: [sql.Int, userId]
      });
    }
    for (const item of team.deletes) await run('DELETE FROM TeamItems WHERE Kind = @kind AND ItemID = @id', { kind: [sql.VarChar, item.kind], id: [sql.NVarChar, item.id] });
  });
  for (const candidate of cand.upserts) known.candidates.set(candidate.id, JSON.stringify(candidate));
  for (const id of cand.deletes) known.candidates.delete(id);
  for (const item of team.upserts) known.items.set(`${item.kind}|${item.id}`, item.json);
  for (const item of team.deletes) known.items.delete(`${item.kind}|${item.id}`);
}

// ---------------------------------------------------------------- handlers
handle('get-workspace-state', async () => {
  const user = requireUser();
  known = null;
  cache = null;
  return inOrder(async () => {
    const { state: local, warning } = readStateFile(user.id);
    let state = { ...local };
    let problem = warning;
    if (!can(user.role, 'candidates.manage')) {
      // Employees do not see candidates or hiring data and never change them; they only read the
      // company's open jobs, so they can share and refer.
      known = { userId: user.id, shared: false };
      state = omit(state, [...SHARED_KEYS, 'teamPending']);
      try { state.linkedinJobs = await loadOpenJobs(); } catch (error) { console.error('Could not load open jobs:', error.message); }
    } else {
      try {
        const team = await loadTeam();
        rememberTeam(user.id, team);
        // The file only holds team data from before sharing existed or from a time the database was
        // down. It is added item by item (the file's copy wins for the same item), so nobody else's
        // hires or jobs are lost.
        const items = new Map(team.itemRows.map(row => [`${row.Kind}|${row.ItemID}`, row]));
        for (const [key, item] of toItems(pick(local, TEAM_FIELDS))) items.set(key, { Kind: item.kind, ItemID: item.id, Data: item.json });
        const teamFields = fromItems([...items.values()]);
        state = { ...omit(state, ['teamPending']), ...teamFields, candidates: mergeCandidates(team.candidates, local?.candidates) };
        // Anything newer here than in SQL Server (or kept here before sharing existed) goes up now.
        await storeTeam(user.id, pick(state, SHARED_KEYS));
        writeStateFile(user.id, omit(state, SHARED_KEYS));
      } catch (error) {
        known = null;
        console.error('Could not load team data:', error.message);
        problem = 'Candidates and hiring data could not be read from SQL Server. Changes are kept on this PC and saved to the database the next time OmniDesk opens.';
      }
    }
    cache = { userId: user.id, state };
    return { state, isNew: !local, warning: problem };
  });
});

handle('save-workspace-state', async payload => {
  const user = requireUser();
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('Invalid workspace state.');
  // { changes: { key: value } } holds only what changed; a plain object is a whole workspace.
  const changes = payload.changes && typeof payload.changes === 'object' && !Array.isArray(payload.changes) ? payload.changes : payload;
  if (Buffer.byteLength(JSON.stringify(changes), 'utf8') > MAX_STATE_BYTES) throw new Error('Workspace is too large to save.');
  return inOrder(async () => {
    const base = cache?.userId === user.id ? cache.state : readStateFile(user.id).state || {};
    const state = { ...base, ...changes };
    if (Buffer.byteLength(JSON.stringify(state), 'utf8') > MAX_STATE_BYTES) throw new Error('Workspace is too large to save.');
    cache = { userId: user.id, state };
    if (known?.userId === user.id && !known.shared) {
      writeStateFile(user.id, omit(state, SHARED_KEYS));
      return { saved: true };
    }
    if (known?.userId === user.id) {
      try {
        await storeTeam(user.id, pick(changes, SHARED_KEYS));
        writeStateFile(user.id, omit(state, SHARED_KEYS));
        return { saved: true };
      } catch (error) {
        console.error('Could not save team data:', error.message);
      }
    }
    // Database not reachable: keep everything in the file; it goes up the next time OmniDesk opens.
    writeStateFile(user.id, { ...state, teamPending: true });
    return { saved: true, candidatesPending: true };
  });
});

// Other people's changes: the page asks for the team data again now and then and when it gets focus.
handle('get-team-data', async () => {
  const user = requireUser();
  if (known?.userId !== user.id) return { shared: false };
  if (!can(user.role, 'candidates.manage')) return { shared: true, fields: { linkedinJobs: await loadOpenJobs() } };
  if (!known.shared) return { shared: false };
  return inOrder(async () => {
    const team = await loadTeam();
    rememberTeam(user.id, team);
    const fields = { ...team.fields, candidates: team.candidates };
    if (cache?.userId === user.id) cache.state = { ...cache.state, ...fields };
    return { shared: true, fields };
  });
});
