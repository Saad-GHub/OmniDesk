// Turns LinkedIn notification emails (read from Gmail) into OmniDesk data.
// LinkedIn's public API gives no access to applicants or messages, but LinkedIn
// emails you about both — so we classify those emails instead.
// Pure functions only (no Electron / network) so this is unit-testable.

function clean(text) {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .replace(/^["'“”‘’]+|["'“”‘’.]+$/g, '')
    .trim();
}

/** "Ayesha Khan via LinkedIn <messages-noreply@linkedin.com>" -> "Ayesha Khan" */
function senderDisplayName(from) {
  const raw = String(from || '').replace(/<[^>]*>/g, '').replace(/"/g, '').trim();
  const via = raw.match(/^(.+?)\s+\(?(?:via|on)\s+LinkedIn\)?$/i);
  if (via) return clean(via[1]);
  if (/^linkedin/i.test(raw)) return '';
  return clean(raw);
}

function senderAddress(from) {
  const match = String(from || '').match(/<([^>]+)>/) || String(from || '').match(/([^\s<>]+@[^\s<>]+)/);
  return match ? match[1].toLowerCase() : '';
}

const APPLICANT_PATTERNS = [
  // "New application: Senior React Developer from Ayesha Khan"
  { re: /^new application:\s*(.+?)\s+from\s+(.+)$/i, job: 1, name: 2 },
  // "Ayesha Khan applied to your job: Senior React Developer" / "applied for Senior React Developer"
  { re: /^(.+?)\s+(?:has\s+)?applied\s+(?:to|for)\s+(?:your\s+(?:job|posting)\s*:?\s*)?(.+)$/i, name: 1, job: 2 },
  // "Your job Senior React Developer has a new applicant"
  { re: /^your job\s+(.+?)\s+has\s+(?:a\s+)?new applicants?/i, job: 1 },
  // "New applicant for Senior React Developer" / "You have 3 new applicants for ..."
  { re: /new applicants?\s+for\s+(.+)$/i, job: 1 }
];

const MESSAGE_PATTERNS = [
  /^(.+?)\s+(?:sent you (?:a |an )?(?:new )?(?:message|inmail))/i,
  /^(.+?)\s+(?:just\s+)?messaged you/i,
  /^new message from\s+(.+)$/i,
  /^(.+?)\s+(?:replied|responded) to your (?:message|inmail)/i
];
// The same address also sends invitations, suggestions and adverts, so the subject has to say "message".
const MESSAGE_SUBJECT = /\b(?:new|unread)\s+(?:messages?|inmails?)\b|\bmessaged you\b|\bsent you\b.*\b(?:message|inmail)\b/i;

function alertKind(subject, snippet) {
  const text = `${subject} ${snippet}`.toLowerCase();
  if (/wants? to connect|waiting for your response|invitation|invited you|accept .* connection|connect with/.test(text)) return 'invitation';
  if (/viewed your profile|getting noticed|profile views?|appeared in \d+ searches|who.s viewed/.test(text)) return 'profile';
  if (/mentioned you|tagged you|commented on|replied to your comment|reacted to|liked your|reposted your|shared your post|celebrated your/.test(text)) return 'activity';
  if (/job alert|jobs? (?:for you|you may|matching)|new jobs?|is hiring|recommended jobs?/.test(text)) return 'job';
  if (/you may know|endorse|congratulate|work anniversary|birthday|new position|started a new/.test(text)) return 'network';
  if (/newsletter|digest|top posts?|trending|linkedin news|weekly|learning|course|this week on linkedin/.test(text)) return 'news';
  return 'notification';
}

/**
 * Classify one email (shape: { id, threadId, from, subject, snippet, date, unread }).
 * Returns { type: 'applicant'|'message'|'alert', ... } or null for non-LinkedIn mail.
 */
function classifyLinkedInEmail(email) {
  const from = String(email.from || '');
  const address = senderAddress(from);
  if (!/linkedin\.com$/i.test(address.split('@')[1] || '') && !/linkedin/i.test(from)) return null;

  const subject = clean(String(email.subject || '').replace(/^(re|fwd?):\s*/i, ''));
  const snippet = clean(email.snippet);
  const base = {
    gmailId: email.id,
    threadId: email.threadId || email.id,
    receivedAt: email.date || '',
    unread: Boolean(email.unread),
    from,
    labels: Array.isArray(email.labels) ? email.labels : [],
    subject,
    snippet
  };

  for (const pattern of APPLICANT_PATTERNS) {
    const m = subject.match(pattern.re);
    if (m) {
      const name = pattern.name ? clean(m[pattern.name]) : senderDisplayName(from) || clean(snippet.split(/[·|,-]/)[0]).slice(0, 60);
      return { ...base, type: 'applicant', name: name || 'LinkedIn applicant', jobTitle: clean(m[pattern.job]) || 'Open role' };
    }
  }

  const isMessageSender = /messages-noreply|inmail|messaging/i.test(address);
  for (const re of MESSAGE_PATTERNS) {
    const m = subject.match(re);
    if (m) return { ...base, type: 'message', name: clean(m[1]) || senderDisplayName(from) || 'LinkedIn member' };
  }
  if (isMessageSender && MESSAGE_SUBJECT.test(subject)) {
    return { ...base, type: 'message', name: senderDisplayName(from) || 'LinkedIn member' };
  }

  return { ...base, type: 'alert', kind: alertKind(subject, snippet), title: subject || snippet.slice(0, 80) };
}

/** Classify a batch and split it into the three feeds. */
function buildLinkedInFeed(emails) {
  const feed = { applicants: [], messages: [], alerts: [] };
  for (const email of emails || []) {
    const item = classifyLinkedInEmail(email);
    if (!item) continue;
    if (item.type === 'applicant') feed.applicants.push(item);
    else if (item.type === 'message') feed.messages.push(item);
    else feed.alerts.push(item);
  }
  return feed;
}

/** Mail sent by LinkedIn itself; the LinkedIn feed already turns these into candidates and alerts. */
const isFromLinkedIn = from => /(^|[@.])linkedin\.com$/.test(senderAddress(from));

module.exports = { isFromLinkedIn, classifyLinkedInEmail, buildLinkedInFeed, senderDisplayName, senderAddress, alertKind };
