// HTTP helpers for provider APIs. No Electron imports, so this is unit-testable.

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const MAX_RETRIES = 2;
const MAX_RETRY_WAIT_MS = 30000;

function parseJson(text) {
  try { return JSON.parse(text) || {}; } catch { return {}; }
}

// Slack answers with bare codes; these are the ones a user can run into and act on.
const PLAIN_ERRORS = {
  not_in_channel: 'You are not a member of this Slack channel. Join it in Slack first.',
  channel_not_found: 'Slack cannot find this channel. Sync Slack and try again.',
  is_archived: 'This Slack channel is archived.',
  name_taken: 'Slack already has a channel with this name.',
  missing_scope: 'Slack has not given OmniDesk permission for this. Add the missing scope to your Slack app, then reconnect Slack.',
  restricted_action: 'Your Slack workspace does not allow this. Ask a Slack admin.',
  invalid_auth: 'The Slack sign-in is no longer valid. Disconnect Slack and connect it again.',
  token_revoked: 'The Slack sign-in is no longer valid. Disconnect Slack and connect it again.',
  token_expired: 'The Slack sign-in has expired. Disconnect Slack and connect it again.',
  account_inactive: 'This Slack account is turned off.'
};
const plainError = message => (Object.hasOwn(PLAIN_ERRORS, message) ? PLAIN_ERRORS[message] : message);

/** Calls a provider API and returns its JSON. Waits and retries when the provider says "slow down". */
async function apiJson(url, token, options = {}) {
  for (let attempt = 0; ; attempt++) {
    let response;
    try {
      response = await fetch(url, {
        signal: AbortSignal.timeout(30000),
        ...options,
        headers: { Authorization: `Bearer ${token}`, ...(options.headers || {}) }
      });
    } catch (cause) {
      // Only reads are repeated: a message whose connection dropped may already have been sent.
      const isRead = !options.method || options.method === 'GET';
      if (isRead && cause.name !== 'TimeoutError' && attempt < MAX_RETRIES) {
        await wait(400 * (attempt + 1));
        continue;
      }
      throw new Error(`Could not reach ${new URL(url).hostname}. Check your internet connection and try again.`, { cause });
    }
    if (response.status === 429 && attempt < MAX_RETRIES) {
      const seconds = Number(response.headers.get('retry-after')) || 5 * (attempt + 1);
      await wait(Math.min(seconds * 1000, MAX_RETRY_WAIT_MS));
      continue;
    }
    const raw = await response.text();
    const body = parseJson(raw);
    if (!response.ok || body.ok === false) {
      const error = new Error(body.error_description
        || (typeof body.error === 'string' ? body.error : body.error?.message)
        || body.err
        || body.message
        || `Provider request failed (${response.status}).`);
      error.status = response.status;
      error.needed = body.needed || '';
      throw error;
    }
    return body;
  }
}

const jsonBody = (method, body) => ({ method, headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify(body) });

/**
 * Collects a paged list. `fetchPage(cursor)` returns { items, next }; a missing `next` ends it.
 * `truncated` tells the caller that more data exists than `maxItems` allowed.
 */
async function collectPages(fetchPage, maxItems) {
  const items = [];
  let cursor;
  do {
    const page = await fetchPage(cursor);
    items.push(...page.items);
    cursor = page.next;
  } while (cursor && items.length < maxItems);
  return { items: items.slice(0, maxItems), truncated: Boolean(cursor) || items.length > maxItems };
}

/** Like Promise.all(items.map(work)) but with at most `limit` running at once. */
async function mapLimit(items, limit, work) {
  const results = new Array(items.length);
  let index = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const current = index++;
      results[current] = await work(items[current], current);
    }
  }));
  return results;
}

function isMissingScope(error) {
  return /missing_scope|not_allowed_token_type|insufficient/i.test(String(error?.message || ''));
}

module.exports = { plainError, apiJson, jsonBody, collectPages, mapLimit, isMissingScope };
