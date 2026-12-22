// Tests for reading a pasted ClickUp task link or ID.
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseTaskRef } = require('../main/clickup-link');

test('reads task IDs and custom IDs', () => {
  assert.deepEqual(parseTaskRef('86b0x1y2z'), { id: '86b0x1y2z' });
  assert.deepEqual(parseTaskRef('#86b0x1y2z'), { id: '86b0x1y2z' });
  assert.deepEqual(parseTaskRef('dev-42'), { customId: 'DEV-42' });
});

test('reads ClickUp task links', () => {
  assert.deepEqual(parseTaskRef('https://app.clickup.com/t/86b0x1y2z'), { id: '86b0x1y2z' });
  assert.deepEqual(parseTaskRef('https://app.clickup.com/t/9012345/DEV-123'), { customId: 'DEV-123', team: '9012345' });
});

test('refuses other sites and plain words', () => {
  assert.equal(parseTaskRef('https://evil.example/t/86b0x1y2z'), null);
  assert.equal(parseTaskRef('https://clickup.com.evil.example/t/86b0x1y2z'), null);
  assert.equal(parseTaskRef('https://app.clickup.com/settings'), null);
  assert.equal(parseTaskRef('general'), null);
  assert.equal(parseTaskRef(''), null);
});
