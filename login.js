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

// UI Toggles
const loginForm = document.getElementById('login-form');
const signupForm = document.getElementById('signup-form');

document.getElementById('show-signup').addEventListener('click', () => {
  loginForm.style.display = 'none';
  signupForm.style.display = 'block';
  document.getElementById('signup-username').focus();
});

document.getElementById('show-login').addEventListener('click', () => {
  signupForm.style.display = 'none';
  loginForm.style.display = 'block';
  document.getElementById('login-username').focus();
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

function showSignupError(message) {
  document.getElementById('signup-success').style.display = 'none';
  document.getElementById('signup-error-text').textContent = message;
  document.getElementById('signup-error').style.display = 'block';
}

// --- Login Logic ---
document.getElementById('btn-login').addEventListener('click', () => {
  const user = document.getElementById('login-username').value;
  const pass = document.getElementById('login-password').value;
  const remember = document.getElementById('login-remember').checked;
  document.getElementById('login-error').style.display = 'none';
  document.getElementById('btn-login').innerText = 'Authenticating...';
  ipcRenderer.send('attempt-login', { username: user, password: pass, remember });
});

ipcRenderer.on('login-response', (event, response) => {
  if (response.success) {
    document.getElementById('btn-login').innerText = 'Loading...';
  } else {
    document.getElementById('btn-login').innerText = 'Secure Login';
    document.getElementById('login-error-text').textContent = response.error || 'Invalid credentials. Please try again.';
    document.getElementById('login-error').style.display = 'block';
  }
});

// --- Sign Up Logic ---
document.getElementById('btn-signup').addEventListener('click', () => {
  const user = document.getElementById('signup-username').value.trim();
  const pass = document.getElementById('signup-password').value;

  if (!user || !pass) return; // Prevent empty submissions

  const problem = auth.validateUsername(user) || auth.validatePassword(pass);
  if (problem) {
    showSignupError(problem);
    return;
  }

  document.getElementById('signup-error').style.display = 'none';
  document.getElementById('btn-signup').innerText = 'Registering...';
  ipcRenderer.send('attempt-signup', { username: user, password: pass });
});

ipcRenderer.on('signup-response', (event, response) => {
  document.getElementById('btn-signup').innerText = 'Register Account';
  if (response.success) {
    document.getElementById('signup-error').style.display = 'none';
    document.getElementById('signup-success-text').textContent = response.role === 'Admin'
      ? 'Admin account created (first user on this database). You can now log in.'
      : 'Account created! You can now log in.';
    document.getElementById('signup-success').style.display = 'block';
    document.getElementById('signup-username').value = '';
    document.getElementById('signup-password').value = '';
    strengthBar.dataset.score = '0';
  } else {
    showSignupError(response.error || 'Registration failed. Username may exist.');
  }
});
