const test = require('node:test');
const assert = require('node:assert/strict');
const mime = require('../mime');

const decodeBody = message => Buffer.from(message.split('\r\n\r\n')[1], 'base64').toString();
const headersOf = message => message.split('\r\n\r\n')[0];

test('builds a plain message with a UTF-8 body', () => {
  const message = mime.buildMessage({ to: 'Ayesha <ayesha@example.com>', subject: 'Interview', body: 'Salam آپ کیسے ہیں\nBye' });
  assert.match(headersOf(message), /^To: ayesha@example\.com\r\nSubject: Interview\r\n/);
  assert.equal(decodeBody(message), 'Salam آپ کیسے ہیں\r\nBye');
});

test('text in a header cannot add another header', () => {
  const message = mime.buildMessage({ to: 'a@example.com', subject: 'Hi\r\nBcc: spy@example.com', body: 'x', inReplyTo: '<1@x>\r\nBcc: spy@example.com' });
  assert.doesNotMatch(headersOf(message), /^Bcc:/m);
  assert.throws(() => mime.parseRecipients('a@example.com\r\nBcc: spy@example.com'));
});

test('replies carry the thread headers', () => {
  const headers = headersOf(mime.buildMessage({ to: 'a@example.com', subject: 'Re: Hi', body: 'x', inReplyTo: '<2@x>', references: '<1@x>' }));
  assert.match(headers, /In-Reply-To: <2@x>/);
  assert.match(headers, /References: <1@x> <2@x>/);
});

test('non-English subjects are encoded and decode back', () => {
  const subject = 'انٹرویو کا وقت تبدیل ہو گیا ہے، براہ کرم جواب دیں 🎉';
  const encoded = mime.encodeHeader(subject);
  assert.match(encoded, /^[\x20-\x7e\r\n]+$/);
  const decoded = [...encoded.matchAll(/=\?UTF-8\?B\?([^?]+)\?=/g)].map(m => Buffer.from(m[1], 'base64').toString()).join('');
  assert.equal(decoded, subject);
});

test('recipients are split and checked', () => {
  assert.deepEqual(mime.parseRecipients('"Khan, Ali" <ali@example.com>; b@example.com'), ['ali@example.com', 'b@example.com']);
  assert.throws(() => mime.parseRecipients(''), /at least one/);
  assert.throws(() => mime.parseRecipients('not-an-address'), /not a valid/);
});

test('reads the plain part, or turns HTML into text', () => {
  const data = text => Buffer.from(text).toString('base64url');
  const html = { mimeType: 'text/html', body: { data: data('<style>p{}</style><p>Hello&nbsp;<b>Ali</b> &amp; co</p><p>Bye&#33;</p><script>alert(1)</script>') } };
  assert.equal(mime.messageText({ mimeType: 'multipart/alternative', parts: [html] }), 'Hello Ali & co\nBye!');
  assert.equal(mime.messageText({ parts: [{ mimeType: 'text/plain', body: { data: data('Plain') } }, html] }), 'Plain');
  assert.equal(mime.messageText({ parts: [{ mimeType: 'text/plain', filename: 'cv.txt', body: { data: data('attachment') } }] }), '');
});

test('lists attachments with their download IDs', () => {
  const { messageAttachments } = require('../mime');
  const payload = { mimeType: 'multipart/mixed', parts: [
    { mimeType: 'text/plain', body: { data: 'aGk' } },
    { mimeType: 'application/pdf', filename: 'cv.pdf', body: { attachmentId: 'A1', size: 2048 } },
    { mimeType: 'multipart/alternative', parts: [{ mimeType: 'image/png', filename: 'photo.png', body: { attachmentId: 'A2', size: 10 } }] },
    { mimeType: 'image/png', filename: 'inline.png', body: { data: 'xx' } }
  ] };
  assert.deepEqual(messageAttachments(payload).map(f => [f.filename, f.attachmentId, f.size]), [['cv.pdf', 'A1', 2048], ['photo.png', 'A2', 10]]);
  assert.deepEqual(messageAttachments({ mimeType: 'text/plain', body: { data: 'aGk' } }), []);
});
