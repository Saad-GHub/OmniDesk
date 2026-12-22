// Login / registration screen controller (moved out of login.html so a strict CSP can apply).
// Runs sandboxed: IPC comes from preload.js (window.omniIpc), icons from the lucide UMD build.
const ipcRenderer = window.omniIpc;
const lucide = window.lucide;
const auth = window.omniValidation;

document.documentElement.setAttribute('data-theme', localStorage.getItem('omnidesk-theme') || 'dark');

// --- Visual-only helpers: icons, theme toggle, password peek ---
function renderThemeIcon() {
  const isLight = document.documentElement.getAttribute('data-theme') === 'light';
  document.getElementById('auth-theme-toggle').innerHTML = `<i data-lucide="${isLight ? 'moon' : 'sun'}"></i>`;
  lucide.createIcons({ icons: lucide.icons });
}
renderThemeIcon();
document.getElementById('auth-theme-toggle').addEventListener('click', event => {
  const next = document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
  const apply = () => {
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem('omnidesk-theme', next);
    renderThemeIcon();
  };
  if (window.omniMotion) window.omniMotion.themeWipe(event.currentTarget, apply);
  else apply();
});
document.querySelectorAll('.peek-btn').forEach(btn => {
  btn.addEventListener('click', (e) => {
    e.preventDefault();
    const input = document.getElementById(btn.getAttribute('data-peek'));
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    btn.innerHTML = `<i data-lucide="${show ? 'eye-off' : 'eye'}"></i>`;
    lucide.createIcons({ icons: lucide.icons });
  });
});

// Only one of these panels is visible at a time.
const PANELS = ['login-form', 'signup-form', 'reset-form', 'recovery-panel'];
function showPanel(id, focusId) {
  for (const panel of PANELS) document.getElementById(panel).style.display = panel === id ? 'block' : 'none';
  if (focusId) document.getElementById(focusId).focus();
}
document.getElementById('show-signup').addEventListener('click', () => showPanel('signup-form', 'signup-username'));
document.getElementById('show-login').addEventListener('click', () => showPanel('login-form', 'login-username'));
document.getElementById('show-reset').addEventListener('click', () => {
  document.getElementById('reset-username').value = document.getElementById('login-username').value;
  showPanel('reset-form', 'reset-username');
});
document.getElementById('reset-back').addEventListener('click', () => showPanel('login-form', 'login-username'));

function showRecoveryCode(title, code) {
  document.getElementById('recovery-title').textContent = title;
  document.getElementById('recovery-code').textContent = code;
  document.getElementById('recovery-copy').textContent = 'Copy code';
  showPanel('recovery-panel', 'recovery-done');
}
document.getElementById('recovery-copy').addEventListener('click', async event => {
  const button = event.currentTarget;
  try {
    await navigator.clipboard.writeText(document.getElementById('recovery-code').textContent);
    button.textContent = 'Copied';
  } catch {
    button.textContent = 'Could not copy. Select the code and press Ctrl+C.';
  }
});
document.getElementById('recovery-done').addEventListener('click', () => {
  document.getElementById('recovery-code').textContent = '';
  showPanel('login-form', 'login-username');
});

// Enter-key navigation: Username -> Password -> Submit
const loginUserInput = document.getElementById('login-username');
const loginPassInput = document.getElementById('login-password');
const signupUserInput = document.getElementById('signup-username');
const signupPassInput = document.getElementById('signup-password');
loginUserInput.focus();
loginUserInput.addEventListener('keydown', e => {
  if (e.key === 'Enter') { e.preventDefault(); loginPassInput.focus(); }
});
loginPassInput.addEventListener('keydown', e => {
  if (e.key === 'Enter') { e.preventDefault(); document.getElementById('btn-login').click(); }
});
signupUserInput.addEventListener('keydown', e => {
  if (e.key === 'Enter') { e.preventDefault(); signupPassInput.focus(); }
});
signupPassInput.addEventListener('keydown', e => {
  if (e.key === 'Enter') { e.preventDefault(); document.getElementById('btn-signup').click(); }
});

// --- Signup validation + strength meter ---
const strengthBar = document.getElementById('signup-strength');
const signupHint = document.getElementById('signup-hint');
const defaultHint = signupHint.textContent;
signupPassInput.addEventListener('input', () => {
  strengthBar.dataset.score = signupPassInput.value ? String(Math.max(1, auth.passwordStrength(signupPassInput.value))) : '0';
  signupHint.textContent = defaultHint;
  signupHint.classList.remove('bad');
});

function showSignupError(message, ...fields) {
  markInvalid(...fields);
  document.getElementById('signup-error-text').textContent = message;
  document.getElementById('signup-error').style.display = 'block';
}

// --- Login Logic ---
const codeField = document.getElementById('login-code-field');
const newPassField = document.getElementById('login-newpass-field');
const codeInput = document.getElementById('login-code');
const newPassInput = document.getElementById('login-newpass');
for (const input of [codeInput, newPassInput]) {
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); document.getElementById('btn-login').click(); }
  });
}
// A different account starts again without the extra steps.
loginUserInput.addEventListener('input', () => {
  codeField.hidden = newPassField.hidden = true;
  codeInput.value = newPassInput.value = '';
});

