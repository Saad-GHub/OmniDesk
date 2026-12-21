omniDefine('clickup-page', function (module, require) {
// ClickUp page: task list, workspace sync and creating tasks.
const app = require('./app');
const sync = require('./sync');
const { h, icon, empty, toast, setActivePill } = require('./shared');

let activeClickupFilter = 'all';
const PAGE_SIZE = 20;
let shownRows = PAGE_SIZE;

function renderClickUp() {
  const tasks = app.workspace.clickupTasks;
  const todoCount = tasks.filter(t => t.status === 'todo').length;
  const progressCount = tasks.filter(t => t.status === 'in-progress').length;
  const doneCount = tasks.filter(t => t.status === 'completed').length;

  document.getElementById('cu-stat-total').textContent = String(tasks.length);
  document.getElementById('cu-stat-todo').textContent = String(todoCount);
  document.getElementById('cu-stat-progress').textContent = String(progressCount);
  document.getElementById('cu-stat-completed').textContent = String(doneCount);

  const chips = document.getElementById('clickup-projects-chips');
  chips.replaceChildren();
  (app.role === 'Admin' ? app.workspace.clickupProjects || [] : []).forEach(proj => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'project-chip';
    chip.textContent = `Hire into ${proj.space} / ${proj.name}`;
    chip.title = `Hire someone for ${proj.name}`;
    chip.addEventListener('click', () => app.openPipelineModal({ taskId: proj.id }));
    chips.append(chip);
  });

  const list = document.getElementById('clickup-tasks-list');
  list.replaceChildren();
  const filtered = tasks.filter(t => activeClickupFilter === 'all' || t.status === activeClickupFilter);

  if (!filtered.length) {
    const msg = app.accounts.clickup?.connected
      ? 'No tasks found in this ClickUp filter. Click "Sync ClickUp" or "New task".'
      : 'Connect your ClickUp account in Settings → Connected Accounts to fetch live projects & tasks.';
    list.append(empty(msg));
    return;
  }

  filtered.slice(0, shownRows).forEach(task => {
    const card = document.createElement('div');
    const isOpen = app.expandedIds.has(task.id);
    card.className = `expand-card${isOpen ? ' open' : ''}`;

    const summary = document.createElement('button');
    summary.type = 'button';
    summary.className = 'expand-summary';
    const titleWrap = document.createElement('div');
    titleWrap.className = 'expand-title-wrap';
    const title = document.createElement('strong');
    title.textContent = `${task.project} — ${task.title}`;
    const sub = document.createElement('small');
    const assigneesText = task.assignees.length ? task.assignees.join(', ') : 'Unassigned';
    sub.textContent = `Assigned: ${assigneesText} · Slack: ${task.slackChannel || 'None'}`;
    titleWrap.append(title, sub);

    const right = document.createElement('div');
    right.className = 'expand-right';
    const statusLabel = task.status === 'in-progress' ? 'In Progress' : task.status === 'completed' ? 'Completed' : 'To Do';
    right.append(app.makePill(statusLabel, `pill-${task.status}`));
    const chev = document.createElement('span');
    chev.className = 'chevron';
    chev.append(icon('chevron-down'));
    right.append(chev);
    summary.append(titleWrap, right);
    summary.addEventListener('click', () => {
      if (app.expandedIds.has(task.id)) app.expandedIds.delete(task.id);
      else app.expandedIds.add(task.id);
      renderClickUp();
    });

    const body = document.createElement('div');
    body.className = 'expand-body';
    const desc = document.createElement('p');
    desc.className = 'card-sub';
    desc.textContent = task.description || 'No description provided.';

    const controls = document.createElement('div');
    controls.className = 'sub-row section-spacer-sm';
    const info = document.createElement('div');
    info.className = 'sub-row-info';
    const pLabel = document.createElement('strong');
    pLabel.textContent = `Priority: ${(task.priority || 'normal').toUpperCase()}`;
    const cLabel = document.createElement('small');
    cLabel.textContent = `Linked Slack Channel: ${task.slackChannel || 'Not linked'}`;
    info.append(pLabel, cLabel);

    const actions = document.createElement('div');
    actions.className = 'sub-row-actions';
    const statusSelect = document.createElement('select');
    statusSelect.className = 'filter-pill';
    [['todo', 'To Do'], ['in-progress', 'In Progress'], ['completed', 'Completed']].forEach(([val, lbl]) => {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = lbl;
      statusSelect.append(opt);
    });
    statusSelect.value = task.status;
    statusSelect.addEventListener('change', () => {
      window.omniViews.setTaskStatus(task, statusSelect.value);
    });

    const slackBtn = document.createElement('button');
    slackBtn.className = 'btn-secondary btn-sm';
    slackBtn.textContent = 'Open Slack Channel';
    slackBtn.addEventListener('click', () => {
      const ch = app.workspace.slackChannels.find(c => c.name === task.slackChannel);
      if (!ch) {
        toast(`There is no ${task.slackChannel || 'linked'} channel yet. Create it on the Slack page.`, 'error');
        return;
      }
      app.switchTab('slack');
      window.omniViews.openChannel(ch.id);
    });

    actions.append(statusSelect, slackBtn);
    controls.append(info, actions);
    body.append(desc, controls);
    card.append(summary, body);
    list.append(card);
  });
  const left = filtered.length - shownRows;
  if (left > 0) {
    list.append(h('div', { class: 'list-more' },
      h('small', { text: `Showing ${shownRows} of ${filtered.length} tasks` }),
      h('button', { type: 'button', class: 'btn-secondary btn-sm', text: `Show ${Math.min(left, PAGE_SIZE)} more`, on: { click: () => { shownRows += PAGE_SIZE; renderClickUp(); } } })));
  }
}

sync.register('clickup', async ({ manual }) => {
  const result = await app.invoke('sync-clickup');
  const w = app.workspace;
  const tasks = result.tasks || [];
  w.clickupProjects = result.projects || [];
  w.clickupTasks = [...tasks, ...w.clickupTasks.filter(t => t.source !== 'clickup-live')];
  document.getElementById('cu-sync-meta').textContent = `Synced ${new Date(result.syncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · ${app.plural(w.clickupProjects.length, 'project')}`;
  if (manual) app.addNotification('clickup', 'ClickUp workspace synced', `${w.clickupProjects.length} projects & ${tasks.length} tasks fetched`);
  app.saveWorkspace();
  return result;
});

document.getElementById('clickup-status-filters').addEventListener('click', event => {
  const button = event.target.closest('.filter-pill');
  if (!button) return;
  setActivePill(event.currentTarget, button);
  activeClickupFilter = button.dataset.status;
  shownRows = PAGE_SIZE;
  renderClickUp();
});

// ---------------------------------------------------------------- new task
const form = document.getElementById('task-form');
const target = document.getElementById('new-task-target');
const localFields = document.getElementById('new-task-local');
const syncFields = () => {
  localFields.hidden = target.value !== 'local';
  document.getElementById('new-task-project').required = target.value === 'local';
};

/** Tasks go to ClickUp when it is connected; "only in OmniDesk" stays available as a choice. */
function openTaskModal(prefill = {}) {
  const projects = app.accounts.clickup?.connected ? app.workspace.clickupProjects : [];
  target.replaceChildren(
    ...projects.map(p => h('option', { value: p.id, text: `ClickUp: ${p.space} / ${p.name}` })),
    h('option', { value: 'local', text: projects.length ? 'Only in OmniDesk (not sent to ClickUp)' : 'Only in OmniDesk (connect ClickUp to create it there)' }));
  form.reset();
  target.selectedIndex = 0;
  document.getElementById('new-task-title').value = prefill.title || '';
  document.getElementById('new-task-desc').value = prefill.description || '';
  syncFields();
  document.getElementById('task-modal').hidden = false;
  document.getElementById('new-task-title').focus();
}
target.addEventListener('change', syncFields);
document.getElementById('btn-new-task').addEventListener('click', () => openTaskModal());

function localTask(values) {
  const project = document.getElementById('new-task-project').value.trim();
  const channel = document.getElementById('new-task-channel').value.trim() || `proj-${project.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`;
  return {
    id: `task-${Date.now()}`, project, assignees: [], source: 'workspace', createdAt: new Date().toISOString(),
    title: values.title, status: values.status, priority: values.priority, dueAt: values.dueDate ? new Date(`${values.dueDate}T12:00:00`).toISOString() : '',
    completedAt: values.status === 'completed' ? new Date().toISOString() : '',
    description: values.description || `Project task for ${project}.`,
    slackChannel: channel.startsWith('#') ? channel : `#${channel}`
  };
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  const values = {
    title: document.getElementById('new-task-title').value.trim(),
    status: document.getElementById('new-task-status').value,
    priority: document.getElementById('new-task-priority').value,
    dueDate: document.getElementById('new-task-due').value,
    description: document.getElementById('new-task-desc').value.trim()
  };
  const button = form.querySelector('[type="submit"]');
  button.disabled = true;
  try {
    const isLocal = target.value === 'local';
    const task = isLocal ? localTask(values) : (await app.invoke('clickup-create-task', { ...values, projectId: target.value })).task;
    app.workspace.clickupTasks.unshift(task);
    app.expandedIds.add(task.id);
    app.addNotification('clickup', `New task: ${task.title}`, isLocal ? `${task.project} (only in OmniDesk)` : `Created in ClickUp: ${task.project}`);
    if (!isLocal) toast('Task created in ClickUp', 'success');
    document.getElementById('task-modal').hidden = true;
    app.saveWorkspace();
    app.renderAll();
  } catch (error) {
    app.reportError(error, 'Task was not created'); // the form stays open so nothing is lost
  } finally {
    button.disabled = false;
  }
});

module.exports = { render: renderClickUp, openTaskModal };
});
