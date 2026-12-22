// OAuth sign-in for Gmail, Slack, LinkedIn and ClickUp. Passwords are never seen by OmniDesk:
// the user signs in on the provider's own page and only a token comes back.
const { BrowserWindow, shell } = require('electron');
const crypto = require('crypto');
const http = require('http');
const path = require('path');
const appState = require('./state');
const { apiJson } = require('./api');

const OAUTH_REDIRECT_URI = process.env.OAUTH_REDIRECT_URI || 'https://localhost/omnidesk/oauth/callback';
const SLACK_REDIRECT_URI = process.env.SLACK_REDIRECT_URI || 'http://localhost:43821/omnidesk/oauth/callback';
const providers = {
  gmail: {
    clientId: 'GOOGLE_CLIENT_ID', clientSecret: 'GOOGLE_CLIENT_SECRET',
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token',
    scopes: ['openid', 'email', 'profile', 'https://www.googleapis.com/auth/gmail.readonly', 'https://www.googleapis.com/auth/gmail.compose', 'https://www.googleapis.com/auth/gmail.modify', 'https://www.googleapis.com/auth/calendar.events'],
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

async function authorizeSlackInBrowser(state, verifier, nonce) {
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
          response.writeHead(204).end();
          return;
        }
        if (params.get('state') !== state) {
          response.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Sign-in could not be verified. Return to OmniDesk and try again.');
          finish(new Error('Sign-in could not be verified. Please try again.'));
          return;
        }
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

/** Signs in inside an OmniDesk window and catches the redirect to `redirectUri` before it loads. */
async function authorizeInWindow(provider, state, verifier, nonce, redirectUri) {
  const callback = new URL(redirectUri);
  const callbackBase = `${callback.origin}${callback.pathname}`;
  const authUrl = makeAuthorizationUrl(provider, state, verifier, nonce, redirectUri);
  const authWindow = new BrowserWindow({
    width: 540, height: 760, parent: appState.mainWindow, modal: true, show: false,
    icon: path.join(__dirname, '..', 'omnidesk.ico'),
    autoHideMenuBar: true,
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true }
  });
  appState.activeOAuthWindows.add(authWindow);
  authWindow.once('ready-to-show', () => authWindow.show());
  const { webRequest } = authWindow.webContents.session;
  const callbackFilter = { urls: [`${callbackBase}*`] };

  try {
    const code = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => finish(new Error('Account sign-in timed out. Please try again.')), 180000);
      const finish = (error, value) => {
        clearTimeout(timeout);
        error ? reject(error) : resolve(value);
      };
      const inspectUrl = (rawUrl, formBody = '') => {
        let parsed;
        try { parsed = new URL(rawUrl); } catch { return false; }
        if (`${parsed.origin}${parsed.pathname}` !== callbackBase) return false;
        const params = new URLSearchParams(parsed.search);
        new URLSearchParams(formBody).forEach((value, key) => params.set(key, value));
        if (params.get('state') !== state) finish(new Error('Sign-in could not be verified. Please try again.'));
        else if (params.get('error')) finish(new Error(params.get('error_description') || params.get('error')));
        else if (params.get('code')) finish(null, params.get('code'));
        return true;
      };
      const intercept = (event, targetUrl) => { if (inspectUrl(targetUrl)) event.preventDefault(); };
      authWindow.webContents.on('will-redirect', intercept);
      authWindow.webContents.on('will-navigate', intercept);
      webRequest.onBeforeRequest(callbackFilter, (details, done) => {
        const body = (details.uploadData || []).map(part => (part.bytes ? Buffer.from(part.bytes).toString('utf8') : '')).join('&');
        done({ cancel: inspectUrl(details.url, body) });
      });
      authWindow.on('closed', () => finish(new Error('Sign-in window was closed.')));
      // Intercepting the redirect cancels the page load (ERR_ABORTED). That is expected.
      authWindow.loadURL(authUrl.toString()).catch(error => {
        if (error?.code !== 'ERR_ABORTED') finish(error);
      });
    });
    return { code, redirectUri };
  } finally {
    webRequest.onBeforeRequest(callbackFilter, null);
    appState.activeOAuthWindows.delete(authWindow);
    if (!authWindow.isDestroyed()) authWindow.close();
  }
}

/** Slack uses its own callback (SLACK_REDIRECT_URI). http://localhost opens the normal browser. */
function authorizeSlack(state, verifier, nonce) {
  return new URL(SLACK_REDIRECT_URI).protocol === 'http:'
    ? authorizeSlackInBrowser(state, verifier, nonce)
    : authorizeInWindow('slack', state, verifier, nonce, SLACK_REDIRECT_URI);
}

/** Runs the whole sign-in and returns { tokenSet, account }. */
async function signInWithProvider(provider) {
  const secretOptional = ['gmail', 'slack'].includes(provider);
  if (!getCredential(provider, 'clientId') || (!secretOptional && !getCredential(provider, 'clientSecret'))) {
    const providerName = provider === 'gmail' ? 'Google' : provider[0].toUpperCase() + provider.slice(1);
    const missing = !getCredential(provider, 'clientId') ? 'client ID' : 'client secret';
    throw new Error(`${providerName} sign-in is not configured for this OmniDesk app yet (missing its app ${missing}). The app owner sets this up once; your own account password is never entered in OmniDesk.`);
  }
  const state = base64Url(crypto.randomBytes(32));
  const verifier = base64Url(crypto.randomBytes(48));
  const nonce = base64Url(crypto.randomBytes(24));
  const { code, redirectUri } = provider === 'gmail'
    ? await authorizeGoogle(state, verifier, nonce)
    : provider === 'slack'
      ? await authorizeSlack(state, verifier, nonce)
      : await authorizeInWindow(provider, state, verifier, nonce, OAUTH_REDIRECT_URI);

  const tokenSet = await exchangeCode(provider, code, verifier, redirectUri);
  if (provider === 'gmail') tokenSet.expires_at = Date.now() + (tokenSet.expires_in || 3600) * 1000;
  // Google and LinkedIn return an identity token to verify; ClickUp and Slack return access tokens only.
  if (provider === 'gmail') await verifyOidcToken(provider, tokenSet.id_token, nonce);
  if (provider === 'linkedin') await verifyOidcToken(provider, tokenSet.id_token, null);
  return { tokenSet, account: await providers[provider].profile(tokenSet.access_token, tokenSet) };
}

module.exports = { providers, getCredential, signInWithProvider };
