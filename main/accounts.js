// Connected provider accounts: encrypted token storage, sign-in, refresh and disconnect.
const { permissionsOf, ROLE_INFO } = require('../roles');
const { app, safeStorage } = require('electron');
const fs = require('fs');
const path = require('path');
const { apiJson } = require('./api');
const { recordActivity } = require('./db');
const { handle, requireUser } = require('./ipc');
const { providers, getCredential, signInWithProvider } = require('./oauth');

const accountsPath = () => path.join(app.getPath('userData'), 'connected-accounts.dat');
const LABELS = { gmail: 'Gmail', slack: 'Slack', linkedin: 'LinkedIn', clickup: 'ClickUp' };
const label = provider => LABELS[provider] || provider;

function readAccounts() {
  if (!fs.existsSync(accountsPath())) return {};
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows secure token storage is unavailable.');
  return JSON.parse(safeStorage.decryptString(fs.readFileSync(accountsPath())));
}

function writeAccounts(accounts) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows secure token storage is unavailable.');
  fs.mkdirSync(app.getPath('userData'), { recursive: true });
  const temporaryPath = `${accountsPath()}.tmp`;
  fs.writeFileSync(temporaryPath, safeStorage.encryptString(JSON.stringify(accounts)));
  fs.renameSync(temporaryPath, accountsPath());
}

const userAccounts = () => readAccounts()[String(requireUser().id)] || {};

/**
 * Changes one saved account. Reads and writes in one go (no await in between), so two
 * syncs running together cannot overwrite each other's tokens. Does nothing if the user
 * disconnected the account in the meantime.
 */
function patchAccount(userId, provider, patch) {
  const accounts = readAccounts();
  const saved = accounts[String(userId)]?.[provider];
  if (!saved) return;
  Object.assign(saved, patch);
  writeAccounts(accounts);
}

function requireSaved(provider) {
  const saved = userAccounts()[provider];
  if (!saved) throw new Error(`Connect ${label(provider)} in Settings first.`);
  return saved;
}

const refreshing = new Map();

/** A usable access token for the provider; Gmail tokens last an hour and are renewed here. */
async function accessToken(provider) {
  const user = requireUser();
  const saved = requireSaved(provider);
  const { tokenSet } = saved;
  if (provider !== 'gmail' || !tokenSet.refresh_token || Date.now() < (tokenSet.expires_at || 0) - 60000) return tokenSet.access_token;

  const key = `${user.id}:${provider}`;
  if (!refreshing.has(key)) {
    refreshing.set(key, renewToken(user.id, provider, tokenSet).finally(() => refreshing.delete(key)));
  }
  return refreshing.get(key);
}

async function renewToken(userId, provider, tokenSet) {
  const params = new URLSearchParams({
    client_id: getCredential(provider, 'clientId'),
    refresh_token: tokenSet.refresh_token,
    grant_type: 'refresh_token'
  });
  if (getCredential(provider, 'clientSecret')) params.set('client_secret', getCredential(provider, 'clientSecret'));
  const response = await fetch(providers[provider].token, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: params, signal: AbortSignal.timeout(30000)
  });
  const refreshed = await response.json();
  if (!response.ok || refreshed.error) {
    throw new Error(refreshed.error === 'invalid_grant'
      ? 'Google sign-in has expired. Disconnect and reconnect Gmail in Profile.'
      : refreshed.error_description || refreshed.error || 'Google sign-in has expired. Reconnect Gmail.');
  }
  const next = { ...tokenSet, ...refreshed, refresh_token: refreshed.refresh_token || tokenSet.refresh_token, expires_at: Date.now() + (refreshed.expires_in || 3600) * 1000 };
  patchAccount(userId, provider, { tokenSet: next });
  return next.access_token;
}

function publicAccounts(accounts) {
  return Object.fromEntries(Object.entries(accounts).map(([provider, saved]) => [provider, {
    connected: true,
    account: saved.account,
    connectedAt: saved.connectedAt,
    syncedAt: saved.syncedAt,
    profileError: saved.profileError || null,
    canSend: provider === 'gmail' ? /gmail\.(compose|send|modify)|mail\.google\.com/.test(String(saved.tokenSet?.scope || '')) : undefined
  }]));
}

