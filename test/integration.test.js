// Runs the real main-process handlers against a fake Electron and an in-memory SQL Server:
// shared team data, role checks and sign-in locks, end to end through the IPC layer.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const realSql = require('mssql');

const root = path.join(__dirname, '..');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omnidesk-test-'));

// ---------------------------------------------------------------- fake Electron
const handlers = new Map();
const listeners = new Map();
const KEY = 0x5a;
const electron = {
  app: { getPath: () => dataDir, isPackaged: false, getVersion: () => '0.0.0', on() {}, whenReady: () => Promise.resolve() },
  ipcMain: { handle: (name, fn) => handlers.set(name, fn), on: (name, fn) => listeners.set(name, fn) },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: text => Buffer.from([...Buffer.from(text, 'utf8')].map(b => b ^ KEY)),
    decryptString: buffer => Buffer.from([...buffer].map(b => b ^ KEY)).toString('utf8')
  },
  shell: { openExternal: async () => {} },
  BrowserWindow: class {},
  Notification: class { static isSupported() { return false; } }
};

// ---------------------------------------------------------------- fake SQL Server
const db = { users: new Map(), candidates: new Map(), items: new Map(), limits: new Map(), down: false, writes: 0 };
let clock = 0;
const valuesOf = params => Object.fromEntries(Object.entries(params).map(([k, [, v]]) => [k, v]));
async function query(text, params = {}) {
  if (db.down) throw new Error('Cannot reach the OmniDesk database.');
  const p = valuesOf(params);
  const rs = recordset => ({ recordset, rowsAffected: [recordset.length] });
  if (/FROM Users WHERE UserID/.test(text)) return rs([db.users.get(p.id)].filter(Boolean));
  if (/FROM Users WHERE Username/.test(text)) return rs([...db.users.values()].filter(u => u.Username === p.username));
  if (/SELECT CandidateID/.test(text)) return rs([...db.candidates.values()].sort((a, b) => b.UpdatedAt - a.UpdatedAt));
  if (/SELECT Kind, ItemID, Data FROM TeamItems WHERE Kind = 'job'/.test(text)) return rs([...db.items.values()].filter(i => i.Kind === 'job'));
  if (/SELECT Kind, ItemID, Data FROM TeamItems/.test(text)) return rs([...db.items.values()]);
  if (/UPDATE Candidates/.test(text)) {
    db.writes++;
    const old = db.candidates.get(p.id);
    db.candidates.set(p.id, { UserID: old?.UserID ?? p.user, CandidateID: p.id, Name: p.name, Email: p.email, JobTitle: p.job, Stage: p.stage, Rating: p.rating, Details: p.details, UpdatedAt: ++clock });
    return rs([]);
  }
  if (/DELETE FROM Candidates/.test(text)) { db.writes++; db.candidates.delete(p.id); return rs([]); }
  if (/UPDATE TeamItems/.test(text)) { db.writes++; db.items.set(`${p.kind}|${p.id}`, { Kind: p.kind, ItemID: p.id, Data: p.data }); return rs([]); }
  if (/DELETE FROM TeamItems/.test(text)) { db.writes++; db.items.delete(`${p.kind}|${p.id}`); return rs([]); }
  if (/SELECT Failures, LockedUntilMs FROM LoginLimits/.test(text)) {
    const row = db.limits.get(p.key);
    return rs(row ? [{ Failures: row.failures, LockedUntilMs: row.until }] : []);
  }
  if (/UPDATE LoginLimits/.test(text)) { db.limits.set(p.key, { failures: p.failures, until: p.until }); return rs([]); }
  if (/DELETE FROM LoginLimits/.test(text)) { db.limits.delete(p.key); return rs([]); }
  if (/UPDATE Users SET/.test(text)) return rs([]);
  throw new Error(`Fake SQL does not know: ${text.trim().slice(0, 60)}`);
}
const fakeDb = {
  sql: realSql, query, DB_DOWN: 'Cannot reach the OmniDesk database.',
  connectDB: async () => !db.down,
  transaction: async work => work(query),
  recordActivity: async () => {}
};

const stub = (request, exports) => { require.cache[require.resolve(request)] = { id: request, filename: request, loaded: true, exports }; };
stub('electron', electron);
stub('../main/db', fakeDb);

const state = require('../main/state');
const security = require('../security');
const auth = require('../auth');
require('../main/workspace');
require('../main/clickup');
require('../main/pipeline');
require('../main/auth-ipc');

// ---------------------------------------------------------------- helpers
const sender = { send() {} };
state.mainWindow = { isDestroyed: () => false, webContents: sender };
const event = { sender, senderFrame: { url: pathToFileURL(path.join(root, 'index.html')).href } };

function addUser(id, username, role, hash = `hash-${id}`) {
  db.users.set(id, { UserID: id, Username: username, Role: role, IsActive: true, PasswordHash: hash, MustChangePassword: false });
}
function signIn(id) {
  const row = db.users.get(id);
  state.currentUser = { id, username: row.Username, role: row.Role, stamp: security.passwordStamp(row.PasswordHash) };
  state.userCheckedAt = 0;
}
const call = (channel, payload) => handlers.get(channel)(event, payload);

addUser(1, 'admin', 'Admin');
addUser(2, 'manager', 'Manager');
addUser(3, 'employee', 'Employee');

