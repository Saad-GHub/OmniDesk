// Unit tests for security.js (login throttling and remembered sessions).
const test = require('node:test');
const assert = require('node:assert/strict');
const security = require('../security');
const validation = require('../validation');

const row = { UserID: 7, Username: 'ayesha', PasswordHash: '$2b$10$hashA' };

test('a fresh session record is valid for the same user and hash', () => {
  const record = security.createSessionRecord({ id: 7, username: 'ayesha' }, row.PasswordHash, 1000);
  assert.equal(security.isSessionValid(record, row, 2000), true);
});

test('session stops working after a password change', () => {
  const record = security.createSessionRecord({ id: 7, username: 'ayesha' }, row.PasswordHash, 1000);
  assert.equal(security.isSessionValid(record, { ...row, PasswordHash: '$2b$10$hashB' }, 2000), false);
});

test('session expires after the TTL', () => {
  const record = security.createSessionRecord({ id: 7, username: 'ayesha' }, row.PasswordHash, 0);
  assert.equal(security.isSessionValid(record, row, security.SESSION_TTL_MS + 1), false);
});

test('old-format sessions (no stamp/expiry) are rejected', () => {
  assert.equal(security.isSessionValid({ id: 7, username: 'ayesha' }, row, 1000), false);
  assert.equal(security.isSessionValid(null, row), false);
  assert.equal(security.isSessionValid({ id: 8, username: 'ayesha', stamp: security.passwordStamp(row.PasswordHash), expiresAt: 5000 }, row, 1000), false);
});

test('login limiter locks after repeated failures and backs off', () => {
  const limiter = security.createLoginLimiter({ maxFreeAttempts: 3, baseLockMs: 1000, maxLockMs: 3000 });
  for (let i = 0; i < 2; i++) limiter.recordFailure('User', 0);
  assert.equal(limiter.lockRemaining('user', 0), 0);
  limiter.recordFailure('user', 0);
  assert.equal(limiter.lockRemaining('USER', 0), 1000);
  limiter.recordFailure('user', 1000);
  assert.equal(limiter.lockRemaining('user', 1000), 2000);
  limiter.recordFailure('user', 3000);
  limiter.recordFailure('user', 3000);
  assert.equal(limiter.lockRemaining('user', 3000), 3000, 'lock is capped');
  limiter.recordSuccess('user');
  assert.equal(limiter.lockRemaining('user', 3000), 0);
});

test('passwords longer than bcrypt can hash are rejected', () => {
  assert.match(validation.validatePassword(`a1${'x'.repeat(80)}`), /at most/);
  assert.equal(validation.validatePassword('abcdefg1'), null);
});
