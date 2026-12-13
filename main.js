const { app, BrowserWindow, ipcMain, safeStorage, shell } = require('electron');
const sql = require('mssql');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');
const auth = require('./auth');
const { buildLinkedInFeed } = require('./linkedin-email');

loadEnvFile();

let mainWindow;
let currentUser = null;
const activeOAuthWindows = new Set();

function loadEnvFile() {
  // Project folder first (development), then the per-user app data folder
  // (installed builds, where the app folder is read-only and has no .env).
  const candidates = [path.join(__dirname, '.env')];
  try { candidates.push(path.join(app.getPath('userData'), '.env')); } catch {}
  for (const envPath of candidates) {
    try {
      if (!fs.existsSync(envPath)) continue;
      for (const line of fs.readFileSync(envPath, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/)) {
        const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
        if (match && !match[1].startsWith('#') && !process.env[match[1]]) {
          process.env[match[1]] = match[2].replace(/^(["'])(.*)\1$/, '$2');
        }
      }
    } catch (error) {
      console.error('Could not read .env:', error.message);
    }
  }
}

// Database Configuration
// Values come from .env (see .env.example): DB_USER, DB_PASSWORD, DB_SERVER, DB_NAME.
const dbConfig = {
  user: process.env.DB_USER || 'sa',
  password: process.env.DB_PASSWORD || '',
  server: process.env.DB_SERVER || 'localhost',
  database: process.env.DB_NAME || 'OmniDeskDB',
  options: {
    encrypt: process.env.DB_ENCRYPT === 'true',
    trustServerCertificate: process.env.DB_TRUST_SERVER_CERTIFICATE !== 'false'
  }
};
if (!process.env.DB_PASSWORD) {
  console.warn('⚠️  DB_PASSWORD is not set in .env — SQL Server login will likely fail.');
}

let dbReady = null;

function connectDB() {
  dbReady = dbReady || connectDBOnce();
  return dbReady;
}

async function connectDBOnce() {
  try {
    await sql.connect(dbConfig);
    await sql.query(`
      IF NOT EXISTS (SELECT * FROM sysobjects WHERE name='ActivityLogs' AND xtype='U')
      BEGIN
        CREATE TABLE ActivityLogs (
          LogID INT IDENTITY(1,1) PRIMARY KEY,
          UserID INT NULL,
          Username VARCHAR(50) NULL,
          Category VARCHAR(30) NOT NULL,
          ActionTitle VARCHAR(150) NOT NULL,
          Details NVARCHAR(500) NULL,
          CreatedAt DATETIME DEFAULT GETDATE()
        );
      END
    `);
    console.log('✅ Microsoft SQL Server Connected Successfully');
    return true;
  } catch (err) {
    console.error('❌ Database Connection Failed:', err.message);
    return false;
  }
}

// --- "Remember me" session (encrypted with Windows safeStorage) ---
function getSessionPath() {
  return path.join(app.getPath('userData'), 'session.dat');
}

function saveSession(user) {
  try {
    if (!safeStorage.isEncryptionAvailable()) return;
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    fs.writeFileSync(getSessionPath(), safeStorage.encryptString(JSON.stringify({ id: user.id, username: user.username })));
  } catch (error) {
    console.error('Could not save session:', error.message);
  }
}

function clearSession() {
  try { fs.rmSync(getSessionPath(), { force: true }); } catch {}
}

async function restoreSession() {
  try {
    if (!fs.existsSync(getSessionPath()) || !safeStorage.isEncryptionAvailable()) return false;
    const saved = JSON.parse(safeStorage.decryptString(fs.readFileSync(getSessionPath())));
    if (!(await connectDB())) return false;
    const request = new sql.Request();
    request.input('userId', sql.Int, saved.id);
    request.input('username', sql.VarChar, saved.username);
    const result = await request.query('SELECT UserID, Username, Role FROM Users WHERE UserID = @userId AND Username = @username');
    if (!result.recordset.length) { clearSession(); return false; }
    const row = result.recordset[0];
    currentUser = { id: row.UserID, username: row.Username, role: row.Role || 'Employee' };
    await recordActivity('auth', 'Session restored', `Role: ${currentUser.role}`);
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.loadFile('index.html');
    return true;
  } catch {
    clearSession();
    return false;
  }
}

async function recordActivity(category, title, details = '') {
  try {
    const req = new sql.Request();
    req.input('userId', sql.Int, currentUser?.id || null);
    req.input('username', sql.VarChar, currentUser?.username || 'system');
    req.input('category', sql.VarChar, String(category).slice(0, 30));
    req.input('title', sql.VarChar, String(title).slice(0, 150));
    req.input('details', sql.NVarChar, String(details || '').slice(0, 500));
    await req.query('INSERT INTO ActivityLogs (UserID, Username, Category, ActionTitle, Details) VALUES (@userId, @username, @category, @title, @details)');
  } catch {
    // Do not break app flow if SQL logging is temporarily unavailable.
  }
}

function createWindow() {
  const appIcon = path.join(__dirname, 'omnidesk.ico');
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    icon: appIcon,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false
    }
  });
  mainWindow.setIcon(appIcon);
  // Loads the login window first
  mainWindow.loadFile('login.html');
}

if (process.platform === 'win32') {
  app.setAppUserModelId('com.devcubix.omnidesk');
}