const accountsReply = () => {
  const user = requireUser();
  return { username: user.username, role: user.role, permissions: permissionsOf(user.role), roleInfo: ROLE_INFO[user.role] || '', accounts: publicAccounts(userAccounts()) };
};

handle('connect-account', async provider => {
  const user = requireUser();
  if (!Object.hasOwn(providers, provider)) throw new Error('Unknown account provider.');
  const { tokenSet, account } = await signInWithProvider(provider);
  const now = new Date().toISOString();
  const accounts = readAccounts();
  accounts[String(user.id)] = { ...accounts[String(user.id)], [provider]: { tokenSet, account, connectedAt: now, syncedAt: now } };
  writeAccounts(accounts);
  await recordActivity('oauth', `Connected ${provider}`, account?.email || account?.name || '');
  return { provider, account, connectedAt: now };
});

// Answers from the saved copy so the app opens at once; profiles are refreshed separately.
handle('get-connected-accounts', async () => accountsReply());

handle('refresh-account-profiles', async () => {
  const user = requireUser();
  await Promise.all(Object.keys(userAccounts()).map(async provider => {
    try {
      const token = await accessToken(provider);
      const account = await providers[provider].profile(token, requireSaved(provider).tokenSet);
      patchAccount(user.id, provider, { account, profileError: null });
    } catch (error) {
      patchAccount(user.id, provider, { profileError: error.message });
    }
  }));
  return accountsReply();
});

// Best-effort revoke at the provider so a disconnected token stops working there too.
// ClickUp has no revoke endpoint, so the person removes OmniDesk on ClickUp's own page
// (MANUAL_REMOVE); LinkedIn's revoke is tried, with its own page as the fallback.
const MANUAL_REMOVE = {
  clickup: 'https://app.clickup.com/settings/apps',
  linkedin: 'https://www.linkedin.com/psettings/permitted-services'
};

async function revokeProviderToken(provider, tokenSet) {
  const token = tokenSet?.refresh_token || tokenSet?.access_token;
  if (!token) return { note: 'no token', revoked: false };
  const result = await revokeAt(provider, tokenSet, token);
  return { note: result, revoked: /^revoked/.test(result) };
}

async function revokeAt(provider, tokenSet, token) {
  const signal = AbortSignal.timeout(8000);
  try {
    if (provider === 'gmail') {
      const response = await fetch('https://oauth2.googleapis.com/revoke', {
        method: 'POST', signal,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token })
      });
      return response.ok ? 'revoked at Google' : `Google revoke failed (${response.status})`;
    }
    if (provider === 'slack') {
      await apiJson('https://slack.com/api/auth.revoke', tokenSet.access_token, { method: 'POST', signal });
      return 'revoked at Slack';
    }
    if (provider === 'linkedin') {
      const response = await fetch('https://www.linkedin.com/oauth/v2/revoke', {
        method: 'POST', signal,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ client_id: getCredential('linkedin', 'clientId'), client_secret: getCredential('linkedin', 'clientSecret'), token: tokenSet.access_token })
      });
      return response.ok ? 'revoked at LinkedIn' : `LinkedIn revoke failed (${response.status})`;
    }
    return 'remove access in the provider settings';
  } catch (error) {
    return `revoke failed: ${error.message}`;
  }
}

handle('disconnect-account', async provider => {
  const user = requireUser();
  if (!Object.hasOwn(providers, provider)) throw new Error('Unknown account provider.');
  const saved = userAccounts()[provider];
  const revoke = saved ? await revokeProviderToken(provider, saved.tokenSet) : { note: 'not connected', revoked: true };
  const accounts = readAccounts();
  if (accounts[String(user.id)]) delete accounts[String(user.id)][provider];
  writeAccounts(accounts);
  await recordActivity('oauth', `Disconnected ${provider}`, `Removed local token · ${revoke.note}`);
  return { accounts: publicAccounts(userAccounts()), revoked: revoke.revoked, removeAt: revoke.revoked ? '' : (MANUAL_REMOVE[provider] || '') };
});

/** Remembers when a provider was last synced. */
const markSynced = provider => {
  const syncedAt = new Date().toISOString();
  patchAccount(requireUser().id, provider, { syncedAt });
  return syncedAt;
};

module.exports = { userAccounts, requireSaved, accessToken, markSynced };
