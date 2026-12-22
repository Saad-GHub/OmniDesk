omniDefine('hiring', function (module, require) {
// Hire & Onboard: fill in the form, check exactly what will happen, then confirm.
const app = require('./app');
const sync = require('./sync');
const { h, icon, brand } = require('./shared');

const el = id => document.getElementById(id);
const modal = el('pipeline-modal');
let source = null; // where the hire came from: a candidate or a LinkedIn message
let request = null; // what the preview was made for
let previewRun = 0;

const live = id => String(id || '').startsWith('sl-') || String(id || '').startsWith('cu-');

function showStage(stage) {
  el('pipeline-form').hidden = stage !== 'form';
  el('pipeline-preview').hidden = stage !== 'preview';
  el('pipeline-result').hidden = stage !== 'result';
}

function fillTargets(selectedId) {
  const { clickupProjects, clickupTasks } = app.workspace;
  const select = el('pipe-clickup-task');
  const options = [
    ...clickupProjects.map(p => h('option', { value: p.id, text: `[Project] ${p.space} / ${p.name}` })),
    ...clickupTasks.filter(t => t.status !== 'completed').map(t => h('option', { value: t.id, text: `[Task] ${t.project} — ${t.title}` }))
  ];
  select.replaceChildren(...(options.length ? options : [h('option', { value: '', text: 'Sync ClickUp or create a task first' })]));
  if (selectedId && [...select.options].some(o => o.value === selectedId)) select.value = selectedId;
}

function fillChannels() {
  const channels = app.workspace.slackChannels;
  el('pipe-slack-channel').replaceChildren(...channels.map(c => h('option', { value: c.id, text: `${c.name}${live(c.id) ? '' : ' (only in OmniDesk)'}` })));
  el('pipe-add-slack').checked = channels.length > 0;
  el('pipe-add-slack').disabled = channels.length === 0;
  el('pipe-slack-channel-wrap').hidden = channels.length === 0;
}

/** Preselects the Slack channel that belongs to the chosen ClickUp task. */
function matchChannel() {
  const task = app.workspace.clickupTasks.find(t => t.id === el('pipe-clickup-task').value);
  const channel = task && app.workspace.slackChannels.find(c => c.name === task.slackChannel);
  if (channel) el('pipe-slack-channel').value = channel.id;
}

function open(prefill = {}) {
  if (app.role !== 'Admin') return;
  source = prefill.source || null;
  el('pipe-candidate-name').value = prefill.name || '';
  el('pipe-candidate-email').value = prefill.email || '';
  el('pipe-candidate-role').value = prefill.role || '';
  fillTargets(prefill.taskId);
  fillChannels();
  matchChannel();
  el('pipe-invite-clickup').checked = false; // never invite anyone unless asked to
  el('pipe-clickup-checklist').checked = false;
  showStage('form');
  modal.hidden = false;
  el('pipe-candidate-name').focus();
}

function readForm() {
  const targetId = el('pipe-clickup-task').value;
  const project = app.workspace.clickupProjects.find(p => p.id === targetId);
  const task = app.workspace.clickupTasks.find(t => t.id === targetId);
  const channel = el('pipe-add-slack').checked ? app.workspace.slackChannels.find(c => c.id === el('pipe-slack-channel').value) : null;
  return {
    task, channel,
    projectLabel: project?.name || task?.project || '',
    payload: {
      candidateName: el('pipe-candidate-name').value.trim(),
      candidateEmail: el('pipe-candidate-email').value.trim(),
      candidateRole: el('pipe-candidate-role').value.trim(),
      clickupTargetId: targetId,
      clickupTeamId: project?.teamId || task?.teamId || '',
      inviteToClickUp: el('pipe-invite-clickup').checked,
      addToSlack: Boolean(channel),
      slackChannelId: channel?.id || '',
      checklist: el('pipe-clickup-checklist').checked ? app.workspace.onboardingTemplate : []
    }
  };
}

const STEP_ICON = { do: 'circle-check', invite: 'mail-plus', warn: 'triangle-alert', error: 'circle-x', skip: 'circle-minus', ok: 'circle-check', failed: 'circle-x' };
const stepRow = (provider, kind, text) => h('li', { class: `plan-step is-${kind}` }, brand(provider), h('span', { text }), icon(STEP_ICON[kind], 'mini-icon'));

async function preview() {
  const run = ++previewRun;
  request = readForm();
  if (!request.projectLabel) { window.omniToast?.('Choose a ClickUp project or task first.', 'error'); return; }
  const button = el('pipe-review');
  const confirm = el('pipe-confirm');
  button.disabled = confirm.disabled = true;
  button.textContent = 'Checking…';
  try {
    const plan = await app.invoke('preview-hiring-pipeline', request.payload);
    if (run !== previewRun) return;
    el('pipe-preview-title').textContent = `Hire ${request.payload.candidateName} as ${request.payload.candidateRole}`;
    el('pipe-plan').replaceChildren(
      h('li', { class: 'plan-step is-do' }, icon('user-check'), h('span', { text: 'Add them to your new hires with an onboarding checklist.' }), icon('circle-check', 'mini-icon')),
      ...plan.steps.map(step => stepRow(step.app, step.kind, step.text)));
    el('pipe-invite-wrap').hidden = !plan.canInvite;
    el('pipe-invite-label').textContent = `Also invite ${request.payload.candidateEmail} to the "${plan.clickupTeam}" ClickUp workspace`;
    showStage('preview');
  } catch (error) {
    app.reportError(error, 'Could not prepare the hire');
  } finally {
    if (run === previewRun) {
      button.disabled = confirm.disabled = false;
      button.textContent = 'Review steps';
    }
  }
}

function markSourceHired(projectLabel) {
  const w = app.workspace;
  if (source?.type === 'candidate') {
    const candidate = w.candidates.find(c => c.id === source.candidateId);
    if (candidate) Object.assign(candidate, { stage: 'hired', hiredFor: projectLabel, updatedAt: new Date().toISOString() });
  } else if (source?.type === 'message') {
    const message = w.linkedinMessages.find(m => m.id === source.msgId);
    if (message) {
      message.status = 'replied';
      message.replies = [...(message.replies || []), `Hired for ${projectLabel}!`];
    }
  }
}

function recordHire(report) {
  const { payload, projectLabel, task, channel } = request;
  const w = app.workspace;
  const now = new Date().toISOString();
  const { candidateName: name, candidateRole: role, candidateEmail: email } = payload;
  markSourceHired(projectLabel);

  // Items that exist only in OmniDesk are updated here; live ones change through the next sync.
  if (task && !live(task.id) && !task.assignees.includes(name)) task.assignees.push(name);
  const channelIsLocal = channel && !live(channel.id);
  if (channelIsLocal && !channel.members.includes(name)) channel.members.push(name);
  const inClickUp = report.clickupAssigned || Boolean(task && !live(task.id));
  const inSlack = report.slackAdded || Boolean(channelIsLocal);

  const id = `hire-${Date.now()}`;
  if (report.slackWaiting) {
    w.slackWaiting = [...(w.slackWaiting || []), { ...report.slackWaiting, hireId: id, since: now }];
  }
  w.hiredWorkers.unshift({
    id, name, role, email, hiredAt: now,
    clickupProject: projectLabel,
    slackChannel: inSlack ? channel.name : null,
    checklist: [
      { label: 'Added to ClickUp', done: inClickUp, doneAt: inClickUp ? now : null },
      { label: 'Added to Slack', done: inSlack, doneAt: inSlack ? now : null },
      ...w.onboardingTemplate.map(label => ({ label, done: false }))
    ]
  });
  w.lastPipelineRun = { name, role, clickupProject: projectLabel, slackChannel: inSlack ? channel.name : null };
  app.addNotification('linkedin', `Hired ${name} (${role})`, `Project: ${projectLabel}`);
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
      h('li', { class: 'plan-step is-ok' }, icon('user-check'), h('span', { text: 'Added to your new hires in OmniDesk' }), icon('circle-check', 'mini-icon')),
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
el('pipe-clickup-task').addEventListener('change', matchChannel);
el('pipe-add-slack').addEventListener('change', event => { el('pipe-slack-channel-wrap').hidden = !event.target.checked; });
el('pipeline-form').addEventListener('submit', event => { event.preventDefault(); preview(); });
el('pipe-back').addEventListener('click', () => showStage('form'));
el('pipe-invite-clickup').addEventListener('change', preview);
el('pipe-confirm').addEventListener('click', confirm);
el('pipe-done').addEventListener('click', () => { modal.hidden = true; app.switchTab('home'); });

module.exports = {};
});