app.whenReady().then(() => {
  connectDB();
  createWindow();
  restoreSession();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// --- Authentication (Login/Signup) ---
ipcMain.on('attempt-login', async (event, credentials) => {
  try {
    const request = new sql.Request();
    request.input('userParam', sql.VarChar, credentials.username);
    const result = await request.query('SELECT * FROM Users WHERE Username = @userParam');
    const row = result.recordset[0];
    const check = row ? await auth.verifyPassword(String(credentials.password || ''), row.PasswordHash) : { valid: false };

    if (check.valid) {
      currentUser = {
        id: row.UserID,
        username: row.Username,
        role: row.Role || 'Employee'
      };
      if (check.needsUpgrade) {
        // Legacy plaintext row: replace it with a bcrypt hash now that we know the password.
        try {
          const upgrade = new sql.Request();
          upgrade.input('userId', sql.Int, row.UserID);
          upgrade.input('hash', sql.VarChar, await auth.hashPassword(credentials.password));
          await upgrade.query('UPDATE Users SET PasswordHash = @hash WHERE UserID = @userId');
        } catch (error) {
          console.error('Password hash upgrade failed:', error.message);
        }
      }
      if (credentials.remember) saveSession(currentUser); else clearSession();
      await recordActivity('auth', 'Signed in to OmniDesk', `Role: ${currentUser.role}`);
      event.reply('login-response', { success: true });
      mainWindow.loadFile('index.html'); 
    } else {
      event.reply('login-response', { success: false });
    }
  } catch (err) {
    event.reply('login-response', { success: false });
  }
});

ipcMain.on('attempt-signup', async (event, credentials) => {
  const validationError = auth.validateUsername(credentials?.username) || auth.validatePassword(credentials?.password);
  if (validationError) {
    event.reply('signup-response', { success: false, error: validationError });
    return;
  }
  try {
    const request = new sql.Request();
    request.input('newUser', sql.VarChar, credentials.username);
    request.input('newPass', sql.VarChar, await auth.hashPassword(credentials.password));
    await request.query("INSERT INTO Users (Username, PasswordHash, Role) VALUES (@newUser, @newPass, 'Employee')");
    event.reply('signup-response', { success: true });
  } catch (err) {
    const duplicate = /UNIQUE|duplicate/i.test(err.message);
    event.reply('signup-response', { success: false, error: duplicate ? 'That username is already taken.' : 'Registration failed. Please try again.' });
  }
});

const OAUTH_REDIRECT_URI = process.env.OAUTH_REDIRECT_URI || 'https://localhost/omnidesk/oauth/callback';

ipcMain.handle('change-password', async (_event, { currentPassword, newPassword }) => {
  if (!currentUser) throw new Error('Please sign in first.');
  if (!currentPassword || !newPassword) throw new Error('Both current and new passwords are required.');
  const passwordError = auth.validatePassword(newPassword);
  if (passwordError) throw new Error(passwordError);
  const checkReq = new sql.Request();
  checkReq.input('userId', sql.Int, currentUser.id);
  const found = await checkReq.query('SELECT PasswordHash FROM Users WHERE UserID = @userId');
  const check = found.recordset.length ? await auth.verifyPassword(String(currentPassword), found.recordset[0].PasswordHash) : { valid: false };
  if (!check.valid) throw new Error('Current password is incorrect.');
  const updateReq = new sql.Request();
  updateReq.input('userId', sql.Int, currentUser.id);
  updateReq.input('newPass', sql.VarChar, await auth.hashPassword(newPassword));
  await updateReq.query('UPDATE Users SET PasswordHash = @newPass WHERE UserID = @userId');
  return { updated: true };
});

ipcMain.handle('logout-user', async () => {
  currentUser = null;
  clearSession();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.loadFile('login.html');
  }
  return { loggedOut: true };
});
const SLACK_REDIRECT_URI = process.env.SLACK_REDIRECT_URI || 'http://localhost:43821/omnidesk/oauth/callback';
const providers = {
  gmail: {
    clientId: 'GOOGLE_CLIENT_ID', clientSecret: 'GOOGLE_CLIENT_SECRET',
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token',
    scopes: ['openid', 'email', 'profile', 'https://www.googleapis.com/auth/gmail.readonly'],
    profile: async token => {
      const response = await apiJson('https://openidconnect.googleapis.com/v1/userinfo', token);
      return { id: response.sub, email: response.email, name: response.name, avatar: response.picture };
    }
  },
  slack: {
    clientId: 'SLACK_CLIENT_ID', clientSecret: 'SLACK_CLIENT_SECRET',
    authorize: 'https://slack.com/oauth/v2/authorize', token: 'https://slack.com/api/oauth.v2.access',
    // Optional extra user scopes (comma-separated) from .env, e.g.
    // SLACK_EXTRA_USER_SCOPES=channels:read,channels:history,chat:write — default stays unchanged.
    scopes: ['users:read', 'users:read.email', ...String(process.env.SLACK_EXTRA_USER_SCOPES || '').split(',').map(x => x.trim()).filter(Boolean)],
    profile: async (token, tokenSet) => {
      const userId = tokenSet?.authed_user?.id;
      if (!userId) throw new Error('Slack did not return an authenticated user ID.');
      const response = await apiJson(`https://slack.com/api/users.info?user=${encodeURIComponent(userId)}`, token);
      const user = response.user || {};
      return {
        id: user.id || userId,
        email: user.profile?.email || '',
        name: user.real_name || user.profile?.display_name || user.name || 'Slack User',
        avatar: user.profile?.image_192 || user.profile?.image_72,
        workspace: tokenSet?.team?.name
      };
    }
  },
  linkedin: {
    clientId: 'LINKEDIN_CLIENT_ID', clientSecret: 'LINKEDIN_CLIENT_SECRET',
    authorize: 'https://www.linkedin.com/oauth/v2/authorization', token: 'https://www.linkedin.com/oauth/v2/accessToken',
    scopes: ['openid', 'profile', 'email'],
    profile: async token => {
      const response = await apiJson('https://api.linkedin.com/v2/userinfo', token);
      return { id: response.sub, email: response.email, name: response.name, avatar: response.picture };
    }
  },
  clickup: {
    clientId: 'CLICKUP_CLIENT_ID', clientSecret: 'CLICKUP_CLIENT_SECRET',
    authorize: 'https://app.clickup.com/api', token: 'https://api.clickup.com/api/v2/oauth/token',
    scopes: [],
    profile: async token => {
      const response = await apiJson('https://api.clickup.com/api/v2/user', token);
      const user = response.user || response;
      return { id: String(user.id), email: user.email, name: user.username || user.email, avatar: user.profilePicture };
    }
  }
};

function getCredential(provider, key) {
  const envName = providers[provider][key];
  return process.env[envName];
}

function getAccountsPath() {
  return path.join(app.getPath('userData'), 'connected-accounts.dat');
}

function readAccounts() {
  const filePath = getAccountsPath();
  if (!fs.existsSync(filePath)) return {};
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows secure token storage is unavailable.');
  const encrypted = fs.readFileSync(filePath);
  return JSON.parse(safeStorage.decryptString(encrypted));
}

function writeAccounts(accounts) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows secure token storage is unavailable.');
  fs.mkdirSync(app.getPath('userData'), { recursive: true });
  const temporaryPath = `${getAccountsPath()}.tmp`;
  fs.writeFileSync(temporaryPath, safeStorage.encryptString(JSON.stringify(accounts)));
  fs.renameSync(temporaryPath, getAccountsPath());
}

function userAccounts(accounts = readAccounts()) {
  if (!currentUser) throw new Error('Please sign in to OmniDesk first.');
  return accounts[String(currentUser.id)] || {};
}

async function apiJson(url, token, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { Authorization: `Bearer ${token}`, ...(options.headers || {}) }
  });
  const body = await response.json();
  if (!response.ok || body.ok === false) {
    const errorMessage = body.error_description
      || (typeof body.error === 'string' ? body.error : body.error?.message)
      || body.message
      || `Provider request failed (${response.status}).`;
    throw new Error(errorMessage);
  }
  return body;
}

