const test = require('node:test');
const assert = require('node:assert/strict');
const { toItems, fromItems, diffItems } = require('../team-store');

const state = {
  hiredWorkers: [{ id: 'hire-2', name: 'Bilal' }, { id: 'hire-1', name: 'Zoya' }],
  linkedinJobs: [{ id: 'job-1', title: 'QA Engineer' }],
  slackWaiting: [{ hireId: 'hire-1', channelId: 'sl-C1' }],
  taskChannels: { 'cu-1': 'sl-C1' },
  onboardingTemplate: ['Laptop ready', 'Meet the team'],
  lastPipelineRun: { name: 'Bilal' }
};
const rowsOf = items => [...items.values()].map(i => ({ Kind: i.kind, ItemID: i.id, Data: i.json }));

test('team data goes to rows and comes back the same, in the same order', () => {
  assert.deepEqual(fromItems(rowsOf(toItems(state))), state);
});

test('only changed and removed items are written', () => {
  const known = new Map([...toItems(state)].map(([k, v]) => [k, v.json]));
  const next = { ...state, hiredWorkers: [{ id: 'hire-2', name: 'Bilal Khan' }], taskChannels: { 'cu-1': 'sl-C1', 'cu-2': 'sl-C2' } };
  const { upserts, deletes } = diffItems(known, next);
  assert.deepEqual(upserts.map(u => `${u.kind}|${u.id}`).sort(), ['hire|hire-2', 'taskChannel|cu-2']);
  assert.deepEqual(deletes, [{ kind: 'hire', id: 'hire-1' }]);
});

test('a field the page did not send is never deleted', () => {
  const known = new Map([...toItems(state)].map(([k, v]) => [k, v.json]));
  const { upserts, deletes } = diffItems(known, { hiredWorkers: state.hiredWorkers });
  assert.equal(upserts.length, 0);
  assert.equal(deletes.length, 0);
});

test('items without an id are skipped', () => {
  assert.equal(toItems({ hiredWorkers: [{ name: 'no id' }, { id: '' }] }).size, 0);
});
