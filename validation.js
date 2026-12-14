// Username/password rules shared by the main process (auth.js) and the login page.
// No dependencies, so it loads both through Node `require` and as a plain <script>.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.omniValidation = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const USERNAME_PATTERN = /^[A-Za-z0-9._-]{3,50}$/;
  const MIN_PASSWORD_LENGTH = 8;
  const MAX_PASSWORD_LENGTH = 72; // bcrypt ignores bytes past 72

  function validateUsername(username) {
    if (!USERNAME_PATTERN.test(String(username || ''))) {
      return 'Username must be 3-50 characters: letters, numbers, dot, dash or underscore (no spaces).';
    }
    return null;
  }

  function validatePassword(password) {
    const value = String(password || '');
    if (value.length < MIN_PASSWORD_LENGTH) return `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`;
    if (value.length > MAX_PASSWORD_LENGTH) return `Password must be at most ${MAX_PASSWORD_LENGTH} characters.`;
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

  return { MIN_PASSWORD_LENGTH, MAX_PASSWORD_LENGTH, validateUsername, validatePassword, passwordStrength };
});
