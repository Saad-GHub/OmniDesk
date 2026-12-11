// Unit tests for auth.js. Run with `npm test` (uses Node's built-in test runner).
const test = require('node:test');
const assert = require('node:assert/strict');
const auth = require('../auth');

test('hashPassword produces a bcrypt hash that verifies', async () => {
  const hash = await auth.hashPassword('Secret123');
  assert.ok(auth.isBcryptHash(hash));
  assert.notEqual(hash, 'Secret123');
  assert.deepEqual(await auth.verifyPassword('Secret123', hash), { valid: true, needsUpgrade: false });
  assert.equal((await auth.verifyPassword('wrong-pass1', hash)).valid, false);
});

test('legacy plaintext passwords still verify and are flagged for upgrade', async () => {
  assert.deepEqual(await auth.verifyPassword('workspace2026', 'workspace2026'), { valid: true, needsUpgrade: true });
  assert.deepEqual(await auth.verifyPassword('nope', 'workspace2026'), { valid: false, needsUpgrade: false });
});

test('verifyPassword rejects missing input', async () => {
  assert.equal((await auth.verifyPassword('', '')).valid, false);
  assert.equal((await auth.verifyPassword(undefined, 'x')).valid, false);
  assert.equal((await auth.verifyPassword('x', null)).valid, false);
});

test('validateUsername', () => {
  assert.equal(auth.validateUsername('saad_admin'), null);
  assert.equal(auth.validateUsername('a.b-c'), null);
  assert.ok(auth.validateUsername('ab'));
  assert.ok(auth.validateUsername('has space'));
  assert.ok(auth.validateUsername(''));
});

test('validatePassword', () => {
  assert.equal(auth.validatePassword('abcdefg1'), null);
  assert.ok(auth.validatePassword('short1'));
  assert.ok(auth.validatePassword('onlyletters'));
  assert.ok(auth.validatePassword('12345678'));
});

test('passwordStrength scores 0-4', () => {
  assert.equal(auth.passwordStrength(''), 0);
  assert.equal(auth.passwordStrength('abcdefgh'), 1);
  assert.equal(auth.passwordStrength('Abcdefgh1234!'), 4);
});