function base64Url(buffer) {
  return buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function makeAuthorizationUrl(provider, state, verifier, nonce, redirectUri) {
  const config = providers[provider];
  const url = new URL(config.authorize);
  url.searchParams.set('client_id', getCredential(provider, 'clientId'));
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('state', state);
  if (config.scopes.length && provider !== 'slack') url.searchParams.set('scope', config.scopes.join(' '));
  if (provider === 'gmail') {
    url.searchParams.set('access_type', 'offline');
    url.searchParams.set('prompt', 'consent');
    url.searchParams.set('include_granted_scopes', 'true');
    url.searchParams.set('code_challenge', base64Url(crypto.createHash('sha256').update(verifier).digest()));
    url.searchParams.set('code_challenge_method', 'S256');
    url.searchParams.set('nonce', nonce);
  }
  if (provider === 'slack') {
    // Slack OAuth v2 expects comma-separated user_scope for user tokens with PKCE.
    url.searchParams.set('user_scope', config.scopes.join(','));
    url.searchParams.set('code_challenge', base64Url(crypto.createHash('sha256').update(verifier).digest()));
    url.searchParams.set('code_challenge_method', 'S256');
  }
  return url;
}

async function verifyOidcToken(provider, encodedToken, expectedNonce) {
  if (!encodedToken) throw new Error(`${provider} did not return an identity token.`);
  const parts = encodedToken.split('.');
  if (parts.length !== 3) throw new Error(`${provider} returned an invalid identity token.`);
  const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
  const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  const jwksUrl = {
    gmail: 'https://www.googleapis.com/oauth2/v3/certs',
    slack: 'https://slack.com/openid/connect/keys',
    linkedin: 'https://www.linkedin.com/oauth/openid/jwks'
  }[provider];
  if (header.alg !== 'RS256' || !header.kid) throw new Error(`${provider} returned an unsupported identity token.`);
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!audiences.includes(getCredential(provider, 'clientId'))) throw new Error(`${provider} identity did not match this app.`);
  const expirationMs = Number(claims.exp) * 1000;
  if (!Number.isFinite(expirationMs) || expirationMs <= Date.now()) {
    throw new Error(`${provider} identity token is expired or has no valid expiry. Check your computer's date and time, then try again.`);
  }
  if (expectedNonce && claims.nonce !== expectedNonce) {
    throw new Error(`${provider} identity nonce did not match. Close OmniDesk and retry sign-in.`);
  }
  const issuers = provider === 'gmail' ? ['https://accounts.google.com', 'accounts.google.com'] : provider === 'slack' ? ['https://slack.com'] : ['https://www.linkedin.com/oauth'];
  if (!issuers.includes(claims.iss)) throw new Error(`${provider} returned an unexpected identity issuer.`);
  const response = await fetch(jwksUrl);
  if (!response.ok) throw new Error(`Could not retrieve ${provider} identity keys.`);
  const jwks = await response.json();
  const jwk = jwks.keys?.find(key => key.kid === header.kid && key.kty === 'RSA');
  if (!jwk) throw new Error(`Could not verify ${provider} identity signature.`);
  const key = crypto.createPublicKey({ key: jwk, format: 'jwk' });
  const signature = Buffer.from(parts[2], 'base64url');
  if (!crypto.verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), key, signature)) throw new Error(`${provider} identity signature is invalid.`);
}

async function exchangeCode(provider, code, verifier, redirectUri) {
  const config = providers[provider];
  const params = new URLSearchParams({
    client_id: getCredential(provider, 'clientId'),
    code,
    redirect_uri: redirectUri
  });
  // Send client_secret when configured (required for confidential Slack apps, optional for PKCE public clients).
  if (getCredential(provider, 'clientSecret')) params.set('client_secret', getCredential(provider, 'clientSecret'));
  if (provider === 'gmail') {
    params.set('grant_type', 'authorization_code');
    params.set('code_verifier', verifier);
  }
  if (provider === 'slack') {
    params.set('grant_type', 'authorization_code');
    params.set('code_verifier', verifier);
  }
  if (provider === 'linkedin') params.set('grant_type', 'authorization_code');
  const response = await fetch(config.token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params
  });
  const tokenSet = await response.json();
  if (!tokenSet.access_token && tokenSet.authed_user?.access_token) {
    tokenSet.access_token = tokenSet.authed_user.access_token;
  }
  if (!response.ok || tokenSet.error || !tokenSet.access_token) {
    throw new Error(tokenSet.error_description || tokenSet.error || `Could not exchange authorization code (${response.status}).`);
  }
  return tokenSet;
}

async function authorizeGoogle(state, verifier, nonce) {
  const callbackPath = '/oauth2callback';
  const server = http.createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  const redirectUri = `http://127.0.0.1:${address.port}${callbackPath}`;
  const authUrl = makeAuthorizationUrl('gmail', state, verifier, nonce, redirectUri);
  try {
    await shell.openExternal(authUrl.toString());
    const code = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Google sign-in timed out. Please try again.')), 180000);
      server.on('request', (request, response) => {
        const callbackUrl = new URL(request.url, redirectUri);
        if (request.method !== 'GET' || callbackUrl.pathname !== callbackPath) {
          response.writeHead(404).end();
          return;
        }
        if (callbackUrl.searchParams.get('state') !== state) {
          response.writeHead(400, { 'Content-Type': 'text/plain' }).end('Sign-in could not be verified. Return to OmniDesk and try again.');
          clearTimeout(timeout);
          reject(new Error('Sign-in could not be verified. Please try again.'));
          return;
        }
        if (callbackUrl.searchParams.get('error')) {
          const reason = callbackUrl.searchParams.get('error_description') || callbackUrl.searchParams.get('error');
          response.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html><title>OmniDesk</title><p>Sign-in was cancelled. You can close this page.</p>');
          clearTimeout(timeout);
          reject(new Error(reason));
          return;
        }
        const authorizationCode = callbackUrl.searchParams.get('code');
        if (!authorizationCode) {
          response.writeHead(400).end('Authorization code was not provided.');
          clearTimeout(timeout);
          reject(new Error('Google did not return an authorization code.'));
          return;
        }
        response.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html><title>OmniDesk</title><p>Gmail is connected. You can close this page and return to OmniDesk.</p>');
        clearTimeout(timeout);
        resolve(authorizationCode);
      });
    });
    return { code, redirectUri };
  } finally {
    server.close();
  }
}