// ---------------------------------------------------------------- shared team data
test('a candidate and a hire saved by a Manager are seen by the Admin', async () => {
  signIn(2);
  await call('get-workspace-state');
  await call('save-workspace-state', { changes: {
    candidates: [{ id: 'cand-1', name: 'Zoya Test', email: 'zoya@example.com', stage: 'hired' }],
    hiredWorkers: [{ id: 'hire-1', name: 'Zoya Test', role: 'QA Engineer' }],
    notifications: [{ id: 'n1', title: 'only for the manager' }]
  } });

  signIn(1);
  const { state: admin } = await call('get-workspace-state');
  assert.deepEqual(admin.candidates.map(c => c.name), ['Zoya Test']);
  assert.deepEqual(admin.hiredWorkers.map(h => h.name), ['Zoya Test']);
  assert.equal(admin.notifications, undefined, 'personal data stays with its owner');
});

test('saving only one part never deletes the others', async () => {
  signIn(1);
  await call('get-workspace-state');
  await call('save-workspace-state', { changes: { linkedinJobs: [{ id: 'job-1', title: 'QA Engineer' }] } });
  assert.equal(db.candidates.size, 1);
  assert.ok(db.items.has('hire|hire-1'));
  assert.ok(db.items.has('job|job-1'));
});

test('a teammate\'s change shows up through get-team-data', async () => {
  signIn(1);
  await call('get-workspace-state');
  db.items.set('hire|hire-2', { Kind: 'hire', ItemID: 'hire-2', Data: JSON.stringify({ id: 'hire-2', name: 'Bilal', _order: 1 }) });
  const { shared, fields } = await call('get-team-data');
  assert.equal(shared, true);
  assert.deepEqual(fields.hiredWorkers.map(h => h.name), ['Zoya Test', 'Bilal']);
});

test('an Employee gets no candidates and cannot change them', async () => {
  signIn(3);
  const { state: emp } = await call('get-workspace-state');
  assert.equal(emp.candidates, undefined);
  const before = db.writes;
  await call('save-workspace-state', { changes: { candidates: [], hiredWorkers: [] } });
  assert.equal(db.writes, before, 'nothing was written to SQL Server');
  assert.equal(db.candidates.size, 1);
  // Employees read the open jobs (to share them), and nothing else of the team data.
  const { fields } = await call('get-team-data');
  assert.deepEqual(Object.keys(fields), ['linkedinJobs']);
  assert.deepEqual(fields.linkedinJobs.map(j => j.title), ['QA Engineer']);
  assert.equal(fields.linkedinJobs[0].applicants, undefined);
  assert.deepEqual(emp.linkedinJobs.map(j => j.title), ['QA Engineer']);
  assert.equal(emp.hiredWorkers, undefined);
});

test('the personal file on this PC is encrypted', () => {
  const files = fs.readdirSync(dataDir).filter(f => f.startsWith('workspace-state-2'));
  assert.deepEqual(files, ['workspace-state-2.dat']);
  assert.ok(!fs.readFileSync(path.join(dataDir, files[0])).includes('only for the manager'));
});

test('changes made while the database is down are kept and saved later', async () => {
  signIn(2);
  await call('get-workspace-state');
  db.down = true;
  const reply = await call('save-workspace-state', { changes: { linkedinJobs: [{ id: 'job-1', title: 'QA Engineer' }, { id: 'job-2', title: 'Designer' }] } });
  assert.equal(reply.candidatesPending, true);
  db.down = false;
  await call('get-workspace-state');
  assert.ok(db.items.has('job|job-2'));
});

// ---------------------------------------------------------------- role checks
test('roles are enforced by the handlers, and a role change in SQL applies at once', async () => {
  signIn(3);
  await assert.rejects(call('clickup-create-space', { teamId: '1', name: 'X' }), /Only an Admin/);
  await assert.rejects(call('clickup-create-list', { spaceId: '1', name: 'X' }), /Only an Admin or a Manager/);
  await assert.rejects(call('execute-hiring-pipeline', {}), /Only an Admin or a Manager/);
  signIn(2);
  await assert.rejects(call('clickup-create-space', { teamId: '1', name: 'X' }), /Only an Admin/);
  db.users.get(2).Role = 'Employee';
  await assert.rejects(call('clickup-delete-task', { taskId: 'abc' }), /Only an Admin or a Manager/);
  db.users.get(2).Role = 'Manager';
});

// ---------------------------------------------------------------- sign-in locks
test('a sign-in lock survives restarting OmniDesk', async () => {
  addUser(9, 'locktest', 'Employee', await auth.hashPassword('Right-Password-123'));
  const attempt = password => new Promise(resolve => {
    listeners.get('attempt-login')({ ...event, reply: (_channel, reply) => resolve(reply) }, { username: 'locktest', password });
  });
  let reply;
  for (let i = 0; i < 5; i++) reply = await attempt('wrong');
  assert.match(reply.error, /Too many failed attempts/);

  // "Restart": a fresh copy of the sign-in code with an empty memory.
  for (const file of ['../main/auth-ipc', '../security']) delete require.cache[require.resolve(file)];
  require('../main/auth-ipc');
  reply = await attempt('Right-Password-123');
  assert.match(reply.error, /Too many failed attempts/);
});

test.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
