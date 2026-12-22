omniDefine('clickup', function (module, require) {
// ClickUp page additions: Kanban board with drag-to-update, task detail (comments),
// team workload and the urgent/high priority list.
const { h, icon, avatar, toast, openExternal, empty, dropZone, draggable, setActivePill, openDialog, confirmDialog } = require('./shared');

const COLUMNS = [
  { id: 'todo', label: 'To Do', icon: 'circle-dashed' },
  { id: 'in-progress', label: 'In Progress', icon: 'loader' },
  { id: 'completed', label: 'Completed', icon: 'circle-check' }
];
const STATUS_LABEL = { todo: 'To Do', 'in-progress': 'In Progress', completed: 'Completed' };

let view = localStorage.getItem('omnidesk-clickup-view') || 'list';
let detailId = null;

const omni = () => window.omni;
const ws = () => window.omni.workspace;
const findTask = id => (ws().clickupTasks || []).find(t => t.id === id);
const isLive = task => String(task?.id || '').startsWith('cu-') && task.source === 'clickup-live';

/** Change a task's status locally and, for live tasks, in ClickUp too. */
async function setTaskStatus(task, status) {
  if (!task || task.status === status) return;
  const previous = { status: task.status, completedAt: task.completedAt };
  task.status = status;
  task.completedAt = status === 'completed' ? new Date().toISOString() : '';
  omni().saveWorkspace();
  omni().renderAll();
  if (!isLive(task)) {
    omni().addNotification('clickup', `Task updated: ${task.title}`, `Status changed to ${STATUS_LABEL[status]}`);
    omni().saveWorkspace();
    return;
  }
  try {
    const res = await omni().invoke('clickup-set-task-status', { taskId: task.id, status });
    if (!res?.updated) throw new Error('ClickUp did not accept the change.');
    omni().addNotification('clickup', `Moved in ClickUp: ${task.title}`, `Now "${res.status}"`);
    toast(`ClickUp updated — "${task.title}" is now ${res.status}`, 'success');
  } catch (error) {
    Object.assign(task, previous);
    toast(`Could not update ClickUp: ${omni().readableError(error)}`, 'error');
  }
  omni().saveWorkspace();
  omni().renderAll();
  if (detailId === task.id) renderDetailStatus(task);
}

// ---------------------------------------------------------------- board
function taskCard(task) {
  const pr = String(task.priority || 'normal').toLowerCase();
  const card = h('article', { class: 'kanban-card', role: 'button', tabindex: '0', on: { click: () => openTaskDetail(task.id) } },
    h('div', { class: 'kanban-card-title' }, h('strong', { text: task.title }), h('small', { text: task.project })),
    h('div', { class: 'kanban-card-meta' },
      h('span', { class: 'avatar-stack' }, (task.assignees || []).slice(0, 3).map(a => avatar(a, 'xs'))),
      !(task.assignees || []).length ? h('span', { class: 'meta-chip', text: 'Unassigned' }) : null,
      pr !== 'normal' ? h('span', { class: `priority-chip pr-${pr}`, text: pr }) : null,
      h('span', { class: 'meta-time' }, icon(isLive(task) ? 'cloud' : 'hard-drive', 'mini-icon'))
    )
  );
  draggable(card, task.id);
  return card;
}

const BOARD_BATCH = 40;
const shownPerColumn = new Map();

/** The task search box filters the list and the board alike. */
function taskMatches(task) {
  const q = (document.getElementById('cu-task-search')?.value || '').trim().toLowerCase();
  if (!q) return true;
  return [task.title, task.project, task.space, ...(task.assignees || [])].some(text => String(text || '').toLowerCase().includes(q));
}

function renderBoard() {
  const board = document.getElementById('clickup-board');
  const list = document.getElementById('clickup-tasks-list');
  const filters = document.getElementById('clickup-status-filters');
  if (!board || !list) return;
  board.hidden = view !== 'board';
  list.hidden = view === 'board';
  if (filters) filters.hidden = view === 'board';
  const toggle = document.getElementById('cu-view-toggle');
  if (toggle) setActivePill(toggle, toggle.querySelector(`[data-view="${view}"]`));
  if (view !== 'board') return;

  const tasks = (ws().clickupTasks || []).filter(taskMatches);
  board.replaceChildren(...COLUMNS.map(col => {
    const items = tasks.filter(t => t.status === col.id);
    // A column shows a batch of cards at a time, so thousands of tasks do not slow the page.
    const shown = shownPerColumn.get(col.id) || BOARD_BATCH;
    const more = items.length - shown;
    const cards = items.slice(0, shown).map(taskCard);
    if (more > 0) {
      cards.push(h('button', { class: 'btn btn-ghost btn-sm kanban-more', type: 'button', text: `Show ${Math.min(more, BOARD_BATCH)} more (${more} left)`, on: { click: () => { shownPerColumn.set(col.id, shown + BOARD_BATCH); renderBoard(); } } }));
    }
    const column = h('section', { class: `kanban-col status-${col.id}` },
      h('header', { class: 'kanban-col-head' }, icon(col.icon, 'mini-icon'), h('span', { text: col.label }), h('b', { text: String(items.length) })),
      h('div', { class: 'kanban-col-body' }, items.length ? cards : h('div', { class: 'kanban-empty', text: 'Drop tasks here' }))
    );
    dropZone(column, id => setTaskStatus(findTask(id), col.id));
    return column;
  }));
}

// ---------------------------------------------------------------- workload & priority
function renderWorkload() {
  const box = document.getElementById('cu-workload');
  if (!box) return;
  const counts = new Map();
  (ws().clickupTasks || []).filter(t => t.status !== 'completed').forEach(t => {
    (t.assignees?.length ? t.assignees : ['Unassigned']).forEach(a => counts.set(a, (counts.get(a) || 0) + 1));
  });
  if (!counts.size) {
    box.replaceChildren(empty('No open tasks to measure yet.'));
    return;
  }
  const rows = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  const max = Math.max(...rows.map(r => r[1]));
  const people = [...counts.entries()].filter(([name]) => name !== 'Unassigned');
  const average = people.length ? people.reduce((sum, [, n]) => sum + n, 0) / people.length : 0;
  // Busy = clearly above the team's average, not just "5 or more"; everyone else gets the calm colour.
  const busy = n => people.length > 1 && n >= Math.max(5, average * 1.5);
  box.replaceChildren(...rows.map(([name, n]) => h('div', { class: 'workload-row', title: average ? `Team average: ${average.toFixed(1)} open tasks` : '' },
    avatar(name, 'sm'),
    h('div', { class: 'workload-body' },
      h('div', { class: 'funnel-meta' }, h('span', { text: name }),
        h('strong', {}, `${n} open`, busy(n) ? h('span', { class: 'workload-busy', text: 'Busy' }) : null)),
      h('div', { class: 'progress-track' }, h('div', { class: `progress-fill ${busy(n) ? 'fill-busy' : 'fill-clickup'}`, style: `width:${Math.max(4, Math.round((n / max) * 100))}%` }))
    )
  )));
}

function renderPriority() {
  const box = document.getElementById('cu-priority-list');
  if (!box) return;
  const rank = { urgent: 0, high: 1 };
  const tasks = (ws().clickupTasks || [])
    .filter(t => t.status !== 'completed' && String(t.priority || '').toLowerCase() in rank)
    .sort((a, b) => rank[a.priority.toLowerCase()] - rank[b.priority.toLowerCase()]);
  if (!tasks.length) {
    box.replaceChildren(empty('Nothing urgent. 🎉'));
    return;
  }
  box.replaceChildren(...tasks.slice(0, 8).map(t => h('div', { class: 'sub-row clickable-row', role: 'button', tabindex: '0', on: { click: () => openTaskDetail(t.id) } },
    h('div', { class: 'sub-row-info' }, h('strong', { text: t.title }), h('small', { text: `${t.project} · ${t.assignees?.join(', ') || 'Unassigned'}` })),
    h('div', { class: 'sub-row-actions' }, h('span', { class: `priority-chip pr-${t.priority.toLowerCase()}`, text: t.priority }), omni().makePill(STATUS_LABEL[t.status], `pill-${t.status}`))
  )));
}

// ---------------------------------------------------------------- task detail
function renderDetailStatus(task) {
  const box = document.getElementById('td-status');
  box.replaceChildren(...COLUMNS.map(c => h('button', {
    type: 'button', class: `filter-pill${task.status === c.id ? ' active' : ''}`,
    on: { click: () => setTaskStatus(task, c.id) }
  }, icon(c.icon, 'mini-icon'), ` ${c.label}`)));
}

function renderComments(comments, note) {
  const box = document.getElementById('td-comments');
  if (note) { box.replaceChildren(empty(note)); return; }
  if (!comments.length) { box.replaceChildren(empty('No comments yet.')); return; }
  box.replaceChildren(...comments.map(c => h('div', { class: 'comment-row' },
    avatar(c.author, 'sm'),
    h('div', { class: 'comment-body' },
      h('div', { class: 'comment-head' }, h('strong', { text: c.author }), h('small', { text: c.time ? new Date(c.time).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '' })),
      h('p', { text: c.text })
    )
  )));
}

async function loadComments(task) {
  if (!isLive(task)) {
    renderComments(task.comments || []);
    return;
  }
  renderComments([], 'Loading comments…');
  try {
    const res = await omni().invoke('clickup-task-comments', { taskId: task.id });
    if (detailId === task.id) renderComments(res.comments || []);
  } catch (error) {
    if (detailId === task.id) renderComments([], `Could not load comments: ${omni().readableError(error)}`);
  }
}

function openTaskDetail(id) {
  const task = findTask(id);
  if (!task) return;
  detailId = id;
  document.getElementById('td-title').textContent = task.title;
  document.getElementById('td-meta').textContent = [
    task.project,
    task.assignees?.length ? `Assigned: ${task.assignees.join(', ')}` : 'Unassigned',
    `Priority: ${(task.priority || 'normal').replace(/^./, c => c.toUpperCase())}`,
    task.dueAt ? `Due: ${new Date(task.dueAt).toLocaleDateString()}` : '',
    task.slackChannel ? `Slack: ${task.slackChannel}` : '',
    isLive(task) ? 'Live in ClickUp' : 'Local task'
  ].filter(Boolean).join(' · ');
  document.getElementById('td-desc').textContent = task.description || 'No description.';
  renderDetailStatus(task);
  renderMembers(task);
  loadExtras(task);
  document.getElementById('td-open-clickup').hidden = !isLive(task);
  document.getElementById('td-comment-input').value = '';
  document.getElementById('task-detail-modal').hidden = false;
  loadComments(task);
}

// ---------------------------------------------------------------- task members (ClickUp assignees)
const teamMembers = task => (ws().clickupMembers || []).filter(m => !task.teamId || String(m.teamId) === String(task.teamId));

function renderMembers(task) {
  const block = document.getElementById('td-members-block');
  if (!block) return;
  block.hidden = !isLive(task);
  if (!isLive(task)) return;
  const ids = task.assigneeIds || [];
  const names = task.assignees || [];
  const chips = names.map((name, i) => {
    const chip = h('span', { class: 'member-chip' }, avatar(name, 'xs'), h('span', { text: name }));
    if (ids[i] !== undefined) {
      const remove = h('button', { type: 'button', class: 'member-chip-remove', title: `Remove ${name}`, 'aria-label': `Remove ${name}` }, icon('x'));
      remove.addEventListener('click', () => changeMembers(task, { remove: [ids[i]] }, remove));
      chip.append(remove);
    }
    return chip;
  });
  document.getElementById('td-members').replaceChildren(...(chips.length ? chips : [h('span', { class: 'muted-text', text: 'Nobody is on this task yet.' })]));
  const select = document.getElementById('td-member-select');
  const others = teamMembers(task).filter(m => !ids.map(String).includes(String(m.id)));
  select.replaceChildren(
    h('option', { value: '', text: others.length ? 'Choose someone to add…' : 'Sync ClickUp to load your team' }),
    ...others.map(m => h('option', { value: String(m.id), text: m.username || m.email })));
  select.disabled = !others.length;
}

async function changeMembers(task, change, button) {
  if (button) button.disabled = true;
  try {
    const res = await omni().invoke('clickup-task-members', { taskId: task.id, ...change });
    Object.assign(task, { assignees: res.task.assignees, assigneeIds: res.task.assigneeIds });
    omni().saveWorkspace();
    omni().renderAll();
    if (detailId === task.id) {
      renderMembers(task);
      document.getElementById('td-meta').textContent = document.getElementById('td-meta').textContent
        .replace(/Assigned: [^·]*· |Unassigned · /, task.assignees.length ? `Assigned: ${task.assignees.join(', ')} · ` : 'Unassigned · ');
    }
    toast(change.add ? 'Member added in ClickUp' : 'Member removed in ClickUp', 'success');
  } catch (error) {
    toast(`ClickUp: ${omni().readableError(error)}`, 'error');
  } finally {
    if (button) button.disabled = false;
  }
}

// ---------------------------------------------------------------- subtasks and checklists
let extras = { subtasks: [], checklists: [] };

function renderExtras(task, note = '') {
  const box = document.getElementById('td-extras');
  if (!box) return;
  box.hidden = !isLive(task);
  if (!isLive(task)) return;
  const subs = document.getElementById('td-subtasks');
  subs.replaceChildren(...(note ? [empty(note)] : extras.subtasks.length ? extras.subtasks.map(st => h('div', { class: 'sub-row' },
    h('span', { class: `status-dot status-${st.status}`, title: st.status }),
    h('div', { class: 'sub-row-info' }, h('strong', { text: st.title }), h('small', { text: st.assignees.join(', ') || 'Unassigned' })),
    omni().makePill(st.status === 'completed' ? 'Done' : st.status === 'in-progress' ? 'In Progress' : 'To Do', st.status === 'completed' ? 'pill-completed' : 'pill-todo'))) : [h('p', { class: 'muted-text', text: 'No subtasks.' })]));
  document.getElementById('td-checklists').replaceChildren(...extras.checklists.map(list => {
    const done = list.items.filter(i => i.resolved).length;
    const input = h('input', { type: 'text', maxlength: '300', placeholder: `Add to ${list.name}…` });
    const form = h('form', { class: 'inline-form' }, input, h('button', { type: 'submit', class: 'btn-secondary btn-sm', text: 'Add' }));
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const name = input.value.trim();
      if (!name) return;
      try {
        const res = await omni().invoke('clickup-checklist-item', { checklistId: list.id, name, add: true });
        list.items.push(res.item);
        renderExtras(task);
      } catch (error) { toast(`ClickUp: ${omni().readableError(error)}`, 'error'); }
    });
    return h('div', { class: 'td-checklist' },
      h('h4', { class: 'td-section-title', text: `${list.name} (${done}/${list.items.length})` }),
      ...list.items.map(item => {
        const box = h('input', { type: 'checkbox' });
        box.checked = item.resolved;
        box.addEventListener('change', async () => {
          box.disabled = true;
          try {
            await omni().invoke('clickup-checklist-item', { checklistId: list.id, itemId: item.id, resolved: box.checked });
            item.resolved = box.checked;
            renderExtras(task);
          } catch (error) {
            box.checked = !box.checked;
            toast(`ClickUp: ${omni().readableError(error)}`, 'error');
          } finally { box.disabled = false; }
        });
        return h('label', { class: `checklist-item${item.resolved ? ' done' : ''}` }, box, h('span', { text: item.name }));
      }),
      form);
  }));
}