async function authorizeSlack(state, verifier, nonce) {
  const redirectUri = new URL(SLACK_REDIRECT_URI);
  if (redirectUri.protocol !== 'http:' || !['localhost', '127.0.0.1'].includes(redirectUri.hostname)) {
    throw new Error('Slack desktop sign-in requires an HTTP localhost callback URL.');
  }
  const server = http.createServer();
  await new Promise((resolve, reject) => {
    server.once('error', error => {
      if (error.code === 'EADDRINUSE') reject(new Error(`Slack callback port ${redirectUri.port} is already in use. Close the other OmniDesk instance and try again.`));
      else reject(error);
    });
    if (redirectUri.hostname === 'localhost') {
      server.listen(Number(redirectUri.port), resolve);
    } else {
      server.listen(Number(redirectUri.port), redirectUri.hostname, resolve);
    }
  });
  const authUrl = makeAuthorizationUrl('slack', state, verifier, nonce, SLACK_REDIRECT_URI);
  console.log(`[Slack OAuth] PKCE S256 challenge included: ${authUrl.searchParams.has('code_challenge') && authUrl.searchParams.get('code_challenge_method') === 'S256'}; redirect: ${SLACK_REDIRECT_URI}`);
  try {
    const code = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Slack sign-in timed out. Please try again.')), 180000);
      const finish = (error, value) => {
        clearTimeout(timeout);
        error ? reject(error) : resolve(value);
      };
      server.on('request', async (request, response) => {
        const callbackUrl = new URL(request.url, SLACK_REDIRECT_URI);
        if (callbackUrl.pathname !== redirectUri.pathname) {
          response.writeHead(404).end('Not found.');
          return;
        }
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        // Slack OIDC may return parameters using form_post. Preserve query
        // parameters too, then let the posted form fields take precedence.
        const params = new URLSearchParams(callbackUrl.searchParams);
        const bodyParams = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
        for (const [key, value] of bodyParams) params.set(key, value);
        // The local callback listener can receive unrelated browser requests
        // (for example a bare GET to the callback path). They are not OAuth
        // responses and must not terminate an in-progress sign-in.
        const hasOAuthResponse = params.has('state') || params.has('code') || params.has('error');
        if (!hasOAuthResponse) {
          console.warn(`[Slack OAuth] Ignored callback request without OAuth parameters: method=${request.method}; content-type=${request.headers['content-type'] || 'none'}`);
          response.writeHead(204).end();
          return;
        }
        if (params.get('state') !== state) {
          console.warn(`[Slack OAuth] Callback state mismatch: method=${request.method}; content-type=${request.headers['content-type'] || 'none'}; state-in-query=${callbackUrl.searchParams.has('state')}; state-in-body=${bodyParams.has('state')}; state-matches=${params.has('state') && params.get('state') === state}`);
          response.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Sign-in could not be verified. Return to OmniDesk and try again.');
          finish(new Error('Sign-in could not be verified. Please try again.'));
          return;
        }
        console.log(`[Slack OAuth] Callback state verified: method=${request.method}; state-in-query=${callbackUrl.searchParams.has('state')}; state-in-body=${bodyParams.has('state')}`);
        if (params.get('error')) {
          const reason = params.get('error_description') || params.get('error');
          response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end('<!doctype html><title>OmniDesk</title><p>Slack sign-in was cancelled. You can close this page.</p>');
          finish(new Error(reason));
          return;
        }
        const authorizationCode = params.get('code');
        if (!authorizationCode) {
          response.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Slack did not provide an authorization code.');
          finish(new Error('Slack did not provide an authorization code.'));
          return;
        }
        response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end('<!doctype html><title>OmniDesk</title><p>Slack is connected. You can close this page and return to OmniDesk.</p>');
        finish(null, authorizationCode);
      });
      shell.openExternal(authUrl.toString()).catch(finish);
    });
    return { code, redirectUri: SLACK_REDIRECT_URI };
  } finally {
    server.close();
  }
}

async function connectAccount(provider) {
  if (!currentUser) throw new Error('Please sign in to OmniDesk first.');
  if (!providers[provider]) throw new Error('Unknown account provider.');
  if (!getCredential(provider, 'clientId') || (!['gmail', 'slack'].includes(provider) && !getCredential(provider, 'clientSecret'))) {
    const providerName = provider === 'gmail' ? 'Google' : provider[0].toUpperCase() + provider.slice(1);
    const missing = !getCredential(provider, 'clientId') ? 'client ID' : 'client secret';
    throw new Error(`${providerName} sign-in is not configured for this OmniDesk app yet (missing its app ${missing}). The app owner sets this up once; your own account password is never entered in OmniDesk.`);
  }
  const state = base64Url(crypto.randomBytes(32));
  const verifier = base64Url(crypto.randomBytes(48));
  const nonce = base64Url(crypto.randomBytes(24));
  if (provider === 'gmail') {
    const callback = await authorizeGoogle(state, verifier, nonce);
    const tokenSet = await exchangeCode(provider, callback.code, verifier, callback.redirectUri);
    tokenSet.expires_at = Date.now() + (tokenSet.expires_in || 3600) * 1000;
    await verifyOidcToken(provider, tokenSet.id_token, nonce);
    const account = await providers[provider].profile(tokenSet.access_token);
    const accounts = readAccounts();
    const localUserId = String(currentUser.id);
    accounts[localUserId] = accounts[localUserId] || {};
    accounts[localUserId][provider] = { tokenSet, account, connectedAt: new Date().toISOString(), syncedAt: new Date().toISOString() };
    writeAccounts(accounts);
    return { provider, account, connectedAt: accounts[localUserId][provider].connectedAt };
  }

  const authUrl = makeAuthorizationUrl(provider, state, verifier, nonce, OAUTH_REDIRECT_URI);

  const authWindow = new BrowserWindow({
    width: 540, height: 760, parent: mainWindow, modal: true, show: false,
    icon: path.join(__dirname, 'omnidesk.ico'),
    autoHideMenuBar: true,
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true }
  });
  activeOAuthWindows.add(authWindow);
  authWindow.once('ready-to-show', () => authWindow.show());

  try {
    const callback = await new Promise((resolve, reject) => {
      let settled = false;
      let callbackFilter;
      const timeout = setTimeout(() => finish(new Error('Account sign-in timed out. Please try again.')), 180000);
      const finish = (error, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        if (callbackFilter) authWindow.webContents.session.webRequest.onBeforeRequest(callbackFilter, (_details, done) => done({}));
        error ? reject(error) : resolve(value);
      };
      const inspectUrl = (rawUrl, formBody = '') => {
        let parsed;
        try { parsed = new URL(rawUrl); } catch { return; }
        if (`${parsed.origin}${parsed.pathname}` !== `${new URL(OAUTH_REDIRECT_URI).origin}${new URL(OAUTH_REDIRECT_URI).pathname}`) return;
        const params = new URLSearchParams(parsed.search);
        new URLSearchParams(formBody).forEach((value, key) => params.set(key, value));
        const returnedState = params.get('state');
        if (returnedState !== state) return finish(new Error('Sign-in could not be verified. Please try again.'));
        if (params.get('error')) return finish(new Error(params.get('error_description') || params.get('error')));
        const code = params.get('code');
        if (code) finish(null, code);
      };
      authWindow.webContents.on('will-redirect', (event, targetUrl) => {
        if (targetUrl.startsWith(`${new URL(OAUTH_REDIRECT_URI).origin}${new URL(OAUTH_REDIRECT_URI).pathname}`) && new URL(targetUrl).searchParams.has('state')) {
          event.preventDefault();
          inspectUrl(targetUrl);
        }
      });
      authWindow.webContents.on('will-navigate', (event, targetUrl) => {
        if (targetUrl.startsWith(`${new URL(OAUTH_REDIRECT_URI).origin}${new URL(OAUTH_REDIRECT_URI).pathname}`) && new URL(targetUrl).searchParams.has('state')) {
          event.preventDefault();
          inspectUrl(targetUrl);
        }
      });
      callbackFilter = { urls: [`${new URL(OAUTH_REDIRECT_URI).origin}${new URL(OAUTH_REDIRECT_URI).pathname}*`] };
      const interceptCallback = (details, callbackRequest) => {
        const targetUrl = new URL(details.url);
        if (`${targetUrl.origin}${targetUrl.pathname}` === `${new URL(OAUTH_REDIRECT_URI).origin}${new URL(OAUTH_REDIRECT_URI).pathname}`) {
          const rawBody = (details.uploadData || []).map(part => part.bytes ? Buffer.from(part.bytes).toString('utf8') : '').join('&');
          inspectUrl(details.url, rawBody);
          callbackRequest({ cancel: true });
          return;
        }
        callbackRequest({});
      };
      authWindow.webContents.session.webRequest.onBeforeRequest(callbackFilter, interceptCallback);
      authWindow.on('closed', () => finish(new Error('Sign-in window was closed.')));
      // Electron may reject loadURL with ERR_ABORTED when a redirect/navigation
      // is intercepted during the OAuth flow. The callback listeners above are
      // responsible for completing sign-in, so don't fail the flow for that
      // expected cancellation; the timeout still handles a genuinely stalled login.
      authWindow.loadURL(authUrl.toString()).catch(error => {
        if (error?.code !== 'ERR_ABORTED') finish(error);
      });
    });

    const tokenSet = await exchangeCode(provider, callback, verifier, OAUTH_REDIRECT_URI);
    // ClickUp and Slack OAuth v2 return access tokens rather than OIDC ID tokens.
    // Verify LinkedIn's ID token, then retrieve the user profile from each API.
    if (provider === 'linkedin') await verifyOidcToken(provider, tokenSet.id_token, null);
    const account = await providers[provider].profile(tokenSet.access_token, tokenSet);
    const accounts = readAccounts();
    const localUserId = String(currentUser.id);
    accounts[localUserId] = accounts[localUserId] || {};
    accounts[localUserId][provider] = {
      tokenSet,
      account,
      connectedAt: new Date().toISOString(),
      syncedAt: new Date().toISOString()
    };
    writeAccounts(accounts);
    return { provider, account, connectedAt: accounts[localUserId][provider].connectedAt };
  } finally {
    activeOAuthWindows.delete(authWindow);
    if (!authWindow.isDestroyed()) authWindow.close();
  }
}

