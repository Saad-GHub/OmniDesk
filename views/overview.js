omniDefine('overview', function (module, require) {
// Home page additions: "Needs your attention" feed and the hiring-pipeline stage bar.
const { h, icon, brand, timeAgo, openExternal } = require('./shared');
const { upcomingInterviews, fmtTime } = require('./candidate');

const ws = () => window.omni.workspace;
const SHORT_LIST = 5;
let showAll = false;

function attentionItems() {
  const w = ws();
  const omni = window.omni;
  const items = [];
  const hiring = omni.can('candidates.manage'); // Employees see their own work, not hiring

  const tomorrow = Date.now() + 24 * 3600 * 1000;
  if (hiring) upcomingInterviews().filter(({ interview }) => new Date(interview.startsAt) < tomorrow).slice(0, 3).forEach(({ candidate, interview }) => items.push({
    app: 'linkedin', title: `Interview: ${candidate.name}`, sub: `${fmtTime(interview.startsAt)} · ${interview.kind}`,
    action: 'Open', run: () => window.omniViews.openCandidate(candidate.id)
  }));

  if (hiring) (w.candidates || []).filter(c => (c.stage || 'new') === 'new').slice(0, 4).forEach(c => items.push({
    app: 'linkedin', title: `Review applicant: ${c.name}`, sub: `${c.jobTitle || 'No job'} · ${timeAgo(c.receivedAt || c.createdAt)}`,
    action: 'Review', run: () => { omni.switchTab('linkedin'); window.omniViews.openCandidate(c.id); }
  }));

  (w.linkedinMessages || []).filter(m => m.status === 'pending').slice(0, 3).forEach(m => items.push({
    app: 'linkedin', title: `Reply to ${m.sender}`, sub: m.preview || 'LinkedIn message',
    action: 'Open', run: () => omni.switchTab('linkedin')
  }));

  (w.linkedinAlerts || []).filter(a => a.unread && ['invitation', 'activity'].includes(a.kind)).slice(0, 2).forEach(a => items.push({
    app: 'linkedin', title: a.title, sub: `${a.kind === 'invitation' ? 'LinkedIn invitation' : 'On LinkedIn'} · ${timeAgo(a.receivedAt)}`,
    action: 'Open', run: () => openExternal(a.kind === 'invitation' ? 'https://www.linkedin.com/mynetwork/invitation-manager/' : 'https://www.linkedin.com/notifications/')
  }));

  (w.clickupTasks || []).filter(t => t.status !== 'completed' && ['urgent', 'high'].includes(String(t.priority || '').toLowerCase())).slice(0, 3).forEach(t => items.push({
    app: 'clickup', title: `${{ urgent: 'Urgent', high: 'High priority' }[String(t.priority).toLowerCase()]}: ${t.title}`, sub: `${t.project} · ${t.assignees?.length ? t.assignees.join(', ') : 'Unassigned'}`,
    action: 'Open', run: () => window.omniViews.openTaskDetail(t.id)
  }));

  if (hiring) (w.hiredWorkers || []).filter(wk => (wk.checklist || []).some(s => !s.done)).slice(0, 3).forEach(wk => {
    const left = wk.checklist.filter(s => !s.done).length;
    items.push({
      app: 'slack', title: `Finish onboarding: ${wk.name}`, sub: `${left} checklist step${left > 1 ? 's' : ''} left · ${wk.slackChannel || 'not in Slack yet'}`,
      action: 'Checklist', run: () => document.getElementById('home-pipeline-log')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    });
  });

  if (hiring && (w.detectedCandidates || []).length) {
    items.push({
      app: 'gmail', title: `${w.detectedCandidates.length} hiring email${w.detectedCandidates.length > 1 ? 's' : ''} in Gmail`, sub: 'Applications and CVs sent outside LinkedIn',
      action: 'View', run: () => omni.switchTab('gmail')
    });
  }

  if (w.slackMissingChannelsScope) {
    items.push({ app: 'slack', title: 'Slack channels need permission', sub: 'Add channels:read to your Slack app and reconnect', action: 'Fix', run: () => omni.switchTab('profile') });
  }

  const missing = ['gmail', 'clickup', 'slack'].filter(p => !omni.accounts[p]?.connected);
  if (missing.length) {
    items.push({ app: missing[0], title: `Connect ${missing.map(p => ({ gmail: 'Gmail', clickup: 'ClickUp', slack: 'Slack' }[p])).join(', ')}`, sub: 'Settings → Connected Accounts', action: 'Connect', run: () => omni.switchTab('profile') });
  }
  return items;
}

function renderAttention() {
  const box = document.getElementById('home-attention-list');
  if (!box) return;
  const items = attentionItems();
  const count = document.getElementById('home-attention-count');
  if (count) {
    count.textContent = items.length ? `${items.length} item${items.length > 1 ? 's' : ''}` : 'All clear';
    count.className = `pill ${items.length ? 'pill-pending' : 'pill-live'}`;
  }
  if (!items.length) {
    box.replaceChildren(h('div', { class: 'all-clear' }, icon('party-popper'), h('strong', { text: 'All caught up' }), h('small', { text: window.omni.can('candidates.manage') ? 'No new applicants, messages or urgent tasks right now.' : 'No new LinkedIn chats or urgent tasks right now.' })));
    return;
  }
  const shown = showAll ? items : items.slice(0, SHORT_LIST);
  box.replaceChildren(...shown.map(item => h('div', { class: 'attention-row' },
    h('span', { class: 'attention-app' }, brand(item.app)),
    h('div', { class: 'sub-row-info' }, h('strong', { text: item.title }), h('small', { text: item.sub })),
    h('button', { class: 'btn-secondary btn-sm', text: item.action, on: { click: item.run } })
  )), ...(items.length > SHORT_LIST ? [h('button', {
    type: 'button', class: 'btn-text list-toggle', text: showAll ? 'Show fewer' : `Show ${items.length - SHORT_LIST} more`,
    on: { click: () => { showAll = !showAll; renderAttention(); } }
  })] : []));
}

function renderStageBar() {
  const bar = document.getElementById('home-stage-bar');
  if (!bar) return;
  const w = ws();
  const cands = w.candidates || [];
  const count = id => cands.filter(c => (c.stage || 'new') === id).length;
  const hires = w.hiredWorkers || [];
  const stages = [
    { label: 'New', value: count('new'), tone: 'blue' },
    { label: 'Shortlisted', value: count('shortlisted'), tone: 'blue' },
    { label: 'Interview', value: count('interview'), tone: 'violet' },
    { label: 'Offer', value: count('offer'), tone: 'violet' },
    { label: 'Hired', value: count('hired') + hires.filter(x => !cands.some(c => c.name === x.name)).length, tone: 'green' }
  ];
  const max = Math.max(1, ...stages.map(s => s.value));
  const onboarding = hires.filter(x => (x.checklist || []).some(step => !step.done)).length;
  const summary = document.getElementById('home-hire-summary');
  if (summary) {
    const fact = (glyph, text) => h('span', { class: 'hire-fact' }, icon(glyph, 'mini-icon'), h('span', { text }));
    summary.replaceChildren(
      fact('users', `${cands.filter(c => !['hired', 'rejected'].includes(c.stage || 'new')).length} in the pipeline`),
      fact('square-check-big', `${hires.filter(x => x.checklist?.find(s => s.label === 'Added to ClickUp')?.done).length} on ClickUp tasks`),
      fact('hash', `${hires.filter(x => x.slackChannel).length} in Slack`),
      fact('list-checks', `${onboarding} still onboarding`));
  }
  bar.replaceChildren(...stages.map(s => h('button', { class: `stage tone-${s.tone}`, title: `${s.label}: ${s.value}`, on: { click: () => window.omni.switchTab('linkedin') } },
    h('span', { class: 'stage-value', text: String(s.value) }),
    h('span', { class: 'stage-label', text: s.label }),
    h('span', { class: 'stage-meter' }, h('i', { style: `width:${Math.round((s.value / max) * 100)}%` }))
  )));
}

function bind() {
  document.getElementById('btn-home-open-board')?.addEventListener('click', () => window.omni.switchTab('linkedin'));
  document.querySelectorAll('.quick-action').forEach(btn => btn.addEventListener('click', () => {
    const action = btn.dataset.quick;
    if (action === 'candidate') { window.omni.switchTab('linkedin'); window.omniViews.openCandidate(null); }
    if (action === 'task') document.getElementById('btn-new-task')?.click();
    if (action === 'channel') document.getElementById('btn-new-channel')?.click();
    if (action === 'sync') document.getElementById('btn-sync-all')?.click();
  }));
}

function render() {
  if (!window.omni) return;
  renderAttention();
  renderStageBar();
}

module.exports = { bind, render };
});
