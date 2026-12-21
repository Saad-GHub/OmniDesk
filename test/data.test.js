const test = require('node:test');
const assert = require('node:assert/strict');
const { csvCell, toCsv } = require('../csv');
const store = require('../candidate-store');

test('CSV quotes separators and disarms formulas', () => {
  assert.equal(csvCell('a,b'), '"a,b"');
  assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(csvCell('=HYPERLINK("http://x")'), '"\'=HYPERLINK(""http://x"")"');
  for (const text of ['+1', '-1', '@x']) assert.equal(csvCell(text), `'${text}`);
  assert.equal(toCsv([{ a: 1 }], [['A', r => r.a]]), '\uFEFFA\r\n1\r\n');
});

test('a candidate survives the trip through a database row', () => {
  const candidate = { id: 'c1', name: 'Ayesha', email: 'a@x.com', jobTitle: 'Dev', stage: 'interview', rating: 4, noteLog: [{ text: 'Good' }] };
  const row = store.toRow(candidate);
  const back = store.fromRow({ CandidateID: row.id, Name: row.name, Email: row.email, JobTitle: row.jobTitle, Stage: row.stage, Rating: row.rating, Details: row.details });
  assert.deepEqual(back, candidate);
});

test('columns edited in SQL Server win over the stored JSON', () => {
  const details = JSON.stringify({ id: 'c1', name: 'Old', stage: 'new' });
  assert.equal(store.fromRow({ CandidateID: 'c1', Name: 'New', Stage: 'offer', Details: details }).stage, 'offer');
  assert.equal(store.fromRow({ CandidateID: 'c1', Name: 'New', Stage: 'offer', Details: 'broken' }).name, 'New');
});

test('odd values are cleaned before they reach the database', () => {
  const row = store.toRow({ id: 'c1', name: '', stage: 'hacked', rating: 99 });
  assert.deepEqual([row.name, row.stage, row.rating], ['Candidate', 'new', null]);
});

test('the next interview is the soonest one still scheduled', () => {
  const now = Date.parse('2026-01-01T00:00:00Z');
  const interviews = [
    { status: 'done', startsAt: '2026-01-02T00:00:00Z' }, { status: 'scheduled', startsAt: '2025-12-01T00:00:00Z' },
    { status: 'scheduled', startsAt: '2026-01-05T00:00:00Z' }, { status: 'scheduled', startsAt: '2026-01-03T00:00:00Z' }
  ];
  assert.equal(store.toRow({ id: 'a', name: 'A', interviews }, now).nextInterviewAt.toISOString(), '2026-01-03T00:00:00.000Z');
});

test('only changed candidates are written and only removed ones deleted', () => {
  const a = { id: 'a', name: 'A' };
  const b = { id: 'b', name: 'B' };
  const known = new Map([a, b, { id: 'gone' }].map(c => [c.id, JSON.stringify(c)]));
  const { upserts, deletes } = store.diffCandidates(known, [a, { ...b, name: 'B2' }, { id: 'n', name: 'N' }, null, { name: 'no id' }]);
  assert.deepEqual(upserts.map(c => c.id), ['b', 'n']);
  assert.deepEqual(deletes, ['gone']);
});

test('merging keeps the newer copy and never drops a candidate', () => {
  const sql = [{ id: 'a', name: 'sql', updatedAt: '2026-01-02' }, { id: 'b', name: 'sql', updatedAt: '2026-01-01' }];
  const file = [{ id: 'a', name: 'file', updatedAt: '2026-01-01' }, { id: 'b', name: 'file', updatedAt: '2026-01-02' }, { id: 'c', name: 'file' }];
  const merged = Object.fromEntries(store.mergeCandidates(sql, file).map(c => [c.id, c.name]));
  assert.deepEqual(merged, { a: 'sql', b: 'file', c: 'file' });
  assert.equal(store.mergeCandidates(sql, undefined).length, 2);
});
