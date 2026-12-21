// Time-based one-time passwords (RFC 6238, SHA-1, 6 digits, 30 s) and recovery codes.
// No Electron/SQL imports so it can be unit-tested with `node --test`.
const crypto = require('crypto');

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const STEP_SECONDS = 30;

function base32Encode(buffer) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    value &= (1 << bits) - 1;
  }
  return bits ? out + ALPHABET[(value << (5 - bits)) & 31] : out;
}

function base32Decode(text) {
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of String(text).toUpperCase().replace(/[\s=-]/g, '')) {
    const index = ALPHABET.indexOf(ch);
    if (index < 0) throw new Error('Invalid base32 text.');
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
    value &= (1 << bits) - 1;
  }
  return Buffer.from(out);
}

const createSecret = () => base32Encode(crypto.randomBytes(20));
const currentStep = (now = Date.now()) => Math.floor(now / 1000 / STEP_SECONDS);

function codeForStep(secret, step) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const hmac = crypto.createHmac('sha1', base32Decode(secret)).update(counter).digest();
  const offset = hmac[hmac.length - 1] & 15;
  return String((hmac.readUInt32BE(offset) & 0x7fffffff) % 1000000).padStart(6, '0');
}

/**
 * Returns the matching time step, or null. Accepts one step of clock drift either way and
 * refuses any step at or before `lastStep`, so a code cannot be used twice.
 */
function verifyCode(secret, code, { now = Date.now(), lastStep = null } = {}) {
  const clean = String(code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(clean) || !secret) return null;
  for (const step of [0, -1, 1].map(offset => currentStep(now) + offset)) {
    if (lastStep !== null && step <= Number(lastStep)) continue;
    if (crypto.timingSafeEqual(Buffer.from(codeForStep(secret, step)), Buffer.from(clean))) return step;
  }
  return null;
}

function otpauthUrl(username, secret) {
  return `otpauth://totp/OmniDesk:${encodeURIComponent(username)}?secret=${secret}&issuer=OmniDesk&algorithm=SHA1&digits=6&period=${STEP_SECONDS}`;
}

/** 80-bit code shown once, like ABCD-EFGH-IJKL-MNOP. */
const createRecoveryCode = () => base32Encode(crypto.randomBytes(10)).match(/.{4}/g).join('-');
const normalizeRecoveryCode = code => String(code || '').toUpperCase().replace(/[^A-Z2-7]/g, '');

module.exports = { base32Encode, base32Decode, createSecret, currentStep, codeForStep, verifyCode, otpauthUrl, createRecoveryCode, normalizeRecoveryCode };
