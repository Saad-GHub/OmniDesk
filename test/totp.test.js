const test = require('node:test');
const assert = require('node:assert/strict');
const totp = require('../totp');

const RFC_SECRET = totp.base32Encode(Buffer.from('12345678901234567890'));

test('codes match the RFC 6238 test vectors (last six digits)', () => {
  for (const [seconds, code] of [[59, '287082'], [1111111109, '081804'], [1234567890, '005924'], [20000000000, '353130']]) {
    assert.equal(totp.codeForStep(RFC_SECRET, Math.floor(seconds / 30)), code);
  }
});

test('base32 round-trips random secrets', () => {
  for (let i = 0; i < 20; i++) {
    const secret = totp.createSecret();
    assert.equal(secret.length, 32);
    assert.equal(totp.base32Encode(totp.base32Decode(secret)), secret);
  }
});

test('a code is accepted one step early or late, not two', () => {
  const now = 1234567890 * 1000;
  const step = totp.currentStep(now);
  assert.equal(totp.verifyCode(RFC_SECRET, totp.codeForStep(RFC_SECRET, step - 1), { now }), step - 1);
  assert.equal(totp.verifyCode(RFC_SECRET, totp.codeForStep(RFC_SECRET, step + 1), { now }), step + 1);
  assert.equal(totp.verifyCode(RFC_SECRET, totp.codeForStep(RFC_SECRET, step - 2), { now }), null);
});

test('a used code cannot be used again', () => {
  const now = 1234567890 * 1000;
  const code = totp.codeForStep(RFC_SECRET, totp.currentStep(now));
  const step = totp.verifyCode(RFC_SECRET, code, { now });
  assert.equal(totp.verifyCode(RFC_SECRET, code, { now, lastStep: step }), null);
  assert.equal(totp.verifyCode(RFC_SECRET, code, { now, lastStep: String(step) }), null);
});

test('junk codes are rejected', () => {
  for (const code of ['', null, '12345', '1234567', 'abcdef', '12 34']) assert.equal(totp.verifyCode(RFC_SECRET, code), null);
});

test('recovery codes ignore case, spaces and dashes', () => {
  const code = totp.createRecoveryCode();
  assert.match(code, /^([A-Z2-7]{4}-){3}[A-Z2-7]{4}$/);
  assert.equal(totp.normalizeRecoveryCode(` ${code.toLowerCase().replace(/-/g, ' ')} `), code.replace(/-/g, ''));
});
