omniDefine('gmail', function (module, require) {
// Gmail tab: inbox with filters/search, reading, replying, drafts, and "make candidate" / "make task".
const { friendlyError, h, icon, toast, openExternal, gmailUrl, empty, skeleton, timeAgo, setActivePill, openDialog } = require('./shared');

const HIRING_QUERY = '(application OR applied OR applicant OR interview OR resume OR CV OR hiring OR candidate) newer_than:90d';
const HIRING_RE = /application|applied|applicant|interview|resume|\bcv\b|hiring|candidate|offer letter/i;

let query = 'in:inbox';
let emails = [];
let loading = false;
let lastSync = null;
let error = '';

const omni = () => window.omni;
const connected = () => Boolean(omni()?.accounts.gmail?.connected);

function senderName(from) {
  const raw = String(from || '').replace(/<[^>]*>/g, '').replace(/"/g, '').trim();
  return raw || String(from || '').trim();
}
function senderEmail(from) {
  const m = String(from || '').match(/<([^>]+)>/) || String(from || '').match(/([^\s<>]+@[^\s<>]+)/);
  return m ? m[1] : '';
}

async function load(q = query) {
  query = q;
  if (!connected() || loading) { render(); return; }
  loading = true;
  error = '';
  document.getElementById('btn-gm-refresh')?.classList.add('is-loading');
  render();
  try {
    const res = await omni().invoke('gmail-list', { query: q === 'hiring' ? HIRING_QUERY : q, maxResults: 30 });
    emails = res.emails || [];
    lastSync = res.syncedAt;
    if (q === 'in:inbox') {
      const badge = document.getElementById('nav-badge-gmail');
      const unread = emails.filter(e => e.unread).length;
      if (badge) { badge.hidden = unread === 0; badge.textContent = String(unread); }
    }
  } catch (err) {
    error = friendlyError(err) || 'Gmail request failed.';
  } finally {
    loading = false;
    document.getElementById('btn-gm-refresh')?.classList.remove('is-loading');
    render();
  }
}

function toCandidate(email) {
  omni().switchTab('linkedin');
  window.omniViews.openCandidate(null, {
    name: senderName(email.from).replace(/\s+via\s+LinkedIn$/i, ''),
    email: /linkedin\.com$/i.test(senderEmail(email.from)) ? '' : senderEmail(email.from),
    notes: `From email: ${email.subject}`,
    subject: email.subject,
    snippet: email.snippet,
    receivedAt: email.date,
    threadId: email.threadId
  });
}

function toTask(email) {
  omniRequire('./renderer/clickup-page').openTaskModal({ title: `Follow up: ${email.subject}`.slice(0, 120), description: `From: ${email.from}\n\n${email.snippet}` });
}

/** New email, or a reply when `replyTo` (a message from gmail-read) is given. */
function composeEmail({ to = '', subject = '', body = '', replyTo = null } = {}) {
  const input = (value, placeholder) => h('input', { type: 'text', value, placeholder });
  const field = (label, control) => h('label', {}, h('span', { text: label }), control);
  const toInput = input(to || replyTo?.replyTo || '', 'name@example.com, another@example.com');
  const ccInput = input('', 'Optional');
  const subjectInput = input(subject || (replyTo ? (/^re:/i.test(replyTo.subject) ? replyTo.subject : `Re: ${replyTo.subject}`) : ''), 'Subject');
  const quoted = replyTo ? `\n\nOn ${new Date(replyTo.date).toLocaleString()}, ${replyTo.from} wrote:\n${replyTo.text.split('\n').map(line => `> ${line}`).join('\n')}` : '';
  const area = h('textarea', { rows: 12, placeholder: 'Write your message…' });
  area.value = body + quoted;

  const submit = async draft => {
    try {
      const result = await omni().invoke('gmail-compose', { to: toInput.value, cc: ccInput.value, subject: subjectInput.value, body: area.value, replyToMessageId: replyTo?.id, draft });
      if (result.missingScope) {
        toast('Gmail has not given OmniDesk permission to write emails. In Settings → Connected Accounts, disconnect Gmail, connect it again and tick every box on the Google page.', 'error');
        return;
      }
      dialog.close();
      toast(draft ? 'Saved in your Gmail drafts' : 'Email sent', 'success');
    } catch (err) { omni().reportError(err, draft ? 'Draft not saved' : 'Email not sent'); }
  };
  const dialog = openDialog(replyTo ? 'Reply' : 'New email', [field('To', toInput), field('Cc', ccInput), field('Subject', subjectInput), field('Message', area)], [
    { label: 'Save draft', run: () => submit(true) },
    { label: 'Send', primary: true, run: () => submit(false) }
  ], { wide: true });
  if (replyTo || body) { area.focus(); area.setSelectionRange(body.length, body.length); area.scrollTop = 0; }
  else toInput.focus();
}

const sizeText = bytes => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
const scopeHelp = 'Gmail needs the "gmail.modify" permission for this. Add it to your Google app, then disconnect and connect Gmail again in Settings.';

/** Read, unread, archive and so on. Returns true when Gmail made the change. */
async function changeLabels(email, action, { quiet = false } = {}) {
  try {
    const res = await omni().invoke('gmail-modify', { messageId: email.id, action });
    if (res.missingScope) { if (!quiet) toast(scopeHelp, 'error'); return false; }
    email.labels = res.labels;
    email.unread = res.labels.includes('UNREAD');
    return true;
  } catch (err) {
    if (!quiet) toast(friendlyError(err), 'error');
    return false;
  }
}

function attachmentList(email, files) {
  if (!files?.length) return null;
  return h('div', { class: 'email-attachments' },
    h('h4', { class: 'td-section-title', text: `Attachments (${files.length})` }),
    ...files.map(file => {
      const save = h('button', { type: 'button', class: 'btn-secondary btn-sm', text: 'Save' });
      save.addEventListener('click', async () => {
        save.disabled = true;
        try {
          const res = await omni().invoke('gmail-attachment-save', { messageId: email.id, attachmentId: file.attachmentId, filename: file.filename });
          if (res.saved) toast(`Saved ${res.name}`, 'success');
        } catch (err) { toast(friendlyError(err), 'error'); } finally { save.disabled = false; }
      });
      return h('div', { class: 'sub-row attachment-row' }, icon('paperclip', 'mini-icon'),
        h('div', { class: 'sub-row-info' }, h('strong', { text: file.filename }), h('small', { text: [file.mimeType, sizeText(file.size)].filter(Boolean).join(' · ') })),
        save);
    }));
}

async function readEmail(email) {
  const body = h('div', { class: 'email-body' }, skeleton(3, 'Loading email…'));
  const files = h('div');
  let message = null;
  const inInbox = (email.labels || []).includes('INBOX');
  const dialog = openDialog(email.subject, [h('p', { class: 'modal-sub', text: `${email.from} · ${new Date(email.date).toLocaleString()}` }), body, files], [
    { label: 'Open in Gmail', run: () => openExternal(gmailUrl(email.threadId || email.id)) },
    { label: 'Mark unread', run: async () => { if (await changeLabels(email, 'unread')) { dialog.close(); render(); } } },
    { label: inInbox ? 'Archive' : 'Move to inbox', run: async () => {
      if (!(await changeLabels(email, inInbox ? 'archive' : 'inbox'))) return;
      toast(inInbox ? 'Archived' : 'Moved to the inbox', 'success');
      if (inInbox && /in:inbox/.test(query)) emails = emails.filter(e => e.id !== email.id);
      dialog.close();
      render();
    } },
    { label: 'Reply', primary: true, run: () => { if (message) { dialog.close(); composeEmail({ replyTo: message }); } } }
  ], { wide: true });
  try {
    message = await omni().invoke('gmail-read', { messageId: email.id });
    body.replaceChildren(message.text || 'This email has no text. Open it in Gmail to see it.');
    const list = attachmentList(email, message.attachments);
    if (list) files.replaceChildren(list);
    if (email.unread && (await changeLabels(email, 'read', { quiet: true }))) render();
  } catch (err) { body.replaceChildren(empty(friendlyError(err))); }
}

function row(email) {
  const sender = senderName(email.from);
  // No "LinkedIn" pill when the sender's name already says LinkedIn.
  const isLinkedIn = /linkedin/i.test(email.from) && !/linkedin/i.test(sender);
  const hiringMail = HIRING_RE.test(`${email.subject} ${email.snippet}`);
  return h('article', { class: `gmail-message gmail-row${email.unread ? ' unread' : ''}` },
    h('div', { class: 'gmail-message-copy clickable-row', role: 'button', tabindex: '0', on: { click: () => readEmail(email) } },
      h('div', { class: 'gmail-row-top' },
        h('span', { class: 'gmail-from', text: sender }),
        hiringMail ? h('span', { class: 'pill pill-pending', text: 'Hiring' }) : isLinkedIn ? h('span', { class: 'pill pill-linkedin', text: 'LinkedIn' }) : null),
      h('strong', { text: email.subject }),
      h('p', { text: email.snippet })
    ),
    h('div', { class: 'gmail-row-side' },
      h('time', { text: timeAgo(email.date) }),
      h('div', { class: 'gmail-row-actions' },
        hiringMail && omni().can('candidates.manage') ? h('button', { class: 'icon-btn icon-btn-sm', title: 'Add as candidate', 'aria-label': 'Add as candidate', on: { click: () => toCandidate(email) } }, icon('user-round-plus')) : null,
        h('button', { class: 'icon-btn icon-btn-sm', title: 'Create ClickUp task', 'aria-label': 'Create ClickUp task', on: { click: () => toTask(email) } }, icon('list-plus')),
        h('button', { class: 'icon-btn icon-btn-sm', title: 'Open in Gmail', 'aria-label': 'Open in Gmail', on: { click: () => openExternal(gmailUrl(email.threadId || email.id)) } }, icon('external-link'))
      )
    )
  );
}

function render() {
  if (!window.omni) return;
  const list = document.getElementById('gm-list');
  if (!list) return;
  const pill = document.getElementById('gm-conn-pill');
  if (pill) {
    const acct = omni().accounts.gmail;
    pill.textContent = acct?.connected ? `Connected: ${acct.account?.email || 'Gmail'}` : 'Not connected — connect in Settings';
    pill.className = `pill ${acct?.connected ? 'pill-live' : 'pill-pending'}`;
  }
  document.getElementById('gm-stat-unread').textContent = String(emails.filter(e => e.unread).length);
  document.getElementById('gm-stat-hiring').textContent = String(emails.filter(e => HIRING_RE.test(`${e.subject} ${e.snippet}`)).length);
  document.getElementById('gm-stat-linkedin').textContent = String(emails.filter(e => /linkedin/i.test(e.from)).length);
  document.getElementById('gm-stat-sync').textContent = lastSync ? new Date(lastSync).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—';
  document.getElementById('gm-stat-sync-sub').textContent = loading ? 'Syncing…' : lastSync ? `${emails.length} emails in this view` : 'Not synced yet';

  if (!connected()) list.replaceChildren(empty('Connect Gmail in Settings → Connected Accounts to see your inbox here.'));
  else if (loading && !emails.length) list.replaceChildren(skeleton(5, 'Loading your inbox…'));
  else if (error) list.replaceChildren(empty(error));
  else if (!emails.length) list.replaceChildren(empty('No emails match this view.'));
  else list.replaceChildren(...[...emails].sort((a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0)).map(row));
}

function bind() {
  document.getElementById('btn-gm-compose').addEventListener('click', () => {
    if (connected()) composeEmail();
    else toast('Connect Gmail in Settings → Connected Accounts first.', 'error');
  });
  document.getElementById('gm-filters')?.addEventListener('click', e => {
    const btn = e.target.closest('.filter-pill');
    if (!btn) return;
    setActivePill(e.currentTarget, btn);
    document.getElementById('gm-search').value = '';
    load(btn.dataset.q);
  });
  document.getElementById('gm-search-form')?.addEventListener('submit', e => {
    e.preventDefault();
    const q = document.getElementById('gm-search').value.trim();
    if (!q) return;
    document.querySelectorAll('#gm-filters .filter-pill').forEach(b => b.classList.remove('active'));
    load(q);
  });
  document.getElementById('btn-gm-refresh')?.addEventListener('click', () => load(query).then(() => toast(error || 'Gmail refreshed', error ? 'error' : 'success')));
  document.querySelector('.nav-btn[data-tab="gmail"]')?.addEventListener('click', () => {
    if (!lastSync || Date.now() - new Date(lastSync).getTime() > 60000) load(query);
  });
}

module.exports = { bind, render, composeEmail, readEmail, onSyncAll: () => { if (connected()) load(query); } };
});
