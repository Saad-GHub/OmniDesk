// Password hashing and credential validation for local OmniDesk accounts.
// Kept free of Electron/SQL imports so it can be unit-tested with `node --test`.
const bcrypt = require('bcryptjs');

const BCRYPT_ROUNDS = 10;
const USERNAME_PATTERN = /^[A-Za-z0-9._-]{3,50}$/;
const MIN_PASSWORD_LENGTH = 8;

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

function validateUsername(username) {
  if (!USERNAME_PATTERN.test(String(username || ''))) {
    return 'Username must be 3-50 characters: letters, numbers, dot, dash or underscore (no spaces).';
  }
  return null;
}

function validatePassword(password) {
  const value = String(password || '');
  if (value.length < MIN_PASSWORD_LENGTH) return `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`;
  if (!/[A-Za-z]/.test(value) || !/\d/.test(value)) return 'Password must contain at least one letter and one number.';
  return null;
}

/** 0-4 score used by the signup strength meter. */
function passwordStrength(password) {
  const value = String(password || '');
  let score = 0;
  if (value.length >= MIN_PASSWORD_LENGTH) score++;
  if (value.length >= 12) score++;
  if (/[a-z]/.test(value) && /[A-Z]/.test(value)) score++;
  if (/\d/.test(value) && /[^A-Za-z0-9]/.test(value)) score++;
  return score;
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