/** Marks the field(s) the message is about; typing in a field clears its mark. */
function markInvalid(...inputs) {
  document.querySelectorAll('input[aria-invalid="true"]').forEach(i => i.removeAttribute('aria-invalid'));
  inputs.filter(Boolean).forEach(i => i.setAttribute('aria-invalid', 'true'));
}
document.addEventListener('input', e => { if (e.target.matches?.('input[aria-invalid]')) e.target.removeAttribute('aria-invalid'); });

function showLoginMessage(message, ...fields) {
  markInvalid(...fields);
  document.getElementById('login-error-text').textContent = message;
  document.getElementById('login-error').style.display = 'block';
}

document.getElementById('btn-login').addEventListener('click', () => {
  const user = document.getElementById('login-username').value;
  const pass = document.getElementById('login-password').value;
  const remember = document.getElementById('login-remember').checked;
  if (!user.trim() || !pass) {
    showLoginMessage(!user.trim() ? 'Enter your username.' : 'Enter your password.', user.trim() ? loginPassInput : loginUserInput);
    (user.trim() ? loginPassInput : loginUserInput).focus();
    return;
  }
  document.getElementById('login-error').style.display = 'none';
  markInvalid();
  document.getElementById('btn-login').innerText = 'Signing in…';
  ipcRenderer.send('attempt-login', { username: user, password: pass, remember, code: codeInput.value.trim(), newPassword: newPassInput.value });
});

ipcRenderer.on('login-response', (event, response) => {
  if (response.success) {
    document.getElementById('btn-login').innerText = 'Loading...';
  } else {
    document.getElementById('btn-login').innerText = 'Sign in';
    if (response.mustChange) {
      newPassField.hidden = false;
      newPassInput.focus();
      showLoginMessage(response.error || 'Your password was reset by an admin. Choose a new one to continue.');
    } else if (response.needsCode) {
      codeField.hidden = false;
      codeInput.value = '';
      codeInput.focus();
      showLoginMessage(response.error || 'Enter the 6-digit code from your authenticator app.');
    } else {
      showLoginMessage(response.error || 'Wrong username or password. Please try again.', loginUserInput, loginPassInput);
    }
  }
});

// --- Sign Up Logic ---
document.getElementById('btn-signup').addEventListener('click', () => {
  const user = document.getElementById('signup-username').value.trim();
  const pass = document.getElementById('signup-password').value;

  if (!user || !pass) {
    showSignupError(!user ? 'Choose a username.' : 'Choose a password.', user ? signupPassInput : signupUserInput);
    (user ? signupPassInput : signupUserInput).focus();
    return;
  }

  const problem = auth.validateUsername(user) || auth.validatePassword(pass);
  if (problem) {
    showSignupError(problem, auth.validateUsername(user) ? signupUserInput : signupPassInput);
    return;
  }

  document.getElementById('signup-error').style.display = 'none';
  document.getElementById('btn-signup').innerText = 'Creating account…';
  ipcRenderer.send('attempt-signup', { username: user, password: pass });
});

ipcRenderer.on('signup-response', (event, response) => {
  document.getElementById('btn-signup').innerText = 'Create account';
  if (response.success) {
    document.getElementById('signup-error').style.display = 'none';
    loginUserInput.value = document.getElementById('signup-username').value;
    document.getElementById('signup-username').value = '';
    document.getElementById('signup-password').value = '';
    strengthBar.dataset.score = '0';
    showRecoveryCode(response.role === 'Admin' ? 'Admin account created. Save your recovery code' : 'Account created. Save your recovery code', response.recoveryCode);
  } else {
    showSignupError(response.error || 'Registration failed. Username may exist.');
  }
});

// --- Password reset ---
function showResetError(message) {
  document.getElementById('reset-error-text').textContent = message;
  document.getElementById('reset-error').style.display = 'block';
}
for (const id of ['reset-username', 'reset-code', 'reset-password']) {
  document.getElementById(id).addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); document.getElementById('btn-reset').click(); }
  });
}
document.getElementById('btn-reset').addEventListener('click', () => {
  const username = document.getElementById('reset-username').value.trim();
  const recoveryCode = document.getElementById('reset-code').value.trim();
  const newPassword = document.getElementById('reset-password').value;
  const problem = !username || !recoveryCode ? 'Enter your username and recovery code.' : auth.validatePassword(newPassword);
  if (problem) { showResetError(problem); return; }
  document.getElementById('reset-error').style.display = 'none';
  document.getElementById('btn-reset').innerText = 'Resetting…';
  ipcRenderer.send('attempt-reset', { username, recoveryCode, newPassword });
});
ipcRenderer.on('reset-response', (event, response) => {
  document.getElementById('btn-reset').innerText = 'Reset password';
  if (!response.success) { showResetError(response.error || 'Password reset failed.'); return; }
  loginUserInput.value = document.getElementById('reset-username').value.trim();
  document.getElementById('reset-code').value = '';
  document.getElementById('reset-password').value = '';
  showRecoveryCode('Password changed. Save your new recovery code', response.recoveryCode);
});