async function refreshProviderToken(provider, saved) {
  if (!saved?.tokenSet?.refresh_token || provider !== 'gmail') return saved.tokenSet.access_token;
  const expiresAt = saved.tokenSet.expires_at || 0;
  if (Date.now() < expiresAt - 60000) return saved.tokenSet.access_token;
  const params = new URLSearchParams({
    client_id: getCredential(provider, 'clientId'),
    refresh_token: saved.tokenSet.refresh_token,
    grant_type: 'refresh_token'
  });
  if (getCredential(provider, 'clientSecret')) params.set('client_secret', getCredential(provider, 'clientSecret'));
  const response = await fetch(providers[provider].token, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: params
  });
  const refreshed = await response.json();
  if (!response.ok || refreshed.error) throw new Error(refreshed.error_description || refreshed.error || 'Google sign-in expired. Reconnect Gmail.');
  saved.tokenSet = { ...saved.tokenSet, ...refreshed, refresh_token: refreshed.refresh_token || saved.tokenSet.refresh_token, expires_at: Date.now() + (refreshed.expires_in || 3600) * 1000 };
  return saved.tokenSet.access_token;
}

function publicAccounts(accounts) {
  const result = {};
  for (const [provider, saved] of Object.entries(accounts)) {
    result[provider] = { connected: true, account: saved.account, connectedAt: saved.connectedAt, syncedAt: saved.syncedAt };
  }
  return result;
}

async function refreshAccountIdentities() {
  const savedAccounts = readAccounts();
  const connected = userAccounts(savedAccounts);
  for (const [provider, saved] of Object.entries(connected)) {
    try {
      const accessToken = await refreshProviderToken(provider, saved);
      saved.account = await providers[provider].profile(accessToken, saved.tokenSet);
      saved.profileError = null;
    } catch (error) {
      saved.profileError = error.message;
    }
  }
  writeAccounts(savedAccounts);
  return { username: currentUser?.username, role: currentUser?.role || 'Employee', accounts: publicAccounts(connected) };
}

ipcMain.handle('connect-account', async (_event, provider) => {
  const res = await connectAccount(provider);
  await recordActivity('oauth', `Connected ${provider}`, res.account?.email || res.account?.name || '');
  return res;
});
ipcMain.handle('get-connected-accounts', async () => refreshAccountIdentities());
ipcMain.handle('disconnect-account', async (_event, provider) => {
  const accounts = readAccounts();
  const localUserId = String(currentUser.id);
  if (accounts[localUserId]) delete accounts[localUserId][provider];
  writeAccounts(accounts);
  await recordActivity('oauth', `Disconnected ${provider}`, 'Removed local token');
  return publicAccounts(userAccounts(accounts));
});

