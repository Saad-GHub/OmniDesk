// Login throttling and "remember me" session checks.
// Kept free of Electron/SQL imports so it can be unit-tested with `node --test`.
const crypto = require('crypto');

const SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000; // remembered sign-in lasts 14 days
const MAX_FREE_ATTEMPTS = 5; // failures before a username is locked
const BASE_LOCK_MS = 30 * 1000; // first lock: 30s, doubling each time, capped below
const MAX_LOCK_MS = 15 * 60 * 1000;

/**
 * Short fingerprint of the stored password hash. Saved inside the session file so a
 * password change (new hash) invalidates every remembered session for that user.
 */
function passwordStamp(storedHash) {
  return crypto.createHash('sha256').update(String(storedHash || '')).digest('hex').slice(0, 32);
}

function createSessionRecord(user, storedHash, now = Date.now()) {
  return { id: user.id, username: user.username, stamp: passwordStamp(storedHash), expiresAt: now + SESSION_TTL_MS };
}

/** Is a decrypted session record still valid for the user row now in the database? */
function isSessionValid(record, row, now = Date.now()) {
  if (!record || !row) return false;
  if (!Number.isFinite(record.expiresAt) || record.expiresAt <= now) return false;
  if (record.id !== row.UserID || record.username !== row.Username) return false;
  const expected = Buffer.from(passwordStamp(row.PasswordHash));
  const actual = Buffer.from(String(record.stamp || ''));
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

/** In-memory per-username lockout with exponential back-off. */
function createLoginLimiter({ maxFreeAttempts = MAX_FREE_ATTEMPTS, baseLockMs = BASE_LOCK_MS, maxLockMs = MAX_LOCK_MS } = {}) {
  const entries = new Map();
  const keyOf = username => String(username || '').trim().toLowerCase();

  return {
    /** Milliseconds left on a lock, or 0 when the username may try again. */
    lockRemaining(username, now = Date.now()) {
      const entry = entries.get(keyOf(username));
      return entry && entry.lockedUntil > now ? entry.lockedUntil - now : 0;
    },
    recordFailure(username, now = Date.now()) {
      const key = keyOf(username);
      const entry = entries.get(key) || { failures: 0, lockedUntil: 0 };
      entry.failures += 1;
      if (entry.failures >= maxFreeAttempts) {
        const step = entry.failures - maxFreeAttempts;
        entry.lockedUntil = now + Math.min(baseLockMs * 2 ** step, maxLockMs);
      }
      entries.set(key, entry);
      return entry;
    },
    recordSuccess(username) {
      entries.delete(keyOf(username));
    }
  };
}

module.exports = { SESSION_TTL_MS, passwordStamp, createSessionRecord, isSessionValid, createLoginLimiter };
