// Tests for the LinkedIn-email classifier used by the LinkedIn page.
const test = require('node:test');
const assert = require('node:assert/strict');
const { classifyLinkedInEmail, buildLinkedInFeed, senderDisplayName, isFromLinkedIn } = require('../linkedin-email');

const mail = (from, subject, snippet = '') => ({ id: Math.random().toString(36).slice(2), threadId: 't1', from, subject, snippet, date: 'Fri, 11 Dec 2026 10:00:00 +0500', unread: true });

test('ignores non-LinkedIn mail', () => {
  assert.equal(classifyLinkedInEmail(mail('Bob <bob@gmail.com>', 'Lunch?')), null);
});

test('parses "New application: <job> from <name>"', () => {
  const r = classifyLinkedInEmail(mail('LinkedIn <jobs-noreply@linkedin.com>', 'New application: Senior React Developer from Ayesha Khan'));
  assert.equal(r.type, 'applicant');
  assert.equal(r.name, 'Ayesha Khan');
  assert.equal(r.jobTitle, 'Senior React Developer');
});

test('parses "<name> applied to your job: <job>"', () => {
  const r = classifyLinkedInEmail(mail('LinkedIn Jobs <jobs-listings@linkedin.com>', 'Bilal Ahmed applied to your job: Backend Engineer'));
  assert.equal(r.type, 'applicant');
  assert.equal(r.name, 'Bilal Ahmed');
  assert.equal(r.jobTitle, 'Backend Engineer');
});

test('parses message notifications', () => {
  const a = classifyLinkedInEmail(mail('Hamza Raza via LinkedIn <messages-noreply@linkedin.com>', 'Hamza just messaged you', 'Hi, is the role still open?'));
  assert.equal(a.type, 'message');
  assert.equal(a.name, 'Hamza');
  assert.equal(a.snippet, 'Hi, is the role still open?');
  const b = classifyLinkedInEmail(mail('Sara via LinkedIn <messages-noreply@linkedin.com>', 'You have a new message'));
  assert.equal(b.type, 'message');
  assert.equal(b.name, 'Sara');
});

test('classifies alerts by kind', () => {
  assert.equal(classifyLinkedInEmail(mail('LinkedIn <invitations@linkedin.com>', 'Zara Ali wants to connect')).kind, 'invitation');
  assert.equal(classifyLinkedInEmail(mail('LinkedIn <notifications-noreply@linkedin.com>', '5 people viewed your profile')).kind, 'profile');
  assert.equal(classifyLinkedInEmail(mail('LinkedIn Job Alerts <jobalerts-noreply@linkedin.com>', '"React developer": 12 new jobs')).kind, 'job');
});

test('buildLinkedInFeed splits a batch', () => {
  const feed = buildLinkedInFeed([
    mail('LinkedIn <jobs-noreply@linkedin.com>', 'New application: QA Engineer from Ali'),
    mail('X via LinkedIn <messages-noreply@linkedin.com>', 'X sent you a message'),
    mail('LinkedIn <invitations@linkedin.com>', 'Y wants to connect'),
    mail('Someone <a@b.com>', 'unrelated')
  ]);
  assert.deepEqual([feed.applicants.length, feed.messages.length, feed.alerts.length], [1, 1, 1]);
});

test('senderDisplayName strips "via LinkedIn"', () => {
  assert.equal(senderDisplayName('"Ayesha Khan via LinkedIn" <messages-noreply@linkedin.com>'), 'Ayesha Khan');
  assert.equal(senderDisplayName('LinkedIn <jobs-noreply@linkedin.com>'), '');
});

test('mail sent by LinkedIn is told apart from mail that only mentions it', () => {
  assert.equal(isFromLinkedIn('Ayesha Khan via LinkedIn <jobs-noreply@linkedin.com>'), true);
  assert.equal(isFromLinkedIn('LinkedIn <messages@e.linkedin.com>'), true);
  assert.equal(isFromLinkedIn('Hina Shah <hina@example.com>'), false);
  assert.equal(isFromLinkedIn('LinkedIn <jobs@notlinkedin.com>'), false);
});

test('invitations and adverts from the message address are not messages', () => {
  const kind = (from, subject, snippet) => { const r = classifyLinkedInEmail(mail(`${from} <messages-noreply@linkedin.com>`, subject, snippet)); return r.kind || r.type; };
  assert.equal(kind('LinkedIn', '9 people viewed your profile', "You're getting noticed"), 'profile');
  assert.equal(kind('Umer (via LinkedIn)', 'I want to connect', 'Umer is waiting for your response'), 'invitation');
  assert.equal(kind('LinkedIn', 'You may know Nehaa Naveed', 'Student'), 'network');
  assert.equal(kind('LinkedIn', 'You have 2 new messages', ''), 'message');
  assert.equal(senderDisplayName('Umer (via LinkedIn) <messages-noreply@linkedin.com>'), 'Umer');
  assert.equal(senderDisplayName('Hajra Zaman on LinkedIn <messages-noreply@linkedin.com>'), 'Hajra Zaman');
});

test('Gmail previews are shown as plain text', () => {
  const { cleanSnippet } = require('../mime');
  assert.equal(cleanSnippet('You&#39;re getting noticed \u034f \u200c \u034f'), "You're getting noticed");
  assert.equal(cleanSnippet('Ali &lt;a@b.com&gt; wrote'), 'Ali <a@b.com> wrote');
  assert.equal(cleanSnippet(undefined), '');
});

test('LinkedIn activity, network news and newsletters get their own kinds', () => {
  const kind = subject => classifyLinkedInEmail({ id: 'x', from: 'LinkedIn <notifications-noreply@linkedin.com>', subject, snippet: '' }).kind;
  assert.equal(kind('Sara Ahmed mentioned you in a comment'), 'activity');
  assert.equal(kind('Bilal reacted to your post'), 'activity');
  assert.equal(kind('Ali Raza wants to connect'), 'invitation');
  assert.equal(kind('Omar started a new position'), 'network');
  assert.equal(kind('Your weekly LinkedIn digest'), 'news');
  assert.equal(kind('5 new jobs for you'), 'job');
  assert.equal(kind('You have a new notification'), 'notification');
});

test('a classified email keeps its sender and Gmail labels', () => {
  const item = classifyLinkedInEmail({ id: 'm1', from: 'Ali via LinkedIn <messages-noreply@linkedin.com>', subject: 'Ali sent you a message', labels: ['INBOX', 'UNREAD'] });
  assert.equal(item.type, 'message');
  assert.deepEqual(item.labels, ['INBOX', 'UNREAD']);
  assert.match(item.from, /linkedin\.com/);
});