function extractCandidateFromEmail(email) {
  const haystack = `${email.from} ${email.subject} ${email.snippet}`.toLowerCase();
  const keywords = ['linkedin', 'application', 'applied', 'candidate', 'resume', 'cv', 'interview', 'hiring', 'developer', 'engineer', 'designer'];
  if (!keywords.some(k => haystack.includes(k))) return null;
  const emailMatch = email.from.match(/<([^>]+)>/) || email.from.match(/([^\s<>]+@[^\s<>]+)/);
  const parsedEmail = emailMatch ? emailMatch[1].trim() : '';
  const rawName = email.from.replace(/<[^>]+>/, '').replace(/"/g, '').trim();
  const name = rawName && !rawName.includes('@') ? rawName : (parsedEmail.split('@')[0] || 'Candidate');
  return {
    id: `gm-${email.id}`,
    name,
    email: parsedEmail,
    role: email.subject.replace(/^(re:|fwd:)\s*/i, '').slice(0, 60) || 'Applicant',
    source: 'gmail-detected',
    date: email.date,
    snippet: email.snippet
  };
}

ipcMain.handle('sync-gmail', async () => {
  const accounts = readAccounts();
  const saved = userAccounts(accounts).gmail;
  if (!saved) throw new Error('Connect Gmail from Profile first.');
  const token = await refreshProviderToken('gmail', saved);
  const list = await apiJson('https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=10&labelIds=INBOX', token);
  const emails = await Promise.all((list.messages || []).map(async message => {
    const item = await apiJson(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(message.id)}?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=Date`, token);
    const headers = Object.fromEntries((item.payload?.headers || []).map(header => [header.name.toLowerCase(), header.value]));
    return { id: item.id, snippet: item.snippet || '', subject: headers.subject || '(No subject)', from: headers.from || 'Unknown sender', date: headers.date || '', unread: (item.labelIds || []).includes('UNREAD') };
  }));
  const detectedCandidates = emails.map(extractCandidateFromEmail).filter(Boolean);
  saved.syncedAt = new Date().toISOString();
  writeAccounts(accounts);
  return { emails, detectedCandidates, unreadCount: emails.filter(email => email.unread).length, syncedAt: saved.syncedAt };
});

ipcMain.handle('get-activity-logs', async () => {
  try {
    const req = new sql.Request();
    const res = await req.query('SELECT TOP 30 LogID, Username, Category, ActionTitle, Details, CreatedAt FROM ActivityLogs ORDER BY CreatedAt DESC, LogID DESC');
    return res.recordset || [];
  } catch {
    return [];
  }
});

ipcMain.handle('log-activity', async (_event, { category, title, details }) => {
  await recordActivity(category, title, details);
  return { logged: true };
});

ipcMain.handle('get-team-users', async () => {
  try {
    const req = new sql.Request();
    const res = await req.query('SELECT UserID, Username, Role, CreatedAt FROM Users ORDER BY UserID ASC');
    return res.recordset || [];
  } catch {
    return [];
  }
});

function getWorkspaceStatePath() {
  if (!currentUser) throw new Error('Please sign in to OmniDesk first.');
  return path.join(app.getPath('userData'), `workspace-state-${currentUser.id}.json`);
}

ipcMain.handle('get-workspace-state', async () => {
  try {
    const filePath = getWorkspaceStatePath();
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
});

ipcMain.handle('save-workspace-state', async (_event, state) => {
  const filePath = getWorkspaceStatePath();
  fs.mkdirSync(app.getPath('userData'), { recursive: true });
  const tempPath = `${filePath}.tmp`;
  fs.writeFileSync(tempPath, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(tempPath, filePath);
  return { saved: true };
});

ipcMain.handle('sync-clickup', async () => {
  const accounts = readAccounts();
  const saved = userAccounts(accounts).clickup;
  if (!saved) throw new Error('Connect ClickUp from Profile first.');
  const token = saved.tokenSet.access_token;
  const teamsData = await apiJson('https://api.clickup.com/api/v2/team', token);
  const teams = teamsData.teams || [];
  const tasks = [];
  const projects = [];
  const members = [];

  for (const team of teams.slice(0, 2)) {
    for (const m of (team.members || [])) {
      if (m.user) {
        members.push({
          id: m.user.id,
          username: m.user.username || m.user.email,
          email: m.user.email || '',
          teamId: team.id
        });
      }
    }
    try {
      const spacesData = await apiJson(`https://api.clickup.com/api/v2/team/${encodeURIComponent(team.id)}/space?archived=false`, token);
      for (const space of (spacesData.spaces || []).slice(0, 5)) {
        try {
          const listsData = await apiJson(`https://api.clickup.com/api/v2/space/${encodeURIComponent(space.id)}/list?archived=false`, token);
          for (const lst of (listsData.lists || [])) {
            projects.push({ id: `cu-list-${lst.id}`, rawId: lst.id, teamId: team.id, name: lst.name, space: space.name, workspace: team.name });
          }
        } catch {}
      }
    } catch {}

    try {
      const taskData = await apiJson(`https://api.clickup.com/api/v2/team/${encodeURIComponent(team.id)}/task?subtasks=true&include_closed=true`, token);
      for (const task of (taskData.tasks || []).slice(0, 20)) {
        const rawStatus = (task.status?.status || 'to do').toLowerCase();
        const status = rawStatus.includes('complete') || rawStatus.includes('done') || rawStatus.includes('closed')
          ? 'completed'
          : rawStatus.includes('progress') || rawStatus.includes('review') || rawStatus.includes('active')
            ? 'in-progress'
            : 'todo';
        tasks.push({
          id: `cu-${task.id}`,
          rawId: task.id,
          teamId: team.id,
          title: task.name,
          project: task.list?.name || team.name || 'ClickUp Workspace',
          status,
          priority: (task.priority?.priority || 'normal').toLowerCase(),
          description: task.text_content || task.description || `Synced from ClickUp (${team.name})`,
          assignees: (task.assignees || []).map(a => a.username || a.email).filter(Boolean),
          slackChannel: `#proj-${(task.list?.name || team.name || 'general').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`,
          source: 'clickup-live'
        });
      }
    } catch {
      // Continue if a workspace has restricted task permissions.
    }
  }
  return { teams: teams.map(t => ({ id: t.id, name: t.name })), projects, members, tasks, syncedAt: new Date().toISOString() };
});

ipcMain.handle('execute-hiring-pipeline', async (_event, payload) => {
  const { candidateName, candidateEmail, candidateRole, clickupTargetId, addToSlack, slackChannelId } = payload;
  const accounts = readAccounts();
  const cuSaved = userAccounts(accounts).clickup;
  const slSaved = userAccounts(accounts).slack;
  const report = { clickup: 'skipped', slack: 'skipped' };

  // 1. ClickUp real-time API action
  if (cuSaved && clickupTargetId) {
    const cuToken = cuSaved.tokenSet.access_token;
    try {
      const teamsData = await apiJson('https://api.clickup.com/api/v2/team', cuToken);
      const firstTeam = (teamsData.teams || [])[0];
      let matchedUserId = null;

      if (firstTeam && candidateEmail) {
        const existing = (firstTeam.members || []).find(m => m.user?.email?.toLowerCase() === candidateEmail.toLowerCase());
        if (existing) {
          matchedUserId = existing.user.id;
        } else {
          try {
            const invited = await apiJson(`https://api.clickup.com/api/v2/team/${encodeURIComponent(firstTeam.id)}/user`, cuToken, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ email: candidateEmail, admin: false })
            });
            matchedUserId = invited?.user?.id || null;
            report.clickup = 'Invited to ClickUp workspace';
          } catch (invErr) {
            report.clickup = `ClickUp invite note: ${invErr.message}`;
          }
        }
      }

      if (String(clickupTargetId).startsWith('cu-list-')) {
        const listId = String(clickupTargetId).slice('cu-list-'.length);
        const created = await apiJson(`https://api.clickup.com/api/v2/list/${encodeURIComponent(listId)}/task`, cuToken, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: `Onboard ${candidateName} (${candidateRole})`,
            description: `Hired via OmniDesk Pipeline. Candidate Email: ${candidateEmail || 'N/A'}`,
            assignees: matchedUserId ? [matchedUserId] : []
          })
        });
        report.clickup = matchedUserId ? `Created ClickUp task & assigned ${candidateName}` : `Created ClickUp task (${created.id}) in project`;
      } else if (String(clickupTargetId).startsWith('cu-')) {
        const taskId = String(clickupTargetId).slice(3);
        if (matchedUserId) {
          await apiJson(`https://api.clickup.com/api/v2/task/${encodeURIComponent(taskId)}`, cuToken, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ assignees: { add: [matchedUserId] } })
          });
        }
        await apiJson(`https://api.clickup.com/api/v2/task/${encodeURIComponent(taskId)}/comment`, cuToken, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ comment_text: `OmniDesk Pipeline: Hired ${candidateName} (${candidateRole})${candidateEmail ? ` <${candidateEmail}>` : ''}.` })
        });
        report.clickup = matchedUserId ? `Assigned ${candidateName} & logged on ClickUp` : 'Logged hiring update on ClickUp task';
      }
    } catch (err) {
      report.clickup = `ClickUp API error: ${err.message}`;
    }
  }

  // 2. Slack real-time API action
  if (addToSlack && slSaved && slackChannelId && String(slackChannelId).startsWith('sl-')) {
    const slToken = slSaved.tokenSet.access_token;
    const rawChannelId = String(slackChannelId).slice(3);
    try {
      let slackUserId = null;
      try {
        const usersRes = await apiJson('https://slack.com/api/users.list?limit=100', slToken);
        const match = (usersRes.members || []).find(m =>
          (candidateEmail && m.profile?.email?.toLowerCase() === candidateEmail.toLowerCase()) ||
          (m.real_name?.toLowerCase() === candidateName.toLowerCase())
        );
        slackUserId = match?.id || null;
      } catch {}

      if (slackUserId) {
        await apiJson('https://slack.com/api/conversations.invite', slToken, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ channel: rawChannelId, users: slackUserId })
        });
        report.slack = `Added ${candidateName} to real Slack channel`;
      } else {
        report.slack = 'User email not in Slack workspace yet (Slack requires workspace membership before channel invite)';
      }

      try {
        await apiJson('https://slack.com/api/chat.postMessage', slToken, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            channel: rawChannelId,
            text: `OmniDesk Pipeline: *${candidateName}* (${candidateRole}) was hired and linked to this project.`
          })
        });
      } catch {}
    } catch (err) {
      report.slack = `Slack API: ${err.message}`;
    }
  }

  return report;
});

