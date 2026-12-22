omniDefine('linkedin', function (module, require) {
// LinkedIn page: candidate Kanban, open roles, LinkedIn inbox & alerts.
// Data comes from LinkedIn notification emails in Gmail (handler: gmail-linkedin-feed),
// plus candidates and roles the user adds by hand.
const { friendlyError, h, icon, brand, avatar, timeAgo, toast, openExternal, empty, dropZone, draggable, setActivePill } = require('./shared');
const { STAGES, openCandidate, hire, fmtTime } = require('./candidate');

const ALERT_META = {
  invitation: { icon: 'user-plus', label: 'Invitation', url: 'https://www.linkedin.com/mynetwork/invitation-manager/' },
  profile: { icon: 'eye', label: 'Profile views', url: 'https://www.linkedin.com/me/profile-views/' },
  job: { icon: 'briefcase', label: 'Job alert', url: 'https://www.linkedin.com/jobs/' },
  activity: { icon: 'at-sign', label: 'Activity', url: 'https://www.linkedin.com/notifications/' },
  network: { icon: 'users', label: 'Network', url: 'https://www.linkedin.com/feed/' },
  news: { icon: 'newspaper', label: 'News', url: 'https://www.linkedin.com/feed/' },
  notification: { icon: 'bell', label: 'Notification', url: 'https://www.linkedin.com/notifications/' }
};

let jobFilter = 'all';
let alertKind = 'all';
let mailFilter = 'all';
const MAILS_SHOWN = 15;
let syncing = false;

const omni = () => window.omni;
const ws = () => window.omni.workspace;
const hiring = () => window.omni.can('candidates.manage');

function ensureLists() {
  const w = ws();
  w.candidates = w.candidates || [];
  w.linkedinAlerts = w.linkedinAlerts || [];
  w.linkedinJobs = w.linkedinJobs || [];
  w.linkedinMessages = w.linkedinMessages || [];
  w.linkedinMails = w.linkedinMails || [];
}

function slug(text) {
  return String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function ensureJob(title) {
  const clean = String(title || '').trim() || 'Open role';
  const existing = ws().linkedinJobs.find(j => j.title.toLowerCase() === clean.toLowerCase());
  if (existing) return existing;
  const job = { id: `job-${slug(clean)}-${Date.now().toString(36)}`, title: clean, department: 'LinkedIn', applicants: [], defaultProjectId: '', url: '', createdAt: new Date().toISOString(), source: 'linkedin-email' };
  ws().linkedinJobs.push(job);
  return job;
}

function projectLabel(id) {
  if (!id) return '';
  const w = ws();
  const proj = (w.clickupProjects || []).find(p => p.id === id);
  if (proj) return proj.name;
  const task = (w.clickupTasks || []).find(t => t.id === id);
  return task ? `${task.project} — ${task.title}` : '';
}

// ---------------------------------------------------------------- sync
function mergeFeed(feed) {
  ensureLists();
  const w = ws();
  const known = new Set(w.candidates.map(c => c.gmailId).filter(Boolean));
  const newApplicants = [];
  // Only people who hire turn applicant emails into candidates.
  for (const a of hiring() ? feed.applicants || [] : []) {
    if (known.has(a.gmailId)) continue;
    const dupe = w.candidates.find(c => c.name.toLowerCase() === a.name.toLowerCase() && (c.jobTitle || '').toLowerCase() === a.jobTitle.toLowerCase());
    if (dupe) continue;
    const job = ensureJob(a.jobTitle);
    const candidate = {
      id: `cand-${a.gmailId}`, name: a.name, email: '', profileUrl: '', jobId: job.id, jobTitle: job.title, stage: 'new',
      source: 'linkedin-email', gmailId: a.gmailId, threadId: a.threadId, subject: a.subject, snippet: a.snippet,
      receivedAt: a.receivedAt, notes: '', createdAt: new Date().toISOString()
    };
    w.candidates.unshift(candidate);
    newApplicants.push(candidate);
  }

  // Messages saved before the rules got stricter: drop those that turn out to be alerts.
  const alertIds = new Set((feed.alerts || []).map(a => `lim-${a.gmailId}`));
  const byId = new Map(w.linkedinMessages.filter(m => !alertIds.has(m.id) || m.replies?.length).map(m => [m.id, m]));
  let newMessages = 0;
  for (const m of feed.messages || []) {
    const id = `lim-${m.gmailId}`;
    if (byId.has(id)) continue;
    newMessages++;
    byId.set(id, {
      id, sender: m.name, role: 'LinkedIn message', preview: m.snippet.slice(0, 110) || m.subject, fullText: m.snippet || m.subject,
      time: fmtTime(m.receivedAt), receivedAt: m.receivedAt, status: 'pending', replies: [], threadId: m.threadId, source: 'linkedin-email'
    });
  }
  w.linkedinMessages = [...byId.values()]
    .sort((a, b) => (new Date(b.receivedAt || 0)) - (new Date(a.receivedAt || 0)))
    .slice(0, 50);

  const firstSync = !w.linkedinFeedSyncedAt;
  const knownAlerts = new Set(w.linkedinAlerts.map(a => a.id));
  w.linkedinAlerts = (feed.alerts || []).slice(0, 40).map(a => ({
    id: `lia-${a.gmailId}`, kind: a.kind, title: a.title, snippet: a.snippet, receivedAt: a.receivedAt, threadId: a.threadId, unread: a.unread
  }));
  const freshAlerts = firstSync ? [] : w.linkedinAlerts.filter(a => !knownAlerts.has(a.id) && ['invitation', 'activity'].includes(a.kind));

  // Every LinkedIn email (applicant emails only for people who hire), newest first.
  const mails = [...(hiring() ? feed.applicants || [] : []), ...(feed.messages || []), ...(feed.alerts || [])];
  w.linkedinMails = mails
    .map(m => ({ id: m.gmailId, threadId: m.threadId, from: m.from || '', labels: m.labels || [], subject: m.subject || m.title || '', snippet: m.snippet || '', receivedAt: m.receivedAt, unread: m.unread, kind: m.type === 'alert' ? m.kind : m.type }))
    .sort((a, b) => new Date(b.receivedAt || 0) - new Date(a.receivedAt || 0))
    .slice(0, 60);
  w.linkedinFeedSyncedAt = feed.syncedAt;
  w.linkedinFeedStats = { applicants: (feed.applicants || []).length, messages: (feed.messages || []).length, alerts: (feed.alerts || []).length, scanned: feed.scanned || 0 };

  if (newApplicants.length === 1) omni().addNotification('linkedin', `New applicant: ${newApplicants[0].name}`, newApplicants[0].jobTitle);
  else if (newApplicants.length > 1) omni().addNotification('linkedin', `${newApplicants.length} new applicants`, 'Added to the New column of your pipeline');
  if (newMessages) omni().addNotification('linkedin', `${newMessages} new LinkedIn message${newMessages > 1 ? 's' : ''}`, 'From your LinkedIn notification emails');
  const invites = freshAlerts.filter(a => a.kind === 'invitation');
  if (invites.length) omni().addNotification('linkedin', invites.length === 1 ? invites[0].title : `${invites.length} new LinkedIn invitations`, 'Open LinkedIn to accept or ignore');
  const activity = freshAlerts.filter(a => a.kind === 'activity');
  if (activity.length) omni().addNotification('linkedin', activity.length === 1 ? activity[0].title : `${activity.length} new mentions and comments on LinkedIn`, 'From your LinkedIn emails');
  return { newApplicants: newApplicants.length, newMessages };
}

async function syncFeed(showToast = false) {
  if (syncing || !omni()?.accounts.gmail?.connected) {
    if (showToast && !omni()?.accounts.gmail?.connected) toast('Connect Gmail first — LinkedIn data is read from its notification emails.', 'error');
    return;
  }
  syncing = true;
  const btn = document.getElementById('btn-li-sync-feed');
  btn?.classList.add('is-loading');
  try {
    const feed = await omni().invoke('gmail-linkedin-feed', { days: 60 });
    const result = mergeFeed(feed);
    ws().linkedinFeedError = '';
    omni().saveWorkspace();
    omni().renderAll();
    if (showToast) toast(hiring() ? `LinkedIn synced: ${result.newApplicants} new applicants, ${result.newMessages} new messages` : `LinkedIn synced: ${result.newMessages} new messages`, 'success');
  } catch (error) {
    ws().linkedinFeedError = friendlyError(error);
    omni().renderAll();
    if (showToast) toast(friendlyError(error) || 'LinkedIn email sync failed.', 'error');
  } finally {
    syncing = false;
    btn?.classList.remove('is-loading');
  }
}

// ---------------------------------------------------------------- kanban
function moveCandidate(id, stage) {
  const candidate = ws().candidates.find(c => c.id === id);
  if (!candidate || candidate.stage === stage) return;
  if (stage === 'hired') {
    hire(candidate);
    return;
  }
  candidate.stage = stage;
  candidate.updatedAt = new Date().toISOString();
  omni().saveWorkspace();
  omni().renderAll();
}

const nextInterview = c => (c.interviews || [])
  .filter(i => i.status === 'scheduled' && new Date(i.startsAt) > new Date())
  .map(i => i.startsAt).sort()[0];

function candidateCard(c) {
  const card = h('article', { class: 'kanban-card', role: 'button', tabindex: '0', on: { click: () => openCandidate(c.id) } },
    h('div', { class: 'kanban-card-head' },
      avatar(c.name),
      h('div', { class: 'kanban-card-title' },
        h('strong', { text: c.name }),
        h('small', { text: c.jobTitle || 'No job' })
      )
    ),
    h('div', { class: 'kanban-card-meta' },
      h('span', { class: 'meta-chip' }, icon(c.source === 'linkedin-email' ? 'mail' : 'user-round-pen', 'mini-icon'), c.source === 'linkedin-email' ? 'LinkedIn email' : 'Added manually'),
      c.rating ? h('span', { class: 'meta-chip', title: `Rated ${c.rating} out of 5` }, icon('star', 'mini-icon'), String(c.rating)) : null,
      c.notes || c.noteLog?.length ? h('span', { class: 'meta-chip', title: 'Has notes' }, icon('notebook-pen', 'mini-icon')) : null,
      c.resume ? h('span', { class: 'meta-chip', title: 'Has a resume' }, icon('paperclip', 'mini-icon')) : null,
      nextInterview(c) ? h('span', { class: 'meta-chip', title: 'Next interview' }, icon('calendar-clock', 'mini-icon'), fmtTime(nextInterview(c))) : null,
      h('span', { class: 'meta-time', text: timeAgo(c.receivedAt || c.createdAt) })
    ),
    c.stage === 'hired' && c.hiredFor ? h('div', { class: 'kanban-card-foot' }, icon('check-circle-2', 'mini-icon'), `Onboarded to ${c.hiredFor}`) : null
  );
  draggable(card, c.id);
  return card;
}

function renderKanban() {
  const board = document.getElementById('li-kanban');
  if (!board) return;
  const list = ws().candidates.filter(c => jobFilter === 'all' || c.jobId === jobFilter);
  board.replaceChildren(...STAGES.map(stage => {
    const items = list.filter(c => (c.stage || 'new') === stage.id);
    const body = h('div', { class: 'kanban-col-body' }, items.length ? items.map(candidateCard) : h('div', { class: 'kanban-empty', text: stage.id === 'hired' ? 'Drop here to onboard' : 'Drop here' }));
    const col = h('section', { class: `kanban-col stage-${stage.id}` },
      h('header', { class: 'kanban-col-head' }, icon(stage.icon, 'mini-icon'), h('span', { text: stage.label }), h('b', { text: String(items.length) })),
      body
    );
    dropZone(col, id => moveCandidate(id, stage.id));
    return col;
  }));

  const select = document.getElementById('li-job-filter');
  if (select) {
    const jobs = ws().linkedinJobs;
    select.replaceChildren(h('option', { value: 'all', text: `All roles (${ws().candidates.length})` }),
      ...jobs.map(j => h('option', { value: j.id, text: `${j.title} (${ws().candidates.filter(c => c.jobId === j.id).length})` })));
    if (jobFilter !== 'all' && !jobs.some(j => j.id === jobFilter)) jobFilter = 'all';
    select.value = jobFilter;
  }

  const meta = document.getElementById('li-feed-meta');
  if (meta) {
    const gmail = omni().accounts.gmail?.connected;
    const stats = ws().linkedinFeedStats;
    meta.textContent = ws().linkedinFeedError && gmail
      ? ws().linkedinFeedError
      : !gmail
      ? 'Connect Gmail in Settings → Connected Accounts — applicants are read from LinkedIn’s notification emails.'
      : ws().linkedinFeedSyncedAt
        ? `Synced ${timeAgo(ws().linkedinFeedSyncedAt)} · ${stats?.scanned ?? 0} LinkedIn emails scanned · drag a card to move it, drop on Hired to onboard`
        : 'Not synced yet — click "Sync LinkedIn emails".';
  }
}

// ---------------------------------------------------------------- jobs
function renderJobs() {
  const box = document.getElementById('li-jobs-list');
  if (!box) return;
  const jobs = ws().linkedinJobs;
  if (!hiring()) {
    // Employees see the company's open jobs to share them; nothing about candidates.
    box.replaceChildren(...(jobs.length ? jobs.map(job => h('div', { class: 'sub-row job-row' },
      h('div', { class: 'job-icon' }, icon('briefcase-business')),
      h('div', { class: 'sub-row-info' }, h('strong', { text: job.title }), h('small', { text: [job.department, job.createdAt ? `Open since ${new Date(job.createdAt).toLocaleDateString()}` : ''].filter(Boolean).join(' · ') })),
      h('div', { class: 'sub-row-actions' },
        h('button', { class: 'btn-text btn-sm', text: 'Copy to share', title: 'Copy a short note about this job to send to someone', on: { click: () => shareJob(job) } }),
        job.url ? h('button', { class: 'btn-text btn-sm', text: 'View post', on: { click: () => openExternal(job.url) } }) : null)
    )) : [empty('No open jobs at the moment. Jobs your managers add show up here.')]));
    return;
  }
  if (!jobs.length) {
    box.replaceChildren(empty('No open roles yet. Click "New job", or sync LinkedIn emails — roles from applicant emails are added automatically.'));
    return;
  }
  box.replaceChildren(...jobs.map(job => {
    const cands = ws().candidates.filter(c => c.jobId === job.id);
    const active = cands.filter(c => !['hired', 'rejected'].includes(c.stage)).length;
    const hired = cands.filter(c => c.stage === 'hired').length;
    const proj = projectLabel(job.defaultProjectId);
    return h('div', { class: 'sub-row job-row' },
      h('div', { class: 'job-icon' }, icon('briefcase-business')),
      h('div', { class: 'sub-row-info' },
        h('strong', { text: job.title }),
        h('small', { text: [job.department, proj ? `ClickUp: ${proj}` : 'No ClickUp project set'].filter(Boolean).join(' · ') })
      ),
      h('div', { class: 'sub-row-actions' },
        omni().makePill(`${active} active`, active ? 'pill-in-progress' : ''),
        hired ? omni().makePill(`${hired} hired`, 'pill-hired') : null,
        h('button', { class: 'btn-text btn-sm', text: 'Candidates', on: { click: () => { jobFilter = job.id; renderKanban(); document.getElementById('li-kanban')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); } } }),
        job.url ? h('button', { class: 'btn-text btn-sm', text: 'Post', title: 'Open the LinkedIn job post', on: { click: () => openExternal(job.url) } }) : null
      )
    );
  }));
}

async function shareJob(job) {
  const text = `We're hiring: ${job.title}${job.department ? ` (${job.department})` : ''}.${job.url ? ` Apply here: ${job.url}` : ' Send me your CV if you are interested.'}`;
  try {
    await navigator.clipboard.writeText(text);
    toast('Copied. Paste it in a LinkedIn message or post.', 'success');
  } catch { toast('Could not copy to the clipboard.', 'error'); }
}

// ---------------------------------------------------------------- profile
function renderProfile() {
  const who = document.getElementById('li-profile-who');
  if (!who) return;
  const li = omni().accounts.linkedin;
  const gmail = omni().accounts.gmail?.connected;
  const name = li?.connected ? li.account?.name || li.account?.email || 'LinkedIn member' : '';
  const goSettings = h('button', { class: 'btn-text btn-sm', text: 'Open settings', on: { click: () => omni().switchTab('profile') } });
  who.replaceChildren(...[
    li?.connected ? avatar(name, 'lg') : h('div', { class: 'job-icon' }, brand('linkedin')),
    h('div', { class: 'sub-row-info' },
      h('strong', { text: li?.connected ? name : 'Your LinkedIn' }),
      h('small', { text: li?.connected ? li.account?.email || 'Your LinkedIn account' : 'Connect LinkedIn in Settings to show your name here.' }),
      h('small', { class: gmail ? 'li-profile-ok' : 'li-profile-warn', text: gmail ? 'Chats, notifications and mails come from LinkedIn\'s emails in your Gmail.' : 'Connect Gmail in Settings: OmniDesk reads your LinkedIn chats and notifications from LinkedIn\'s emails.' })
    ),
    !li?.connected || !gmail ? goSettings : null
  ].filter(Boolean));
}

// ---------------------------------------------------------------- mails
const MAIL_KIND = { message: 'Chat', applicant: 'Applicant', invitation: 'Invitation', activity: 'Activity', profile: 'Profile views', job: 'Job alert', network: 'Network', news: 'News', notification: 'Notification' };

async function readMail(mail) {
  try {
    await require('./gmail').readEmail({ id: mail.id, threadId: mail.threadId, from: mail.from || 'LinkedIn', subject: mail.subject, snippet: mail.snippet, date: mail.receivedAt, unread: mail.unread, labels: mail.labels });
  } catch (error) { toast(friendlyError(error), 'error'); }
  if (mail.unread) {
    mail.unread = false;
    omni().saveWorkspace();
    renderMails();
  }
}

function renderMails() {
  const box = document.getElementById('li-mails-list');
  if (!box) return;
  const all = ws().linkedinMails;
  const unread = all.filter(m => m.unread).length;
  const sub = document.getElementById('li-mails-sub');
  if (sub) sub.textContent = all.length ? `${all.length} from the last 60 days · ${unread} unread` : 'Every email LinkedIn sent you';
  const mails = all.filter(m => mailFilter === 'all' || m.unread);
  if (!mails.length) {
    box.replaceChildren(empty(!omni().accounts.gmail?.connected ? 'Connect Gmail to see your LinkedIn mails.' : all.length ? 'No unread LinkedIn mails.' : 'No LinkedIn mails yet. Click "Sync LinkedIn emails" or wait for the next sync.'));
    return;
  }
  box.replaceChildren(...mails.slice(0, MAILS_SHOWN).map(m => h('div', { class: `notif-item clickable-row${m.unread ? ' unread' : ''}`, role: 'button', tabindex: '0', on: { click: () => readMail(m), keydown: e => { if (e.key === 'Enter') readMail(m); } } },
    h('div', { class: 'alert-icon' }, icon(m.unread ? 'mail' : 'mail-open')),
    h('div', { class: 'notif-item-copy' }, h('strong', { text: m.subject || '(no subject)' }), h('small', { text: `${MAIL_KIND[m.kind] || 'LinkedIn'} · ${timeAgo(m.receivedAt)}` }))
  )));
}

// ---------------------------------------------------------------- alerts
function renderAlerts() {
  const box = document.getElementById('li-alerts-list');
  if (!box) return;
  const alerts = ws().linkedinAlerts.filter(a => alertKind === 'all' || a.kind === alertKind);
  if (!alerts.length) {
    box.replaceChildren(empty(omni().accounts.gmail?.connected ? 'No LinkedIn alerts in this filter yet.' : 'Connect Gmail to see LinkedIn alerts.'));
    return;
  }
  box.replaceChildren(...alerts.slice(0, 12).map(a => {
    const meta = ALERT_META[a.kind] || ALERT_META.notification;
    return h('div', { class: `notif-item${a.unread ? ' unread' : ''}` },
      h('div', { class: 'alert-icon' }, icon(meta.icon)),
      h('div', { class: 'notif-item-copy' }, h('strong', { text: a.title }), h('small', { text: `${meta.label} · ${timeAgo(a.receivedAt)}` })),
      h('div', { class: 'sub-row-actions' }, h('button', { class: 'btn-text btn-sm', text: 'Open', on: { click: () => openExternal(meta.url) } }))
    );
  }));
}

// ---------------------------------------------------------------- job modal
function openJobModal() {
  const select = document.getElementById('job-project');
  const w = ws();
  select.replaceChildren(h('option', { value: '', text: 'Choose later' }),
    ...(w.clickupProjects || []).map(p => h('option', { value: p.id, text: `[Project] ${p.space ? `${p.space} / ` : ''}${p.name}` })),
    ...(w.clickupTasks || []).map(t => h('option', { value: t.id, text: `[Task] ${t.project} — ${t.title}` })));
  document.getElementById('job-form').reset();
  document.getElementById('job-modal').hidden = false;
  document.getElementById('job-title').focus();
}

function saveJob(e) {
  e.preventDefault();
  const title = document.getElementById('job-title').value.trim();
  if (!title) return;
  ensureLists();
  const job = ensureJob(title);
  job.department = document.getElementById('job-department').value.trim() || job.department || 'General';
  job.defaultProjectId = document.getElementById('job-project').value || job.defaultProjectId || '';
  job.url = document.getElementById('job-url').value.trim() || job.url || '';
  job.source = job.source === 'linkedin-email' ? 'linkedin-email' : 'manual';
  document.getElementById('job-modal').hidden = true;
  omni().addNotification('linkedin', `Open role: ${job.title}`, job.department);
  omni().saveWorkspace();
  omni().renderAll();
}

// ---------------------------------------------------------------- lifecycle
function bind() {
  document.getElementById('btn-li-sync-feed')?.addEventListener('click', () => syncFeed(true));
  document.getElementById('btn-li-add-candidate')?.addEventListener('click', () => openCandidate(null, { jobId: jobFilter !== 'all' ? jobFilter : '' }));
  document.getElementById('btn-li-new-job')?.addEventListener('click', openJobModal);
  document.getElementById('li-job-filter')?.addEventListener('change', e => { jobFilter = e.target.value; renderKanban(); });
  document.getElementById('li-alert-filters')?.addEventListener('click', e => {
    const btn = e.target.closest('.filter-pill');
    if (!btn) return;
    alertKind = btn.dataset.kind;
    setActivePill(e.currentTarget, btn);
    renderAlerts();
  });
  document.getElementById('job-form')?.addEventListener('submit', saveJob);
  document.getElementById('li-mail-filters')?.addEventListener('click', e => {
    const btn = e.target.closest('.filter-pill');
    if (!btn) return;
    mailFilter = btn.dataset.mails;
    setActivePill(e.currentTarget, btn);
    renderMails();
  });
  document.querySelectorAll('[data-li-open]').forEach(btn => btn.addEventListener('click', () => openExternal(btn.dataset.liOpen)));
}

function render() {
  if (!window.omni) return;
  ensureLists();
  renderKanban();
  renderJobs();
  renderAlerts();
  renderMails();
  renderProfile();
}

module.exports = { bind, render, onSyncAll: () => syncFeed(false) };
});
