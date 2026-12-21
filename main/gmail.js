// Gmail: inbox lists, LinkedIn notification feed, reading, drafting and sending.
const { apiJson, jsonBody, collectPages, mapLimit } = require('./api');
const { buildLinkedInFeed, isFromLinkedIn } = require('../linkedin-email');
const { buildMessage, toGmailRaw, messageText, cleanSnippet, replySubject, parseRecipients } = require('../mime');
const { recordActivity } = require('./db');
const { handle, requireUser } = require('./ipc');
const { accessToken, requireSaved, markSynced } = require('./accounts');

const API = 'https://gmail.googleapis.com/gmail/v1/users/me';
const headerMap = item => Object.fromEntries((item.payload?.headers || []).map(h => [h.name.toLowerCase(), h.value]));

function toEmail(item) {
  const headers = headerMap(item);
  return {
    id: item.id,
    threadId: item.threadId,
    snippet: cleanSnippet(item.snippet),
    subject: headers.subject || '(No subject)',
    from: headers.from || 'Unknown sender',
    date: headers.date || '',
    unread: (item.labelIds || []).includes('UNREAD'),
    labels: item.labelIds || []
  };
}

async function listEmails(query, maxResults, knownEmails = new Map()) {
  const token = await accessToken('gmail');
  const { items } = await collectPages(async pageToken => {
    const params = new URLSearchParams({ maxResults: String(Math.min(maxResults, 100)) });
    if (query) params.set('q', query);
    if (pageToken) params.set('pageToken', pageToken);
    const page = await apiJson(`${API}/messages?${params}`, token);
    return { items: page.messages || [], next: page.nextPageToken };
  }, maxResults);
  return mapLimit(items, 10, async ({ id }) => {
    if (knownEmails.has(id)) return knownEmails.get(id);
    const email = toEmail(await apiJson(`${API}/messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=Date`, token));
    knownEmails.set(id, email);
    return email;
  });
}

/** Hiring emails that did not come through LinkedIn. */
function extractCandidateFromEmail(email) {
  if (isFromLinkedIn(email.from)) return null;
  const haystack = `${email.from} ${email.subject} ${email.snippet}`.toLowerCase();
  if (!/linkedin|application|applied|candidate|resume|\bcv\b|interview|hiring|developer|engineer|designer/.test(haystack)) return null;
  const address = (email.from.match(/<([^>]+)>/) || email.from.match(/([^\s<>]+@[^\s<>]+)/))?.[1]?.trim() || '';
  const rawName = email.from.replace(/<[^>]+>/, '').replace(/"/g, '').trim();
  return {
    id: `gm-${email.id}`,
    name: rawName && !rawName.includes('@') ? rawName : (address.split('@')[0] || 'Candidate'),
    email: address,
    role: email.subject.replace(/^(re:|fwd:)\s*/i, '').slice(0, 60) || 'Applicant',
    source: 'gmail-detected',
    date: email.date,
    snippet: email.snippet
  };
}

handle('sync-gmail', async () => {
  const emails = await listEmails('in:inbox', 10);
  return {
    emails,
    detectedCandidates: emails.map(extractCandidateFromEmail).filter(Boolean),
    unreadCount: emails.filter(email => email.unread).length,
    syncedAt: markSynced('gmail')
  };
});

handle('gmail-list', async ({ query = 'in:inbox', maxResults = 25 }) => {
  const limit = Math.min(Math.max(Number(maxResults) || 25, 1), 60);
  return { emails: await listEmails(String(query).slice(0, 300), limit), syncedAt: new Date().toISOString() };
});

// LinkedIn page: applicants / messages / alerts parsed from LinkedIn notification emails.
// Those emails never change, so ones already read are kept in memory.
let feedCache = { key: '', emails: new Map() };
handle('gmail-linkedin-feed', async ({ days = 60 }) => {
  const key = `${requireUser().id}:${requireSaved('gmail').account?.id}`;
  if (feedCache.key !== key) feedCache = { key, emails: new Map() };
  const safeDays = Math.min(Math.max(Number(days) || 60, 1), 365);
  const emails = await listEmails(`from:linkedin.com newer_than:${safeDays}d`, 200, feedCache.emails);
  return { ...buildLinkedInFeed(emails), scanned: emails.length, syncedAt: new Date().toISOString() };
});

handle('gmail-read', async ({ messageId }) => {
  const token = await accessToken('gmail');
  const item = await apiJson(`${API}/messages/${encodeURIComponent(String(messageId))}?format=full`, token);
  const headers = headerMap(item);
  return { ...toEmail(item), to: headers.to || '', replyTo: headers['reply-to'] || headers.from || '', text: messageText(item.payload).slice(0, 50000) };
});

// Sends an email or saves it as a draft (needs the gmail.compose permission).
handle('gmail-compose', async ({ to, cc, subject, body, replyToMessageId, draft }) => {
  const recipients = parseRecipients(to);
  if (!String(body || '').trim()) throw new Error('Write a message first.');
  const token = await accessToken('gmail');
  const message = { to, cc, subject: String(subject || '').slice(0, 300), body: String(body).slice(0, 100000) };
  let threadId;
  if (replyToMessageId) {
    const original = await apiJson(`${API}/messages/${encodeURIComponent(String(replyToMessageId))}?format=metadata&metadataHeaders=Message-ID&metadataHeaders=References&metadataHeaders=Subject`, token);
    const headers = headerMap(original);
    threadId = original.threadId;
    message.inReplyTo = headers['message-id'];
    message.references = headers.references;
    message.subject = message.subject || replySubject(headers.subject || '');
  }
  const payload = { raw: toGmailRaw(buildMessage(message)), ...(threadId ? { threadId } : {}) };
  try {
    if (draft) await apiJson(`${API}/drafts`, token, jsonBody('POST', { message: payload }));
    else await apiJson(`${API}/messages/send`, token, jsonBody('POST', payload));
  } catch (error) {
    if (error.status === 403 && /scope|permission/i.test(error.message)) return { missingScope: true };
    throw error;
  }
  await recordActivity('gmail', draft ? 'Saved Gmail draft' : 'Sent email', `To: ${recipients.join(', ')} · ${message.subject}`);
  return { done: true };
});