ipcMain.handle('update-clickup-task', async (_event, { taskId, comment }) => {
  const accounts = readAccounts();
  const saved = userAccounts(accounts).clickup;
  if (!saved || !String(taskId).startsWith('cu-')) return { updated: false };
  const rawTaskId = String(taskId).slice(3);
  const token = saved.tokenSet.access_token;
  if (comment) {
    await apiJson(`https://api.clickup.com/api/v2/task/${encodeURIComponent(rawTaskId)}/comment`, token, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ comment_text: comment })
    });
  }
  return { updated: true };
});

ipcMain.handle('sync-slack', async () => {
  const accounts = readAccounts();
  const saved = userAccounts(accounts).slack;
  if (!saved) throw new Error('Connect Slack from Profile first.');
  const token = saved.tokenSet.access_token;
  const auth = await apiJson('https://slack.com/api/auth.test', token);
  const workspaceName = auth.team || saved.account?.workspace || 'Slack Workspace';

  let members = [];
  try {
    const usersRes = await apiJson('https://slack.com/api/users.list?limit=50', token);
    members = (usersRes.members || [])
      .filter(m => !m.deleted && !m.is_bot && m.id !== 'USLACKBOT')
      .map(m => ({ id: m.id, name: m.real_name || m.profile?.display_name || m.name, email: m.profile?.email || '' }));
  } catch {
    if (saved.account?.name) members = [{ id: saved.account.id, name: saved.account.name, email: saved.account.email || '' }];
  }

  let channels = [];
  let missingChannelsScope = false;
  try {
    const convRes = await apiJson('https://slack.com/api/conversations.list?types=public_channel,private_channel&exclude_archived=true&limit=30', token);
    channels = (convRes.channels || []).map(ch => ({
      id: `sl-${ch.id}`,
      name: `#${ch.name}`,
      workspace: workspaceName,
      linkedProject: ch.topic?.value || ch.purpose?.value || 'Slack Channel',
      members: members.slice(0, ch.num_members || members.length).map(m => m.name),
      messages: [],
      source: 'slack-live'
    }));
  } catch (err) {
    if (String(err.message || '').includes('missing_scope')) {
      missingChannelsScope = true;
    }
  }

  return {
    workspace: { id: auth.team_id, name: workspaceName, url: auth.url },
    members,
    channels,
    missingChannelsScope,
    syncedAt: new Date().toISOString()
  };
});

// =====================================================================
// Workspace feature handlers (added alongside the original sync handlers,
// which are untouched). Each one reuses the stored OAuth tokens read-only.
// =====================================================================

function requireSaved(provider) {
  const accounts = readAccounts();
  const saved = userAccounts(accounts)[provider];
  if (!saved) throw new Error(`Connect ${provider[0].toUpperCase()}${provider.slice(1)} from Profile first.`);
  return { accounts, saved };
}

function isMissingScope(error) {
  return /missing_scope|not_allowed_token_type|insufficient/i.test(String(error?.message || ''));
}

