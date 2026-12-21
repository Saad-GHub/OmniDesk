omniDefine('clickup', function (module, require) {
// ClickUp page additions: Kanban board with drag-to-update, task detail (comments),
// team workload and the urgent/high priority list.
const { h, icon, avatar, toast, openExternal, empty, dropZone, draggable, setActivePill } = require('./shared');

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

  const tasks = ws().clickupTasks || [];
  board.replaceChildren(...COLUMNS.map(col => {
    const items = tasks.filter(t => t.status === col.id);
    const column = h('section', { class: `kanban-col status-${col.id}` },
      h('header', { class: 'kanban-col-head' }, icon(col.icon, 'mini-icon'), h('span', { text: col.label }), h('b', { text: String(items.length) })),
      h('div', { class: 'kanban-col-body' }, items.length ? items.map(taskCard) : h('div', { class: 'kanban-empty', text: 'Drop tasks here' }))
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
  box.replaceChildren(...rows.map(([name, n]) => h('div', { class: 'workload-row' },
    avatar(name, 'sm'),
    h('div', { class: 'workload-body' },
      h('div', { class: 'funnel-meta' }, h('span', { text: name }), h('strong', { text: `${n} open` })),
      h('div', { class: 'progress-track' }, h('div', { class: `progress-fill ${n >= 5 ? 'fill-slack' : 'fill-clickup'}`, style: `width:${Math.round((n / max) * 100)}%` }))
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
    `Priority: ${task.priority || 'normal'}`,
    task.dueAt ? `Due: ${new Date(task.dueAt).toLocaleDateString()}` : '',
    task.slackChannel ? `Slack: ${task.slackChannel}` : '',
    isLive(task) ? 'Live in ClickUp' : 'Local task'
  ].filter(Boolean).join(' · ');
  document.getElementById('td-desc').textContent = task.description || 'No description.';
  renderDetailStatus(task);
  document.getElementById('td-open-clickup').hidden = !isLive(task);
  document.getElementById('td-comment-input').value = '';
  document.getElementById('task-detail-modal').hidden = false;
  loadComments(task);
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
  document.getElementById('td-comment-form')?.addEventListener('submit', addComment);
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

module.exports = { bind, render, setTaskStatus, openTaskDetail };
});
