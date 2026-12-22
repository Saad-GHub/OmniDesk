// Tests for reading a pasted Slack channel link, ID or name.
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseChannelRef } = require('../main/slack-link');

test('reads a channel name, with or without #', () => {
  assert.deepEqual(parseChannelRef('#Design'), { name: 'design' });
  assert.deepEqual(parseChannelRef('  proj-ai_2 '), { name: 'proj-ai_2' });
});

test('reads a bare channel ID', () => {
  assert.deepEqual(parseChannelRef('C02ABCDEFG'), { id: 'C02ABCDEFG' });
});

test('reads Slack web links', () => {
  assert.deepEqual(parseChannelRef('https://app.slack.com/client/T01ABCDEF/C02ABCDEFG'), { id: 'C02ABCDEFG', team: 'T01ABCDEF' });
  assert.deepEqual(parseChannelRef('https://devcubix.slack.com/archives/C02ABCDEFG/p1700000000'), { id: 'C02ABCDEFG' });
});

test('reads slack:// app links', () => {
  assert.deepEqual(parseChannelRef('slack://channel?team=T01ABCDEF&id=C02ABCDEFG'), { id: 'C02ABCDEFG', team: 'T01ABCDEF' });
});

test('refuses links that are not Slack, and text that is not a channel', () => {
  assert.equal(parseChannelRef('https://slack.com.evil.example/archives/C02ABCDEFG'), null);
  assert.equal(parseChannelRef('https://example.com/C02ABCDEFG'), null);
  assert.equal(parseChannelRef('hello world'), null);
  assert.equal(parseChannelRef(''), null);
});
