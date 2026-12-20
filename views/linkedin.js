omniDefine('linkedin', function (module, require) {
// LinkedIn page: candidate Kanban, open roles, LinkedIn inbox & alerts.
// Data comes from LinkedIn notification emails in Gmail (handler: gmail-linkedin-feed),
// plus candidates and roles the user adds by hand.
const { friendlyError, h, icon, avatar, timeAgo, toast, openExternal, gmailUrl, empty, dropZone, draggable, setActivePill } = require('./shared');

const STAGES = [
  { id: 'new', label: 'New', icon: 'inbox' },
  { id: 'shortlisted', label: 'Shortlisted', icon: 'star' },
  { id: 'interview', label: 'Interview', icon: 'calendar-clock' },
  { id: 'offer', label: 'Offer', icon: 'file-signature' },
  { id: 'hired', label: 'Hired', icon: 'party-popper' },
  { id: 'rejected', label: 'Rejected', icon: 'circle-x' }
];

const ALERT_META = {
  invitation: { icon: 'user-plus', label: 'Invitation', url: 'https://www.linkedin.com/mynetwork/invitation-manager/' },
  profile: { icon: 'eye', label: 'Profile views', url: 'https://www.linkedin.com/me/profile-views/' },
  job: { icon: 'briefcase', label: 'Job alert', url: 'https://www.linkedin.com/jobs/' },
  network: { icon: 'users', label: 'Network', url: 'https://www.linkedin.com/feed/' },
  notification: { icon: 'bell', label: 'Notification', url: 'https://www.linkedin.com/notifications/' }
};

let jobFilter = 'all';
let alertKind = 'all';
let syncing = false;
let editingId = null;

const omni = () => window.omni;
const ws = () => window.omni.workspace;

function ensureLists() {
  const w = ws();
  w.candidates = w.candidates || [];
  w.linkedinAlerts = w.linkedinAlerts || [];
  w.linkedinJobs = w.linkedinJobs || [];
  w.linkedinMessages = w.linkedinMessages || [];
}

function slug(text) {
  return String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function findJob(id) {
  return ws().linkedinJobs.find(j => j.id === id);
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

function fmtTime(value) {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

// ---------------------------------------------------------------- sync
function mergeFeed(feed) {
  ensureLists();
  const w = ws();
  const known = new Set(w.candidates.map(c => c.gmailId).filter(Boolean));
  const newApplicants = [];
  for (const a of feed.applicants || []) {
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

  const byId = new Map(w.linkedinMessages.map(m => [m.id, m]));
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

  w.linkedinAlerts = (feed.alerts || []).slice(0, 40).map(a => ({
    id: `lia-${a.gmailId}`, kind: a.kind, title: a.title, snippet: a.snippet, receivedAt: a.receivedAt, threadId: a.threadId, unread: a.unread
  }));
  w.linkedinFeedSyncedAt = feed.syncedAt;
  w.linkedinFeedStats = { applicants: (feed.applicants || []).length, messages: (feed.messages || []).length, alerts: (feed.alerts || []).length, scanned: feed.scanned || 0 };

  if (newApplicants.length === 1) omni().addNotification('linkedin', `New applicant: ${newApplicants[0].name}`, newApplicants[0].jobTitle);
  else if (newApplicants.length > 1) omni().addNotification('linkedin', `${newApplicants.length} new applicants`, 'Added to the New column of your pipeline');
  if (newMessages) omni().addNotification('linkedin', `${newMessages} new LinkedIn message${newMessages > 1 ? 's' : ''}`, 'From your LinkedIn notification emails');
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
    if (showToast) toast(`LinkedIn synced: ${result.newApplicants} new applicants, ${result.newMessages} new messages`, 'success');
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

function hire(candidate) {
  if (omni().role !== 'Admin') {
    toast('Only admins can run the hiring pipeline.', 'error');
    return;
  }
  const job = findJob(candidate.jobId);
  document.getElementById('candidate-modal').hidden = true;
  omni().openPipelineModal({
    name: candidate.name,
    email: candidate.email,
    role: candidate.jobTitle || job?.title || '',
    taskId: job?.defaultProjectId || '',
    source: { type: 'candidate', candidateId: candidate.id }
  });
}

function candidateCard(c) {
  const card = h('article', { class: 'kanban-card', on: { click: () => openCandidate(c.id) } },
    h('div', { class: 'kanban-card-head' },
      avatar(c.name),
      h('div', { class: 'kanban-card-title' },
        h('strong', { text: c.name }),
        h('small', { text: c.jobTitle || 'No job' })
      )
    ),
    h('div', { class: 'kanban-card-meta' },
      h('span', { class: 'meta-chip' }, icon(c.source === 'linkedin-email' ? 'mail' : 'user-round-pen', 'mini-icon'), c.source === 'linkedin-email' ? 'LinkedIn email' : 'Added manually'),
      c.notes ? h('span', { class: 'meta-chip', title: 'Has notes' }, icon('notebook-pen', 'mini-icon')) : null,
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
      ? 'Connect Gmail in Profile → Connected Accounts — applicants are read from LinkedIn’s notification emails.'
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

// ---------------------------------------------------------------- candidate modal
function fillJobSelect(select, selected) {
  const jobs = ws().linkedinJobs;
  select.replaceChildren(h('option', { value: '', text: 'No job' }), ...jobs.map(j => h('option', { value: j.id, text: j.title })));
  select.value = selected || '';
}

function openCandidate(id, prefill = {}) {
  ensureLists();
  const c = id ? ws().candidates.find(x => x.id === id) : null;
  editingId = c?.id || null;
  document.getElementById('cand-modal-title').textContent = c ? c.name : 'Add candidate';
  document.getElementById('cand-name').value = c?.name || prefill.name || '';
  document.getElementById('cand-email').value = c?.email || prefill.email || '';
  document.getElementById('cand-profile').value = c?.profileUrl || '';
  document.getElementById('cand-notes').value = c?.notes || prefill.notes || '';
  fillJobSelect(document.getElementById('cand-job'), c?.jobId || prefill.jobId || (jobFilter !== 'all' ? jobFilter : ''));
  const stage = document.getElementById('cand-stage');
  stage.replaceChildren(...STAGES.filter(s => s.id !== 'hired' || c?.stage === 'hired').map(s => h('option', { value: s.id, text: s.label })));
  stage.value = c?.stage || 'new';

  const source = document.getElementById('cand-source');
  const threadId = c?.threadId || prefill.threadId;
  source.hidden = !(c?.snippet || prefill.snippet);
  if (!source.hidden) {
    document.getElementById('cand-source-subject').textContent = c?.subject || prefill.subject || 'LinkedIn email';
    document.getElementById('cand-source-snippet').textContent = c?.snippet || prefill.snippet || '';
    document.getElementById('cand-source-date').textContent = fmtTime(c?.receivedAt || prefill.receivedAt);
    document.getElementById('cand-open-email').onclick = () => threadId && openExternal(gmailUrl(threadId));
  }
  document.getElementById('cand-delete').hidden = !c;
  document.getElementById('cand-hire').hidden = !c || c.stage === 'hired' || omni().role !== 'Admin';
  document.getElementById('candidate-modal').hidden = false;
  document.getElementById('cand-name').focus();
}

function saveCandidate(e) {
  e.preventDefault();
  const name = document.getElementById('cand-name').value.trim();
  if (!name) return;
  const jobId = document.getElementById('cand-job').value;
  const job = findJob(jobId);
  const data = {
    name,
    email: document.getElementById('cand-email').value.trim(),
    profileUrl: document.getElementById('cand-profile').value.trim(),
    notes: document.getElementById('cand-notes').value.trim(),
    jobId: job?.id || '',
    jobTitle: job?.title || '',
    stage: document.getElementById('cand-stage').value || 'new',
    updatedAt: new Date().toISOString()
  };
  if (editingId) {
    Object.assign(ws().candidates.find(c => c.id === editingId) || {}, data);
  } else {
    ws().candidates.unshift({ id: `cand-${Date.now().toString(36)}`, source: 'manual', createdAt: new Date().toISOString(), ...data });
    omni().addNotification('linkedin', `Candidate added: ${name}`, data.jobTitle || 'No job');
  }
  document.getElementById('candidate-modal').hidden = true;
  omni().saveWorkspace();
  omni().renderAll();
}

async function deleteCandidate() {
  if (!editingId) return;
  const id = editingId;
  const c = ws().candidates.find(x => x.id === id);
  if (!c || !window.confirm(`Remove ${c.name} from the pipeline?`)) return;
  document.getElementById('candidate-modal').hidden = true;
  // Fold the card away first, then let the column close the gap on re-render.
  const card = document.querySelector(`.kanban-card[data-drag-id="${CSS.escape(id)}"]`);
  await window.omniMotion?.collapseOut(card);
  ws().candidates = ws().candidates.filter(x => x.id !== id);
  omni().saveWorkspace();
  omni().renderAll();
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
  document.getElementById('btn-li-add-candidate')?.addEventListener('click', () => openCandidate(null));
  document.getElementById('btn-li-new-job')?.addEventListener('click', openJobModal);
  document.getElementById('li-job-filter')?.addEventListener('change', e => { jobFilter = e.target.value; renderKanban(); });
  document.getElementById('li-alert-filters')?.addEventListener('click', e => {
    const btn = e.target.closest('.filter-pill');
    if (!btn) return;
    alertKind = btn.dataset.kind;
    setActivePill(e.currentTarget, btn);
    renderAlerts();
  });
  document.getElementById('candidate-form')?.addEventListener('submit', saveCandidate);
  document.getElementById('cand-delete')?.addEventListener('click', deleteCandidate);
  document.getElementById('cand-hire')?.addEventListener('click', () => {
    const c = ws().candidates.find(x => x.id === editingId);
    if (c) hire(c);
  });
  document.getElementById('job-form')?.addEventListener('submit', saveJob);
}

function render() {
  if (!window.omni) return;
  ensureLists();
  renderKanban();
  renderJobs();
  renderAlerts();
}

function onReady() {
  syncFeed(false);
  setInterval(() => syncFeed(false), 5 * 60 * 1000);
}

module.exports = { bind, render, onReady, onSyncAll: () => syncFeed(false), openCandidate, STAGES };
});
