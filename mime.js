// Builds outgoing emails and reads incoming ones for the Gmail API.
// Pure functions only (no Electron / network) so this is unit-testable.

const ADDRESS = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;

/** Header values must stay on one line, or text could add its own headers (such as Bcc). */
const oneLine = value => String(value || '').replace(/[\r\n\0]+/g, ' ').trim();

/** RFC 2047: non-English header text is base64-encoded in short UTF-8 chunks. */
function encodeHeader(value) {
  const text = oneLine(value);
  if (/^[\x20-\x7e]*$/.test(text)) return text;
  const chunks = [];
  let chunk = '';
  for (const char of text) {
    if (Buffer.byteLength(chunk + char) > 45) { chunks.push(chunk); chunk = ''; }
    chunk += char;
  }
  chunks.push(chunk);
  return chunks.map(part => `=?UTF-8?B?${Buffer.from(part).toString('base64')}?=`).join('\r\n ');
}

/** "Ayesha <a@x.com>, b@y.com" -> ["a@x.com", "b@y.com"]; throws on anything that is not an address. */
function parseRecipients(value) {
  const list = oneLine(value).split(/[,;](?=(?:[^"]*"[^"]*")*[^"]*$)/).map(part => part.trim()).filter(Boolean)
    .map(part => (part.match(/<([^<>]+)>\s*$/)?.[1] || part).trim());
  if (!list.length) throw new Error('Add at least one recipient.');
  const bad = list.find(address => !ADDRESS.test(address));
  if (bad) throw new Error(`"${bad}" is not a valid email address.`);
  return list;
}

function buildMessage({ to, cc = '', subject, body, inReplyTo = '', references = '' }) {
  const headers = [`To: ${parseRecipients(to).join(', ')}`];
  if (oneLine(cc)) headers.push(`Cc: ${parseRecipients(cc).join(', ')}`);
  headers.push(`Subject: ${encodeHeader(subject)}`);
  if (oneLine(inReplyTo)) {
    headers.push(`In-Reply-To: ${oneLine(inReplyTo)}`);
    headers.push(`References: ${oneLine(`${references} ${inReplyTo}`)}`);
  }
  headers.push('MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64');
  const encodedBody = Buffer.from(String(body || '').replace(/\r?\n/g, '\r\n')).toString('base64').replace(/(.{76})(?=.)/g, '$1\r\n');
  return `${headers.join('\r\n')}\r\n\r\n${encodedBody}`;
}

const toGmailRaw = message => Buffer.from(message).toString('base64url');

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
/** &#39; and &lt; back to the characters they stand for. */
function decodeEntities(text) {
  return String(text || '').replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, code) => {
    if (code[0] !== '#') return ENTITIES[code.toLowerCase()] ?? whole;
    const point = /^#x/i.test(code) ? parseInt(code.slice(2), 16) : Number(code.slice(1));
    return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : '';
  });
}

/** Gmail's one-line preview: it arrives HTML-escaped and padded with invisible characters. */
const cleanSnippet = snippet => decodeEntities(snippet).replace(/\u00ad|\u034f|[\u200b-\u200f]|\u2060|\ufeff/g, '').replace(/\s+/g, ' ').trim();

function htmlToText(html) {
  return decodeEntities(String(html || '')
    .replace(/<(style|script|head|title)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h[1-6]|table|blockquote)\s*>/gi, '\n')
    .replace(/<[^>]*>/g, ''));
}

/** Readable text of a Gmail message payload: the plain part if there is one, else the HTML part. */
function messageText(payload) {
  const parts = [];
  const walk = part => {
    if (!part) return;
    if (part.body?.data && !part.filename) parts.push({ type: part.mimeType, data: part.body.data });
    (part.parts || []).forEach(walk);
  };
  walk(payload);
  const decode = part => Buffer.from(part.data, 'base64url').toString('utf8');
  const plain = parts.filter(p => p.type === 'text/plain').map(decode).join('\n').trim();
  const text = plain || parts.filter(p => p.type === 'text/html').map(p => htmlToText(decode(p))).join('\n');
  return text.replace(/\r\n/g, '\n').replace(/(?:\u200b|\u200c|\u00ad|\u034f)+/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Files attached to a Gmail message: name, type, size and the ID to download it with. */
function messageAttachments(payload) {
  const files = [];
  const walk = part => {
    if (!part) return;
    if (part.filename && part.body?.attachmentId) {
      files.push({ attachmentId: part.body.attachmentId, filename: part.filename, mimeType: part.mimeType || '', size: Number(part.body.size) || 0 });
    }
    (part.parts || []).forEach(walk);
  };
  walk(payload);
  return files.slice(0, 50);
}

const replySubject = subject => (/^re:/i.test(oneLine(subject)) ? oneLine(subject) : `Re: ${oneLine(subject)}`);

module.exports = { encodeHeader, parseRecipients, buildMessage, toGmailRaw, cleanSnippet, htmlToText, messageText, messageAttachments, replySubject };
