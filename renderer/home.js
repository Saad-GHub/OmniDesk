omniDefine('home', function (module, require) {
// Home page: counters, latest pipeline run, sprint breakdown and onboarding checklists.
const app = require('./app');
const { h, icon, empty, openDialog, toast } = require('./shared');

const setText = (id, value) => { document.getElementById(id).textContent = String(value); };

// ---------------------------------------------------------------- onboarding checklists
function toggleStep(worker, step, done) {
  step.done = done;
  step.doneAt = done ? new Date().toISOString() : null;
  app.saveWorkspace();
  if (worker.checklist.every(s => s.done)) {
    toast(`${worker.name} has finished onboarding`, 'success');
    app.invoke('log-activity', { category: 'pipeline', title: `Onboarding finished: ${worker.name}`, details: worker.role }).catch(() => {});
  }
  app.renderAll();
}

function checklistItem(worker, step) {
  return h('label', { class: `check-item${step.done ? ' checked' : ''}`, title: step.doneAt ? `Done ${new Date(step.doneAt).toLocaleString()}` : '' },
    h('input', { type: 'checkbox', checked: step.done, on: { change: e => toggleStep(worker, step, e.target.checked) } }),
    h('span', { text: step.label }),
    h('button', {
      type: 'button', class: 'check-remove', title: 'Remove this step', 'aria-label': `Remove step ${step.label}`,
      on: { click: e => { e.preventDefault(); worker.checklist = worker.checklist.filter(s => s !== step); app.saveWorkspace(); app.renderAll(); } }
    }, icon('x', 'mini-icon')));
}

async function copyWelcome(worker, button) {
  const where = `ClickUp project "${worker.clickupProject}"${worker.slackChannel ? ` and Slack channel ${worker.slackChannel}` : ''}`;
  try {
    await navigator.clipboard.writeText(`Welcome ${worker.name} (${worker.role})! You have been assigned to ${where}.`);
    button.textContent = 'Copied!';
    setTimeout(() => { button.textContent = 'Copy Welcome'; }, 1400);
  } catch { toast('Could not copy to the clipboard.', 'error'); }
}

function workerCard(worker) {
  const total = worker.checklist.length;
  const pct = total ? Math.round((worker.checklist.filter(s => s.done).length / total) * 100) : 100;
  const addInput = h('input', { type: 'text', placeholder: 'Add a step for this person…', maxlength: '120', 'aria-label': `Add an onboarding step for ${worker.name}` });
  return h('div', { class: 'worker-card' },
    h('div', { class: 'worker-head' },
      h('div', { class: 'sub-row-info' },
        h('strong', { text: `${worker.name} · ${worker.role}` }),
        h('small', { text: `${worker.hiredAt ? `Hired ${new Date(worker.hiredAt).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })} · ` : ''}ClickUp: ${worker.clickupProject} · Slack: ${worker.slackChannel || 'not added'}` })),
      h('div', { class: 'sub-row-actions' },
        app.makePill(`${pct}% onboarded`, pct === 100 ? 'pill-hired' : 'pill-in-progress'),
        h('button', { type: 'button', class: 'btn-text btn-sm', text: 'Copy Welcome', on: { click: e => copyWelcome(worker, e.currentTarget) } }))),
    h('div', { class: 'progress-track' }, h('div', { class: 'progress-fill fill-done', style: `width:${pct}%` })),
    h('div', { class: 'checklist-grid' }, worker.checklist.map(step => checklistItem(worker, step))),
    h('form', {
      class: 'inline-form', on: {
        submit: e => {
          e.preventDefault();
          const label = addInput.value.trim();
          if (!label) return;
          addInput.value = '';
          worker.checklist.push({ label, done: false });
          app.saveWorkspace();
          app.renderAll();
        }
      }
    }, addInput, h('button', { type: 'submit', class: 'btn-secondary btn-sm', text: 'Add step' })));
}