async function loadExtras(task) {
  extras = { subtasks: [], checklists: [] };
  if (!isLive(task)) { renderExtras(task); return; }
  renderExtras(task, 'Loading subtasks…');
  try {
    const res = await omni().invoke('clickup-task-extras', { taskId: task.id });
    if (detailId !== task.id) return;
    extras = res;
    renderExtras(task);
  } catch (error) {
    if (detailId === task.id) renderExtras(task, `Could not load subtasks: ${omni().readableError(error)}`);
  }
}

async function addSubtask(e) {
  e.preventDefault();
  const task = findTask(detailId);
  const input = document.getElementById('td-subtask-input');
  const title = input.value.trim();
  if (!task || !title) return;
  try {
    const res = await omni().invoke('clickup-create-subtask', { taskId: task.id, title });
    input.value = '';
    extras.subtasks.push(res.subtask);
    renderExtras(task);
    toast('Subtask added in ClickUp', 'success');
  } catch (error) { toast(`ClickUp: ${omni().readableError(error)}`, 'error'); }
}

// ---------------------------------------------------------------- edit and delete
const dateInput = iso => (iso ? new Date(new Date(iso).getTime() - new Date(iso).getTimezoneOffset() * 60000).toISOString().slice(0, 10) : '');

function editTask() {
  const task = findTask(detailId);
  if (!task) return;
  const title = h('input', { type: 'text', maxlength: '300', value: task.title, required: true });
  const desc = h('textarea', { rows: '4', maxlength: '5000' });
  desc.value = task.description || '';
  const priority = h('select', {}, ['urgent', 'high', 'normal', 'low'].map(p => h('option', { value: p, text: p[0].toUpperCase() + p.slice(1) })));
  priority.value = task.priority || 'normal';
  const due = h('input', { type: 'date', value: dateInput(task.dueAt) });
  const field = (label, control) => h('label', {}, h('span', { text: label }), control);
  const dialog = openDialog('Edit task', [field('Title', title), h('div', { class: 'form-grid-2' }, field('Priority', priority), field('Due date', due)), field('Description', desc)], [{
    label: 'Save', primary: true, run: async () => {
      const values = { title: title.value.trim(), description: desc.value.trim(), priority: priority.value, dueDate: due.value };
      if (!values.title) { toast('Task title is required.', 'error'); return; }
      try {
        if (isLive(task)) {
          const res = await omni().invoke('clickup-update-task', { taskId: task.id, ...values });
          Object.assign(task, res.task);
        } else {
          Object.assign(task, { title: values.title, description: values.description, priority: values.priority, dueAt: values.dueDate ? new Date(`${values.dueDate}T12:00:00`).toISOString() : '' });
        }
        omni().saveWorkspace();
        omni().renderAll();
        dialog.close();
        openTaskDetail(task.id);
        toast(isLive(task) ? 'Task updated in ClickUp' : 'Task updated', 'success');
      } catch (error) { toast(`ClickUp: ${omni().readableError(error)}`, 'error'); }
    }
  }]);
}

