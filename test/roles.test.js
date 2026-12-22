const test = require('node:test');
const assert = require('node:assert/strict');
const { ROLES, PERMISSIONS, can, permissionsOf, normalRole } = require('../roles');

test('there are three roles and an unknown role counts as Employee', () => {
  assert.deepEqual(ROLES, ['Admin', 'Manager', 'Employee']);
  assert.equal(normalRole('Owner'), 'Employee');
  assert.equal(normalRole(undefined), 'Employee');
});

test('Admin can do everything', () => {
  assert.deepEqual(permissionsOf('Admin'), Object.keys(PERMISSIONS));
});

test('Manager hires and runs projects but does not manage the team', () => {
  for (const p of ['hiring.run', 'candidates.manage', 'clickup.list.create', 'clickup.task.delete', 'slack.channel.create', 'team.view']) assert.ok(can('Manager', p), p);
  for (const p of ['team.manage', 'audit.all', 'clickup.space.create']) assert.ok(!can('Manager', p), p);
});

test('Employee gets none of the guarded actions', () => {
  assert.deepEqual(permissionsOf('Employee'), []);
  assert.ok(!can('Employee', 'hiring.run'));
  assert.ok(!can('Admin', 'no.such.permission'));
});