async function gmailFetchList(query, maxResults) {
  const { accounts, saved } = requireSaved('gmail');
  const token = await refreshProviderToken('gmail', saved);
  writeAccounts(accounts); // persist a refreshed access token, if any
  const params = new URLSearchParams({ maxResults: String(Math.min(Math.max(Number(maxResults) || 25, 1), 60)) });
  if (query) params.set('q', query);
  const list = await apiJson(`https://gmail.googleapis.com/gmail/v1/users/me/messages?${params}`, token);
  return Promise.all((list.messages || []).map(async message => {
    const item = await apiJson(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(message.id)}?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=Date`, token);
    const headers = Object.fromEntries((item.payload?.headers || []).map(header => [header.name.toLowerCase(), header.value]));
    return {
      id: item.id,
      threadId: item.threadId,
      snippet: item.snippet || '',
      subject: headers.subject || '(No subject)',
      from: headers.from || 'Unknown sender',
      date: headers.date || '',
      unread: (item.labelIds || []).includes('UNREAD'),
      labels: item.labelIds || []
    };
  }));
}

// Gmail tab: list messages for a search query (read-only scope).
ipcMain.handle('gmail-list', async (_event, { query = 'in:inbox', maxResults = 25 } = {}) => {
  const emails = await gmailFetchList(String(query).slice(0, 300), maxResults);
  return { emails, syncedAt: new Date().toISOString() };
});

// LinkedIn page: applicants / messages / alerts parsed from LinkedIn notification emails.
ipcMain.handle('gmail-linkedin-feed', async (_event, { days = 60 } = {}) => {
  const safeDays = Math.min(Math.max(Number(days) || 60, 1), 365);
  const emails = await gmailFetchList(`from:linkedin.com newer_than:${safeDays}d`, 60);
  return { ...buildLinkedInFeed(emails), scanned: emails.length, syncedAt: new Date().toISOString() };
});

// Slack: recent messages in a live channel (needs channels:history / groups:history).
let slackUserNameCache = { token: null, names: new Map() };
async function slackUserName(token, userId) {
  if (!userId) return 'Unknown';
  if (slackUserNameCache.token !== token) slackUserNameCache = { token, names: new Map() };
  if (slackUserNameCache.names.has(userId)) return slackUserNameCache.names.get(userId);
  let name = userId;
  try {
    const info = await apiJson(`https://slack.com/api/users.info?user=${encodeURIComponent(userId)}`, token);
    name = info.user?.real_name || info.user?.profile?.display_name || info.user?.name || userId;
  } catch {}
  slackUserNameCache.names.set(userId, name);
  return name;
}

ipcMain.handle('slack-channel-history', async (_event, { channelId, limit = 25 } = {}) => {
  if (!String(channelId || '').startsWith('sl-')) return { messages: [], live: false };
  const { saved } = requireSaved('slack');
  const token = saved.tokenSet.access_token;
  try {
    const res = await apiJson(`https://slack.com/api/conversations.history?channel=${encodeURIComponent(String(channelId).slice(3))}&limit=${Math.min(Number(limit) || 25, 100)}`, token);
    const messages = [];
    for (const m of (res.messages || []).filter(x => !x.subtype || x.subtype === 'bot_message' || x.subtype === 'thread_broadcast')) {
      messages.push({
        ts: m.ts,
        author: m.user ? await slackUserName(token, m.user) : (m.username || m.bot_profile?.name || 'Bot'),
        text: m.text || '',
        time: new Date(Number(m.ts) * 1000).toISOString()
      });
    }
    return { messages: messages.reverse(), live: true };
  } catch (error) {
    if (isMissingScope(error)) return { messages: [], live: true, missingScope: 'channels:history' };
    throw error;
  }
});

// Slack: post a message to a live channel as the connected user (needs chat:write).
ipcMain.handle('slack-post-message', async (_event, { channelId, text } = {}) => {
  const message = String(text || '').trim().slice(0, 3000);
  if (!message) throw new Error('Message is empty.');
  if (!String(channelId || '').startsWith('sl-')) return { posted: false, live: false };
  const { saved } = requireSaved('slack');
  try {
    await apiJson('https://slack.com/api/chat.postMessage', saved.tokenSet.access_token, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ channel: String(channelId).slice(3), text: message })
    });
    await recordActivity('slack', 'Posted Slack message', message.slice(0, 120));
    return { posted: true, live: true };
  } catch (error) {
    if (isMissingScope(error)) return { posted: false, live: true, missingScope: 'chat:write' };
    throw error;
  }
});

// ClickUp: move a live task to To Do / In Progress / Completed using that list's own status names.
function pickClickUpStatus(statuses, target) {
  const list = (statuses || []).slice().sort((a, b) => (a.orderindex ?? 0) - (b.orderindex ?? 0));
  const byName = re => list.find(s => re.test(String(s.status || '')));
  if (target === 'completed') return list.find(s => s.type === 'closed') || list.find(s => s.type === 'done') || byName(/complete|done|closed/i);
  if (target === 'in-progress') return byName(/progress|doing|active|review/i) || list.find(s => s.type === 'custom');
  return list.find(s => s.type === 'open') || byName(/to ?do|open|backlog/i) || list[0];
}

ipcMain.handle('clickup-set-task-status', async (_event, { taskId, status } = {}) => {
  if (!String(taskId || '').startsWith('cu-') || !['todo', 'in-progress', 'completed'].includes(status)) return { updated: false };
  const { saved } = requireSaved('clickup');
  const token = saved.tokenSet.access_token;
  const rawId = String(taskId).slice(3);
  const task = await apiJson(`https://api.clickup.com/api/v2/task/${encodeURIComponent(rawId)}`, token);
  const listInfo = await apiJson(`https://api.clickup.com/api/v2/list/${encodeURIComponent(task.list?.id)}`, token);
  const chosen = pickClickUpStatus(listInfo.statuses, status);
  if (!chosen) throw new Error('This ClickUp list has no matching status.');
  await apiJson(`https://api.clickup.com/api/v2/task/${encodeURIComponent(rawId)}`, token, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: chosen.status })
  });
  await recordActivity('clickup', 'Moved ClickUp task', `${task.name} → ${chosen.status}`);
  return { updated: true, status: chosen.status };
});

// ClickUp: read a live task's comments.
ipcMain.handle('clickup-task-comments', async (_event, { taskId } = {}) => {
  if (!String(taskId || '').startsWith('cu-')) return { comments: [], live: false };
  const { saved } = requireSaved('clickup');
  const res = await apiJson(`https://api.clickup.com/api/v2/task/${encodeURIComponent(String(taskId).slice(3))}/comment`, saved.tokenSet.access_token);
  return {
    live: true,
    comments: (res.comments || []).map(c => ({
      id: c.id,
      author: c.user?.username || c.user?.email || 'ClickUp user',
      text: c.comment_text || '',
      time: c.date ? new Date(Number(c.date)).toISOString() : ''
    }))
  };
});

// Open a provider page in the user's browser (allow-listed hosts only).
const EXTERNAL_HOSTS = ['linkedin.com', 'mail.google.com', 'clickup.com', 'slack.com'];
ipcMain.handle('open-external', async (_event, url) => {
  let parsed;
  try { parsed = new URL(String(url)); } catch { return { opened: false }; }
  const allowed = parsed.protocol === 'https:' && EXTERNAL_HOSTS.some(h => parsed.hostname === h || parsed.hostname.endsWith(`.${h}`));
  if (!allowed) return { opened: false };
  await shell.openExternal(parsed.toString());
  return { opened: true };
});

app.on('before-quit', () => {
  for (const authWindow of activeOAuthWindows) if (!authWindow.isDestroyed()) authWindow.close();
});