async function deleteTask() {
  const task = findTask(detailId);
  if (!task) return;
  const ok = await confirmDialog({
    title: 'Delete this task?',
    message: isLive(task) ? `"${task.title}" is deleted in ClickUp for everyone, with its subtasks and comments.` : `"${task.title}" is removed from OmniDesk.`,
    confirmText: 'Delete task'
  });
  if (!ok) return;
  try {
    if (isLive(task)) await omni().invoke('clickup-delete-task', { taskId: task.id });
    ws().clickupTasks = ws().clickupTasks.filter(t => t.id !== task.id);
    document.getElementById('task-detail-modal').hidden = true;
    detailId = null;
    omni().saveWorkspace();
    omni().renderAll();
    toast('Task deleted', 'success');
  } catch (error) { toast(`ClickUp: ${omni().readableError(error)}`, 'error'); }
}

async function addComment(e) {
  e.preventDefault();
  const task = findTask(detailId);
  const input = document.getElementById('td-comment-input');
  const text = input.value.trim();
  if (!task || !text) return;
  input.value = '';
  const author = document.getElementById('profile-display-name')?.textContent || 'You';
  if (!isLive(task)) {
    task.comments = [...(task.comments || []), { author, text, time: new Date().toISOString() }];
    omni().saveWorkspace();
    renderComments(task.comments);
    return;
  }
  try {
    await omni().invoke('update-clickup-task', { taskId: task.id, comment: text });
    toast('Comment posted to ClickUp', 'success');
    loadComments(task);
  } catch (error) {
    input.value = text;
    toast(`Comment failed: ${omni().readableError(error)}`, 'error');
  }
}