/** The template is copied into each new hire; existing checklists stay as they are. */
function editTemplate() {
  const area = h('textarea', { rows: 8, 'aria-label': 'Onboarding steps, one per line' });
  area.value = app.workspace.onboardingTemplate.join('\n');
  const dialog = openDialog('Onboarding checklist for new hires', [
    h('p', { class: 'modal-sub', text: 'One step per line. Every new hire starts with these, plus the ClickUp and Slack steps. People already hired keep their current list.' }),
    area
  ], [{
    label: 'Save', primary: true, run: () => {
      app.workspace.onboardingTemplate = area.value.split('\n').map(line => line.trim().slice(0, 120)).filter(Boolean).slice(0, 50);
      app.saveWorkspace();
      dialog.close();
      toast('Checklist saved', 'success');
    }
  }]);
}
document.getElementById('btn-edit-onboarding').addEventListener('click', editTemplate);

// ---------------------------------------------------------------- render
function renderPipelineTrack() {
  const run = app.workspace.lastPipelineRun;
  const mark = (id, done) => document.getElementById(id).classList.toggle('done-step', Boolean(done));
  setText('pipeline-last-run', run ? `Latest run: ${run.name} (${run.role}) → ${run.clickupProject} → ${run.slackChannel || 'ClickUp only'}` : 'Hire on LinkedIn → Assign to ClickUp Project → Provision in Slack Workspace');
  setText('pipe-linkedin-sub', run ? `${run.name} approved` : 'Select applicant or enter hire');
  setText('pipe-clickup-sub', run ? `Linked to ${run.clickupProject}` : 'Assigned to live ClickUp task');
  setText('pipe-slack-sub', run ? (run.slackChannel ? `Added to ${run.slackChannel}` : 'Not added to Slack') : 'Added to Slack workspace channel');
  mark('pipe-step-linkedin', run);
  mark('pipe-step-clickup', run);
  mark('pipe-step-slack', run?.slackChannel);
}

function renderSprint() {
  const tasks = app.workspace.clickupTasks;
  const count = status => tasks.filter(t => t.status === status).length;
  const segments = [['done', count('completed')], ['progress', count('in-progress')], ['todo', count('todo')]];
  const total = tasks.length;
  const circumference = 2 * Math.PI * 46;
  let offset = 0;
  for (const [name, value] of segments) {
    const length = total ? (value / total) * circumference : 0;
    const segment = document.getElementById(`seg-${name}`);
    segment.style.strokeDasharray = `${length} ${circumference}`;
    segment.style.strokeDashoffset = String(-offset);
    offset += length;
    setText(`leg-${name}`, value);
  }
  setText('donut-center-pct', total ? `${Math.round((segments[0][1] / total) * 100)}%` : '0%');
  setText('chart-sprint-summary', total ? `${total} total tasks` : 'No tasks synced yet');
}

function renderFunnel() {
  const { detectedCandidates, hiredWorkers } = app.workspace;
  const values = [
    ['detected', detectedCandidates.length],
    ['clickup', hiredWorkers.length],
    ['slack', hiredWorkers.filter(w => w.slackChannel).length]
  ];
  const max = Math.max(1, ...values.map(([, value]) => value));
  for (const [name, value] of values) {
    setText(`fun-${name}`, value);
    document.getElementById(`bar-${name}`).style.width = `${Math.round((value / max) * 100)}%`;
  }
}

function render() {
  const { hiredWorkers, clickupTasks, slackChannels } = app.workspace;
  setText('home-linkedin-count', `${hiredWorkers.length} hired`);
  setText('home-clickup-count', `${clickupTasks.filter(t => t.status !== 'completed').length} active`);
  setText('home-slack-count', `${slackChannels.length} channels`);
  setText('home-workers-total', `${hiredWorkers.length} onboarded`);
  document.getElementById('home-pipeline-log').replaceChildren(...(hiredWorkers.length
    ? hiredWorkers.map(workerCard)
    : [empty('No workers onboarded yet. Hire a candidate or click Quick Onboard to run the pipeline.')]));
  renderPipelineTrack();
  renderSprint();
  renderFunnel();
}

module.exports = { render };
});
