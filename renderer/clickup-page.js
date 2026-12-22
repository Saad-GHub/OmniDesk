omniDefine('clickup-page', function (module, require) {
// ClickUp page: task list, workspace sync, creating and joining tasks.
const app = require('./app');
const sync = require('./sync');
const { h, icon, empty, toast, setActivePill } = require('./shared');
const joinRequests = require('./join-requests');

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
  (app.can('hiring.run') ? app.workspace.clickupProjects || [] : []).forEach(proj => {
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
  const searching = Boolean(document.getElementById('cu-task-search')?.value.trim());
  const filtered = tasks.filter(t => (activeClickupFilter === 'all' || t.status === activeClickupFilter) && require('./clickup').taskMatches(t));

  if (!filtered.length) {
    const msg = searching ? 'No tasks match your search.' : app.accounts.clickup?.connected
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
    const pr = task.priority || 'normal';
    pLabel.textContent = `Priority: ${pr.charAt(0).toUpperCase()}${pr.slice(1)}`;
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
  w.clickupMembers = result.members || [];
  w.clickupSpaces = result.spaces || [];
  w.clickupTeams = result.teams || [];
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
const membersWrap = document.getElementById('new-task-members-wrap');
const membersBox = document.getElementById('new-task-members');
const newListFields = document.getElementById('new-task-newlist');
const newListName = document.getElementById('new-task-list-name');
const newListSpace = document.getElementById('new-task-list-space');
const newSpaceWrap = document.getElementById('new-task-space-wrap');
const newSpaceName = document.getElementById('new-task-space-name');
const NEW_LIST = 'new-list';
const NEW_SPACE = 'new-space:'; // + the Workspace (team) ID
const spacesFor = () => (app.accounts.clickup?.connected ? app.workspace.clickupSpaces || [] : []);
const teamsFor = () => (app.accounts.clickup?.connected ? app.workspace.clickupTeams || [] : []);
const newSpaceTeam = () => (newListSpace.value.startsWith(NEW_SPACE) ? newListSpace.value.slice(NEW_SPACE.length) : '');

/** Spaces to choose from, then "+ New Space…" for each Workspace. */
function fillSpaces(selected) {
  const spaces = spacesFor();
  const teams = teamsFor();
  const many = teams.length > 1;
  newListSpace.replaceChildren(
    ...spaces.map(s => h('option', { value: s.id, text: many ? `${s.workspace} / ${s.name}` : s.name })),
    ...(app.can('clickup.space.create') ? teams.map(t => h('option', { value: `${NEW_SPACE}${t.id}`, text: many ? `+ New Space in ${t.name}…` : '+ New Space…' })) : []));
  if (selected) newListSpace.value = selected;
}
function syncSpaceFields() {
  const making = target.value === NEW_LIST && Boolean(newSpaceTeam());
  newSpaceWrap.hidden = !making;
  newSpaceName.required = making;
  if (making) newSpaceName.focus();
  renderMemberPicker();
}
/** The Workspace the task will go to: the chosen list's, or the chosen Space's for a new list. */
function chosenTeamId() {
  if (target.value === NEW_LIST) return newSpaceTeam() || spacesFor().find(s => s.id === newListSpace.value)?.teamId;
  return (app.workspace.clickupProjects || []).find(p => p.id === target.value)?.teamId;
}

/** ClickUp members of the chosen project's Workspace, as tick boxes. */
function renderMemberPicker() {
  const teamId = chosenTeamId();
  const people = teamId ? (app.workspace.clickupMembers || []).filter(m => String(m.teamId) === String(teamId)) : [];
  membersWrap.hidden = !people.length;
  membersBox.replaceChildren(...people.map(m => h('label', { class: 'member-option' },
    h('input', { type: 'checkbox', value: String(m.id) }),
    h('span', { text: m.username || m.email }))));
}
const pickedMembers = () => [...membersBox.querySelectorAll('input:checked')].map(i => Number(i.value));

const syncFields = () => {
  localFields.hidden = target.value !== 'local';
  document.getElementById('new-task-project').required = target.value === 'local';
  newListFields.hidden = target.value !== NEW_LIST;
  newListName.required = target.value === NEW_LIST;
  if (target.value === NEW_LIST) newListName.focus();
  syncSpaceFields();
};

/** Tasks go to ClickUp when it is connected; "only in OmniDesk" stays available as a choice. */
function openTaskModal(prefill = {}) {
  const projects = app.accounts.clickup?.connected ? app.workspace.clickupProjects : [];
  target.replaceChildren(
    ...projects.map(p => h('option', { value: p.id, text: `ClickUp: ${p.space} / ${p.name}` })),
    ...(teamsFor().length && app.can('clickup.list.create') ? [h('option', { value: NEW_LIST, text: '+ New ClickUp list…' })] : []),
    h('option', { value: 'local', text: projects.length ? 'Only in OmniDesk (not sent to ClickUp)' : 'Only in OmniDesk (connect ClickUp to create it there)' }));
  form.reset();
  fillSpaces();
  target.selectedIndex = 0;
  document.getElementById('new-task-title').value = prefill.title || '';
  document.getElementById('new-task-desc').value = prefill.description || '';
  syncFields();
  document.getElementById('task-modal').hidden = false;
  document.getElementById('new-task-title').focus();
}
target.addEventListener('change', syncFields);
newListSpace.addEventListener('change', syncSpaceFields);
document.getElementById('btn-new-task').addEventListener('click', () => openTaskModal());

/** After a new list is made, points the open dialog at it, keeping what was typed. */
function openTaskModalKeep(projectId) {
  const picked = pickedMembers();
  const project = app.workspace.clickupProjects.find(p => p.id === projectId);
  target.insertBefore(h('option', { value: project.id, text: `ClickUp: ${project.space} / ${project.name}` }), target.querySelector(`option[value="${NEW_LIST}"]`));
  target.value = project.id;
  syncFields();
  membersBox.querySelectorAll('input').forEach(i => { i.checked = picked.includes(Number(i.value)); });
}

function localTask(values) {
  const project = document.getElementById('new-task-project').value.trim();
  const channel = document.getElementById('new-task-channel').value.trim().replace(/^#/, '') || `proj-${project.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`;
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
    let projectId = target.value;
    if (projectId === NEW_LIST && newSpaceTeam()) {
      const teamId = newSpaceTeam();
      const { space } = await app.invoke('clickup-create-space', { teamId, name: newSpaceName.value });
      const team = teamsFor().find(t => String(t.id) === String(teamId));
      app.workspace.clickupSpaces = [...(app.workspace.clickupSpaces || []), { ...space, workspace: team?.name || '' }];
      // The Space exists now: a retry uses it instead of making a second one.
      fillSpaces(space.id);
      syncSpaceFields();
      toast(`Space "${space.name}" created in ClickUp`, 'success');
    }
    if (projectId === NEW_LIST) {
      const { project } = await app.invoke('clickup-create-list', { spaceId: newListSpace.value, name: newListName.value });
      const space = spacesFor().find(s => s.id === newListSpace.value);
      Object.assign(project, { teamId: space?.teamId || project.teamId, space: space?.name || project.space, workspace: space?.workspace || '' });
      app.workspace.clickupProjects = [...(app.workspace.clickupProjects || []), project];
      projectId = project.id;
      // The list exists now: a failed task below must not make a second list on retry.
      openTaskModalKeep(project.id);
      toast(`List "${project.name}" created in ClickUp`, 'success');
    }
    const task = isLocal ? localTask(values) : (await app.invoke('clickup-create-task', { ...values, projectId, assignees: pickedMembers() })).task;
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

// ---------------------------------------------------------------- join a task
// Joining makes you an assignee. A task you cannot open turns the dialog into a join request.
const joinForm = document.getElementById('join-task-form');
const joinSubmit = document.getElementById('join-task-submit');
let requestFor = null; // { taskId, teamId }
function setRequestMode(info) {
  requestFor = info ? { taskId: info.taskId, teamId: info.teamId } : null;
  document.getElementById('join-task-request').hidden = !requestFor;
  document.getElementById('join-task-reason').textContent = info ? `${info.reason} You can ask to be added: anyone in OmniDesk who can open the task sees your request on their ClickUp page.` : '';
  joinSubmit.textContent = requestFor ? 'Send join request' : 'Join task';
}
document.getElementById('join-task-ref').addEventListener('input', () => setRequestMode(null));

document.getElementById('btn-join-task').addEventListener('click', () => {
  if (!app.accounts.clickup?.connected) { toast('Connect ClickUp in Settings first.', 'error'); return; }
  joinForm.reset();
  setRequestMode(null);
  document.getElementById('join-task-modal').hidden = false;
  document.getElementById('join-task-ref').focus();
});

joinForm.addEventListener('submit', async event => {
  event.preventDefault();
  joinSubmit.disabled = true;
  try {
    if (requestFor) {
      if (await joinRequests.send('clickup', { ...requestFor, note: document.getElementById('join-task-note').value })) {
        document.getElementById('join-task-modal').hidden = true;
      }
      return;
    }
    const result = await app.invoke('clickup-join-task', { task: document.getElementById('join-task-ref').value.trim() });
    if (result.canRequest) { setRequestMode(result.canRequest); document.getElementById('join-task-note').focus(); return; }
    const w = app.workspace;
    const index = w.clickupTasks.findIndex(t => t.id === result.task.id);
    if (index >= 0) w.clickupTasks[index] = { ...w.clickupTasks[index], ...result.task };
    else w.clickupTasks.unshift(result.task);
    if (!result.already) app.addNotification('clickup', `Joined task: ${result.task.title}`, result.task.project);
    toast(result.already ? `You are already on "${result.task.title}"` : `You joined "${result.task.title}"`, 'success');
    document.getElementById('join-task-modal').hidden = true;
    app.saveWorkspace();
    app.renderAll();
    window.omniViews?.openTaskDetail?.(result.task.id);
  } catch (error) {
    app.reportError(error, 'Could not join the task');
  } finally {
    joinSubmit.disabled = false;
  }
});
document.getElementById('btn-clickup-requests-refresh').addEventListener('click', () => joinRequests.refresh('clickup', true));

module.exports = { render: renderClickUp, openTaskModal };
});
