// Password hashing and credential validation for local OmniDesk accounts.
// Kept free of Electron/SQL imports so it can be unit-tested with `node --test`.
const bcrypt = require('bcryptjs');

const BCRYPT_ROUNDS = 10;
const { MIN_PASSWORD_LENGTH, validateUsername, validatePassword, passwordStrength } = require('./validation');

function isBcryptHash(value) {
  return typeof value === 'string' && /^\$2[aby]\$\d{2}\$.{53}$/.test(value);
}

async function hashPassword(plain) {
  return bcrypt.hash(String(plain), BCRYPT_ROUNDS);
}

/**
 * Checks a password against what is stored in Users.PasswordHash.
 * Older rows hold plaintext; those still verify, and `needsUpgrade`
 * tells the caller to replace them with a bcrypt hash.
 */
async function verifyPassword(plain, stored) {
  if (typeof plain !== 'string' || typeof stored !== 'string' || !stored) {
    return { valid: false, needsUpgrade: false };
  }
  if (isBcryptHash(stored)) {
    return { valid: await bcrypt.compare(plain, stored), needsUpgrade: false };
  }
  const a = Buffer.from(plain);
  const b = Buffer.from(stored);
  const valid = a.length === b.length && require('crypto').timingSafeEqual(a, b);
  return { valid, needsUpgrade: valid };
}

module.exports = {
  MIN_PASSWORD_LENGTH,
  isBcryptHash,
  hashPassword,
  verifyPassword,
  validateUsername,
  validatePassword,
  passwordStrength
};