function bind() {
  document.getElementById('cu-view-toggle')?.addEventListener('click', e => {
    const btn = e.target.closest('.filter-pill');
    if (!btn) return;
    view = btn.dataset.view;
    localStorage.setItem('omnidesk-clickup-view', view);
    renderBoard();
  });
  document.getElementById('cu-task-search')?.addEventListener('input', () => window.omni?.renderAll({ background: true }));
  document.getElementById('td-comment-form')?.addEventListener('submit', addComment);
  document.getElementById('td-subtask-form')?.addEventListener('submit', addSubtask);
  document.getElementById('td-edit')?.addEventListener('click', editTask);
  document.getElementById('td-delete')?.addEventListener('click', deleteTask);
  document.getElementById('td-member-form')?.addEventListener('submit', e => {
    e.preventDefault();
    const task = findTask(detailId);
    const value = document.getElementById('td-member-select').value;
    if (task && value) changeMembers(task, { add: [Number(value)] }, e.submitter);
  });
  document.getElementById('td-open-clickup')?.addEventListener('click', () => {
    const task = findTask(detailId);
    if (task?.rawId) openExternal(`https://app.clickup.com/t/${encodeURIComponent(task.rawId)}`);
  });
}

function render() {
  if (!window.omni) return;
  renderBoard();
  renderWorkload();
  renderPriority();
}

module.exports = { bind, render, setTaskStatus, openTaskDetail, taskMatches };
});
