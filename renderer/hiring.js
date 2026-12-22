omniDefine('hiring', function (module, require) {
// Hire someone, in four steps: 1 the candidate (email and LinkedIn are checked), 2 the ClickUp task
// they were hired for, 3 the Slack channel and a welcome email, 4 review. Nothing changes before
// the admin confirms the review.
const app = require('./app');
const sync = require('./sync');
const { h, icon, brand, toast } = require('./shared');
const candidateCheck = require('./candidate-check');

const el = id => document.getElementById(id);
const modal = el('pipeline-modal');
let source = null; // where the hire came from: a candidate or a LinkedIn message
let request = null; // what the preview was made for
let previewRun = 0;
let page = 1;

const live = id => String(id || '').startsWith('sl-') || String(id || '').startsWith('cu-');

const checks = candidateCheck.attach({
  email: el('pipe-candidate-email'), emailBox: el('pipe-email-check'),
  linkedin: el('pipe-candidate-linkedin'), linkedinBox: el('pipe-linkedin-check'),
  // The person being hired is not "a second copy" of themselves.
  otherCandidates: () => app.workspace.candidates.filter(c => !(source?.type === 'candidate' && c.id === source.candidateId))
});
let checked = null; // the result of the step 1 checks

// ---------------------------------------------------------------- steps
function showStage(stage) {
  el('pipeline-form').hidden = stage !== 'form';
  el('pipeline-preview').hidden = stage !== 'preview';
  el('pipeline-result').hidden = stage !== 'result';
  el('pipe-steps').hidden = stage === 'result';
  markSteps(stage === 'form' ? page : 4);
}

function markSteps(current) {
  el('pipe-steps').querySelectorAll('li').forEach(li => {
    const n = Number(li.dataset.step);
    li.classList.toggle('is-current', n === current);
    li.classList.toggle('is-done', n < current);
  });
}

function showPage(n) {
  page = n;
  document.querySelectorAll('#pipeline-form .wizard-page').forEach(p => { p.hidden = Number(p.dataset.page) !== n; });
  el('pipe-step-back').hidden = n === 1;
  el('pipe-review').textContent = n === 3 ? 'Review steps' : 'Next';
  showStage('form');
  const first = { 1: 'pipe-candidate-name', 2: 'pipe-task-search', 3: 'pipe-channel-search' }[n];
  setTimeout(() => el(first)?.focus(), 0);
}

// ---------------------------------------------------------------- pick lists
/** A searchable list of choices; the chosen value goes in a hidden input. */
function pickList(listEl, hidden, searchEl, onPick) {
  let items = [];
  const render = () => {
    const q = searchEl.value.trim().toLowerCase();
    const shown = items.filter(i => !q || `${i.title} ${i.sub}`.toLowerCase().includes(q));
    let group = null;
    const rows = [];
    for (const item of shown) {
      if (item.group !== group) { group = item.group; if (group) rows.push(h('div', { class: 'pick-group', text: group })); }
      const on = hidden.value === item.value;
      rows.push(h('button', {
        type: 'button', class: `pick-row${on ? ' is-picked' : ''}`, role: 'option', 'aria-selected': String(on),
        on: { click: () => { hidden.value = item.value; render(); onPick?.(item); } }
      }, icon(on ? 'circle-check' : item.icon || 'circle', 'mini-icon'),
      h('span', { class: 'pick-row-text' }, h('strong', { text: item.title }), item.sub ? h('small', { text: item.sub }) : null),
      item.tag ? h('span', { class: 'pick-tag', text: item.tag }) : null));
    }
    listEl.replaceChildren(...(rows.length ? rows : [h('div', { class: 'pick-empty', text: items.length ? 'Nothing matches your search.' : listEl.dataset.empty || 'Nothing to choose yet.' })]));
  };
  searchEl.addEventListener('input', render);
  return {
    set(next, value) { items = next; hidden.value = value && items.some(i => i.value === value) ? value : ''; searchEl.value = ''; render(); },
    pick(value) { if (items.some(i => i.value === value)) { hidden.value = value; render(); } },
    render
  };
}

const taskPicker = pickList(el('pipe-task-list'), el('pipe-clickup-task'), el('pipe-task-search'), () => suggestChannel());
const channelPicker = pickList(el('pipe-channel-list'), el('pipe-slack-channel'), el('pipe-channel-search'));

function fillTargets(selectedId) {
  const { clickupProjects, clickupTasks } = app.workspace;
  el('pipe-task-list').dataset.empty = 'No ClickUp tasks yet. Sync ClickUp or create a task first.';
  const tasks = clickupTasks.filter(t => t.status !== 'completed').map(t => ({
    value: t.id, group: 'Tasks', icon: 'square-check-big', title: t.title,
    sub: [t.project, t.assignees?.length ? t.assignees.join(', ') : 'No one yet', live(t.id) ? '' : 'only in OmniDesk'].filter(Boolean).join(' · ')
  }));
  const lists = clickupProjects.map(p => ({
    value: p.id, group: 'Or start a new onboarding task in a list', icon: 'list-plus', title: p.name, sub: [p.workspace, p.space].filter(Boolean).join(' / ')
  }));
  taskPicker.set([...tasks, ...lists], selectedId);
}

function fillChannels() {
  const channels = app.workspace.slackChannels;
  el('pipe-channel-list').dataset.empty = 'No Slack channels yet. Sync Slack first.';
  el('pipe-add-slack').checked = channels.length > 0;
  el('pipe-add-slack').disabled = channels.length === 0;
  el('pipe-slack-channel-wrap').hidden = channels.length === 0;
}

/** The channel for the chosen task: the one used for it before, else one with a matching name. */
function suggestChannel() {
  const w = app.workspace;
  const taskId = el('pipe-clickup-task').value;
  const remembered = (w.taskChannels || {})[taskId];
  const task = w.clickupTasks.find(t => t.id === taskId);
  const byName = task && w.slackChannels.find(c => c.name === task.slackChannel);
  const chosen = w.slackChannels.find(c => c.id === remembered) || byName;
  channelPicker.set(w.slackChannels.map(c => ({
    value: c.id, icon: 'hash', title: c.name.replace(/^#/, ''),
    sub: [c.members?.length ? `${c.members.length} members` : '', live(c.id) ? '' : 'only in OmniDesk', c.isPrivate ? 'private' : ''].filter(Boolean).join(' · '),
    tag: c.id === remembered ? 'Used for this task before' : c === byName ? 'Matches the task' : ''
  })).sort((a, b) => Boolean(b.tag) - Boolean(a.tag)), chosen?.id || el('pipe-slack-channel').value);
}

// ---------------------------------------------------------------- open
function open(prefill = {}) {
  if (!app.can('hiring.run')) return;
  source = prefill.source || null;
  const candidate = source?.type === 'candidate' ? app.workspace.candidates.find(c => c.id === source.candidateId) : null;
  el('pipeline-form').reset();
  el('pipe-clickup-task').value = ''; // hidden inputs keep their value through reset()
  el('pipe-slack-channel').value = '';
  el('pipe-candidate-name').value = prefill.name || '';
  el('pipe-candidate-email').value = prefill.email || '';
  el('pipe-candidate-role').value = prefill.role || '';
  el('pipe-candidate-linkedin').value = prefill.linkedin || candidate?.profileUrl || '';
  checks.reset(candidate?.linkedinConfirmed ? candidate.profileUrl : '');
  checked = null;
  if (el('pipe-candidate-email').value) el('pipe-candidate-email').dispatchEvent(new Event('change'));
  if (el('pipe-candidate-linkedin').value) el('pipe-candidate-linkedin').dispatchEvent(new Event('change'));
  fillTargets(prefill.taskId);
  fillChannels();
  suggestChannel();
  const gmail = Boolean(app.accounts.gmail?.connected);
  el('pipe-welcome-row').hidden = !gmail;
  el('pipe-welcome').checked = gmail;
  el('pipe-welcome-note-wrap').hidden = !gmail;
  el('pipe-invite-clickup').checked = false; // never invite anyone unless asked to
  el('pipe-clickup-checklist').checked = false;
  modal.hidden = false;
  showPage(1);
}

// ---------------------------------------------------------------- next / back
async function next() {
  if (page === 1) {
    const name = el('pipe-candidate-name');
    const role = el('pipe-candidate-role');
    if (!name.value.trim()) { name.focus(); toast('Enter their name.', 'error'); return; }
    if (!role.value.trim()) { role.focus(); toast('Enter the job title.', 'error'); return; }
    const button = el('pipe-review');
    button.disabled = true;
    button.textContent = 'Checking…';
    try { checked = await checks.verify(); } finally { button.disabled = false; button.textContent = 'Next'; }
    if (!checked.ok) { toast('Fix the email or LinkedIn link first.', 'error'); return; }
    showPage(2);
  } else if (page === 2) {
    if (!el('pipe-clickup-task').value) { toast('Choose the task you hired them for.', 'error'); return; }
    suggestChannel();
    showPage(3);
  } else {
    if (el('pipe-add-slack').checked && !el('pipe-slack-channel').value) { toast('Choose a Slack channel, or untick "Add them to a Slack channel".', 'error'); return; }
    preview();
  }
}

function readForm() {
  const w = app.workspace;
  const targetId = el('pipe-clickup-task').value;
  const project = w.clickupProjects.find(p => p.id === targetId);
  const task = w.clickupTasks.find(t => t.id === targetId);
  const channel = el('pipe-add-slack').checked ? w.slackChannels.find(c => c.id === el('pipe-slack-channel').value) : null;
  const welcome = !el('pipe-welcome-row').hidden && el('pipe-welcome').checked;
  return {
    task, channel, project,
    projectLabel: task ? task.title : project?.name || '',
    linkedinConfirmed: checked?.confirmed || false,
    payload: {
      candidateName: el('pipe-candidate-name').value.trim(),
      candidateEmail: checked?.email || el('pipe-candidate-email').value.trim(),
      candidateLinkedIn: checked?.linkedin || el('pipe-candidate-linkedin').value.trim(),
      candidateRole: el('pipe-candidate-role').value.trim(),
      clickupTargetId: targetId,
      clickupTeamId: project?.teamId || task?.teamId || '',
      inviteToClickUp: el('pipe-invite-clickup').checked,
      addToSlack: Boolean(channel),
      slackChannelId: channel?.id || '',
      welcomeEmail: welcome,
      welcomeNote: welcome ? el('pipe-welcome-note').value.trim() : '',
      checklist: el('pipe-clickup-checklist').checked ? w.onboardingTemplate : []
    }
  };
}

const STEP_ICON = { do: 'circle-check', invite: 'mail-plus', warn: 'triangle-alert', error: 'circle-x', skip: 'circle-minus', ok: 'circle-check', failed: 'circle-x' };
const stepRow = (provider, kind, text) => h('li', { class: `plan-step is-${kind}` }, brand(provider), h('span', { text }), icon(STEP_ICON[kind], 'mini-icon'));

async function preview() {
  const run = ++previewRun;
  request = readForm();
  if (!request.projectLabel) { toast('Choose the task you hired them for.', 'error'); return; }
  const button = el('pipe-review');
  const confirm = el('pipe-confirm');
  button.disabled = confirm.disabled = true;
  button.textContent = 'Checking…';
  try {
    const plan = await app.invoke('preview-hiring-pipeline', request.payload);
    if (run !== previewRun) return;
    el('pipe-preview-title').textContent = `Hire ${request.payload.candidateName} as ${request.payload.candidateRole}`;
    el('pipe-plan').replaceChildren(
      h('li', { class: 'plan-step is-do' }, icon('user-check'), h('span', { text: 'Mark them hired on their candidate profile and add them to your new hires with an onboarding checklist.' }), icon('circle-check', 'mini-icon')),
      ...plan.steps.map(step => stepRow(step.app, step.kind, step.text)));
    el('pipe-invite-wrap').hidden = !plan.canInvite;
    el('pipe-invite-label').textContent = `Also invite ${request.payload.candidateEmail} to the "${plan.clickupTeam}" ClickUp workspace`;
    showStage('preview');
  } catch (error) {
    app.reportError(error, 'Could not prepare the hire');
  } finally {
    if (run === previewRun) {
      button.disabled = confirm.disabled = false;
      button.textContent = page === 3 ? 'Review steps' : 'Next';
    }
  }
}

// ---------------------------------------------------------------- record the hire
/** The candidate profile gets the hire: found by where the hire came from, else by email; else made. */
function candidateFor(payload) {
  const w = app.workspace;
  let candidate = source?.type === 'candidate' ? w.candidates.find(c => c.id === source.candidateId) : null;
  candidate ||= w.candidates.find(c => c.email && c.email.toLowerCase() === payload.candidateEmail.toLowerCase());
  if (!candidate) {
    candidate = { id: `cand-${Date.now().toString(36)}`, source: source?.type === 'message' ? 'linkedin' : 'manual', createdAt: new Date().toISOString(), name: payload.candidateName, rating: 0 };
    w.candidates.unshift(candidate);
  }
  return candidate;
}

function recordHire(report) {
  const { payload, projectLabel, task, channel, linkedinConfirmed } = request;
  const w = app.workspace;
  const now = new Date().toISOString();
  const { candidateName: name, candidateRole: role, candidateEmail: email, candidateLinkedIn: linkedin } = payload;

  // Items that exist only in OmniDesk are updated here; live ones change through the next sync.
  if (task && !live(task.id) && !task.assignees.includes(name)) task.assignees.push(name);
  const channelIsLocal = channel && !live(channel.id);
  if (channelIsLocal && !channel.members.includes(name)) channel.members.push(name);
  const inClickUp = report.clickupAssigned || Boolean(task && !live(task.id));
  const inSlack = report.slackAdded || Boolean(channelIsLocal);

  // Next time this task is chosen, the same channel is suggested first.
  if (channel && payload.clickupTargetId) w.taskChannels = { ...(w.taskChannels || {}), [payload.clickupTargetId]: channel.id };

  const candidate = candidateFor(payload);
  Object.assign(candidate, {
    stage: 'hired', hiredFor: projectLabel, email, profileUrl: linkedin, jobTitle: candidate.jobTitle || role,
    linkedinConfirmed: linkedinConfirmed || candidate.linkedinConfirmed || false, updatedAt: now,
    hire: {
      at: now, role,
      taskId: report.clickupTaskId || payload.clickupTargetId, taskTitle: projectLabel,
      clickupAdded: inClickUp,
      slackChannel: channel?.name || '', slackAdded: inSlack, slackWaiting: Boolean(report.slackWaiting),
      welcomeSent: Boolean(report.welcomeSent)
    }
  });
  if (source?.type === 'message') {
    const message = w.linkedinMessages.find(m => m.id === source.msgId);
    if (message) {
      message.status = 'replied';
      message.replies = [...(message.replies || []), `Hired for ${projectLabel}!`];
    }
  }

  const id = `hire-${Date.now()}`;
  if (report.slackWaiting) {
    w.slackWaiting = [...(w.slackWaiting || []), { ...report.slackWaiting, hireId: id, candidateId: candidate.id, since: now }];
  }
  w.hiredWorkers.unshift({
    id, name, role, email, linkedin, candidateId: candidate.id, hiredAt: now,
    clickupProject: projectLabel,
    slackChannel: inSlack ? channel.name : null,
    checklist: [
      { label: 'Added to ClickUp', done: inClickUp, doneAt: inClickUp ? now : null },
      { label: 'Added to Slack', done: inSlack, doneAt: inSlack ? now : null },
      ...(payload.welcomeEmail ? [{ label: 'Welcome email sent', done: Boolean(report.welcomeSent), doneAt: report.welcomeSent ? now : null }] : []),
      ...w.onboardingTemplate.map(label => ({ label, done: false }))
    ]
  });
  w.lastPipelineRun = { name, role, clickupProject: projectLabel, slackChannel: inSlack ? channel.name : null };
  app.addNotification('linkedin', `Hired ${name} (${role})`, `For: ${projectLabel}`);
}

async function confirm() {
  const button = el('pipe-confirm');
  button.disabled = true;
  button.textContent = 'Working…';
  try {
    const report = await app.invoke('execute-hiring-pipeline', request.payload);
    recordHire(report);
    app.saveWorkspace();
    app.renderAll();
    const failed = report.steps.some(step => !step.ok);
    el('pipe-result-title').textContent = failed ? 'Hired, but some steps failed' : `${request.payload.candidateName} is hired`;
    el('pipe-result-list').replaceChildren(
      h('li', { class: 'plan-step is-ok' }, icon('user-check'), h('span', { text: 'Marked hired on their candidate profile and added to your new hires' }), icon('circle-check', 'mini-icon')),
      ...report.steps.map(step => stepRow(step.app, step.ok ? 'ok' : 'failed', step.text)),
      ...report.notDone.map(text => h('li', { class: 'plan-step is-warn' }, icon('triangle-alert'), h('span', { text }), h('span'))));
    showStage('result');
    if (report.clickupTaskId) sync.run('clickup');
  } catch (error) {
    app.reportError(error, 'The hire was not completed');
  } finally {
    button.disabled = false;
    button.textContent = 'Hire and run these steps';
  }
}

app.openPipelineModal = open;
el('btn-quick-onboard').addEventListener('click', () => open());
el('pipe-add-slack').addEventListener('change', event => { el('pipe-slack-channel-wrap').hidden = !event.target.checked; });
el('pipe-welcome').addEventListener('change', event => { el('pipe-welcome-note-wrap').hidden = !event.target.checked; });
el('pipeline-form').addEventListener('submit', event => { event.preventDefault(); next(); });
el('pipe-step-back').addEventListener('click', () => showPage(page - 1));
el('pipe-back').addEventListener('click', () => showPage(3));
el('pipe-invite-clickup').addEventListener('change', preview);
el('pipe-confirm').addEventListener('click', confirm);
el('pipe-done').addEventListener('click', () => { modal.hidden = true; app.switchTab('home'); });

module.exports = {};
});
