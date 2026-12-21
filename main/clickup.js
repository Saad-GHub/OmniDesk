// ClickUp: workspace sync, creating tasks, status changes and comments.
const { apiJson, jsonBody, collectPages, mapLimit } = require('./api');
const { recordActivity } = require('./db');
const { handle, requireUser } = require('./ipc');
const { accessToken, markSynced } = require('./accounts');

const API = 'https://api.clickup.com/api/v2';
const TASKS_PER_PAGE = 100; // fixed by ClickUp
const MAX_TASKS = 1500;
const id = value => encodeURIComponent(String(value));
const isoFromMs = value => (value ? new Date(Number(value)).toISOString() : '');

function toLocalStatus(status) {
  const name = String(status?.status || 'to do').toLowerCase();
  if (['closed', 'done'].includes(status?.type) || /complete|done|closed/.test(name)) return 'completed';
  return /progress|review|active|doing/.test(name) ? 'in-progress' : 'todo';
}

function toTask(task, team) {
  const project = task.list?.name || team.name || 'ClickUp Workspace';
  return {
    id: `cu-${task.id}`,
    rawId: task.id,
    teamId: team.id,
    listId: task.list?.id || '',
    title: task.name,
    project,
    status: toLocalStatus(task.status),
    priority: (task.priority?.priority || 'normal').toLowerCase(),
    description: (task.text_content || task.description || `Synced from ClickUp (${team.name})`).slice(0, 600),
    assignees: (task.assignees || []).map(a => a.username || a.email).filter(Boolean),
    slackChannel: `#proj-${project.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`,
    createdAt: isoFromMs(task.date_created),
    completedAt: isoFromMs(task.date_done || task.date_closed),
    dueAt: isoFromMs(task.due_date),
    source: 'clickup-live'
  };
}

async function syncTeam(team, token, warnings) {
  const projects = [];
  const warn = (what, error) => warnings.push(`${what}: ${error.message}`);
  const addLists = (lists, space, folder) => {
    for (const list of lists || []) {
      projects.push({ id: `cu-list-${list.id}`, rawId: list.id, teamId: team.id, name: folder ? `${folder} / ${list.name}` : list.name, space: space.name, workspace: team.name });
    }
  };

  try {
    const { spaces = [] } = await apiJson(`${API}/team/${id(team.id)}/space?archived=false`, token);
    await mapLimit(spaces, 3, async space => {
      try {
        const [loose, foldered] = await Promise.all([
          apiJson(`${API}/space/${id(space.id)}/list?archived=false`, token),
          apiJson(`${API}/space/${id(space.id)}/folder?archived=false`, token)
        ]);
        addLists(loose.lists, space);
        for (const folder of foldered.folders || []) addLists(folder.lists, space, folder.name);
      } catch (error) { warn(`Lists in "${space.name}"`, error); }
    });
  } catch (error) { warn(`Spaces in "${team.name}"`, error); }

  let tasks = [];
  try {
    const result = await collectPages(async (page = 0) => {
      const data = await apiJson(`${API}/team/${id(team.id)}/task?subtasks=true&include_closed=true&page=${page}`, token);
      const items = data.tasks || [];
      return { items, next: items.length === TASKS_PER_PAGE && data.last_page !== true ? page + 1 : undefined };
    }, MAX_TASKS);
    tasks = result.items.map(task => toTask(task, team));
    if (result.truncated) warnings.push(`"${team.name}" has more than ${MAX_TASKS} tasks; the first ${MAX_TASKS} are shown.`);
  } catch (error) { warn(`Tasks in "${team.name}"`, error); }

  projects.sort((a, b) => `${a.space}/${a.name}`.localeCompare(`${b.space}/${b.name}`));
  return { projects, tasks };
}

handle('sync-clickup', async () => {
  const token = await accessToken('clickup');
  const { teams = [] } = await apiJson(`${API}/team`, token);
  const warnings = [];
  const projects = [];
  const tasks = [];
  const members = [];
  for (const team of teams) {
    for (const { user } of team.members || []) {
      if (user) members.push({ id: user.id, username: user.username || user.email, email: user.email || '', teamId: team.id });
    }
    const result = await syncTeam(team, token, warnings);
    projects.push(...result.projects);
    tasks.push(...result.tasks);
  }
  // Everything failed: report it instead of replacing the saved data with nothing.
  if (warnings.length && !projects.length && !tasks.length) throw new Error(warnings[0]);
  return { teams: teams.map(t => ({ id: t.id, name: t.name })), projects, members, tasks, warnings, syncedAt: markSynced('clickup') };
});

/** Picks the list's own status name for To Do / In Progress / Completed. */
function pickClickUpStatus(statuses, target) {
  const list = (statuses || []).slice().sort((a, b) => (a.orderindex ?? 0) - (b.orderindex ?? 0));
  const byName = re => list.find(s => re.test(String(s.status || '')));
  if (target === 'completed') return list.find(s => s.type === 'closed') || list.find(s => s.type === 'done') || byName(/complete|done|closed/i);
  if (target === 'in-progress') return byName(/progress|doing|active|review/i) || list.find(s => s.type === 'custom');
  return list.find(s => s.type === 'open') || byName(/to ?do|open|backlog/i) || list[0];
}

const PRIORITY = { urgent: 1, high: 2, normal: 3, low: 4 };

handle('clickup-create-task', async ({ projectId, title, description, status, priority, dueDate }) => {
  requireUser();
  const name = String(title || '').trim().slice(0, 300);
  if (!name) throw new Error('Task title is required.');
  if (!String(projectId || '').startsWith('cu-list-')) throw new Error('Choose a ClickUp project for the task.');
  const token = await accessToken('clickup');
  const listId = String(projectId).slice('cu-list-'.length);
  const list = await apiJson(`${API}/list/${id(listId)}`, token);
  const chosen = ['in-progress', 'completed'].includes(status) ? pickClickUpStatus(list.statuses, status) : null;
  const due = dueDate ? new Date(`${dueDate}T12:00:00`).getTime() : NaN;
  const created = await apiJson(`${API}/list/${id(listId)}/task`, token, jsonBody('POST', {
    name,
    description: String(description || '').slice(0, 5000),
    ...(PRIORITY[priority] ? { priority: PRIORITY[priority] } : {}),
    ...(chosen ? { status: chosen.status } : {}),
    ...(Number.isFinite(due) ? { due_date: due } : {})
  }));
  await recordActivity('clickup', 'Created ClickUp task', `${name} in ${list.name}`);
  return { task: toTask({ ...created, list: { id: listId, name: list.name } }, { id: created.team_id || '', name: list.name }) };
});

handle('clickup-set-task-status', async ({ taskId, status }) => {
  if (!String(taskId || '').startsWith('cu-') || !['todo', 'in-progress', 'completed'].includes(status)) return { updated: false };
  const token = await accessToken('clickup');
  const rawId = String(taskId).slice(3);
  const task = await apiJson(`${API}/task/${id(rawId)}`, token);
  const list = await apiJson(`${API}/list/${id(task.list?.id)}`, token);
  const chosen = pickClickUpStatus(list.statuses, status);
  if (!chosen) throw new Error('This ClickUp list has no matching status.');
  await apiJson(`${API}/task/${id(rawId)}`, token, jsonBody('PUT', { status: chosen.status }));
  await recordActivity('clickup', 'Moved ClickUp task', `${task.name} → ${chosen.status}`);
  return { updated: true, status: chosen.status };
});

handle('update-clickup-task', async ({ taskId, comment }) => {
  requireUser();
  if (!String(taskId).startsWith('cu-')) return { updated: false };
  const text = String(comment || '').trim().slice(0, 5000);
  if (!text) return { updated: false };
  const token = await accessToken('clickup');
  await apiJson(`${API}/task/${id(String(taskId).slice(3))}/comment`, token, jsonBody('POST', { comment_text: text }));
  return { updated: true };
});

handle('clickup-task-comments', async ({ taskId }) => {
  if (!String(taskId || '').startsWith('cu-')) return { comments: [], live: false };
  const token = await accessToken('clickup');
  const res = await apiJson(`${API}/task/${id(String(taskId).slice(3))}/comment`, token);
  return {
    live: true,
    comments: (res.comments || []).map(c => ({
      id: c.id,
      author: c.user?.username || c.user?.email || 'ClickUp user',
      text: c.comment_text || '',
      time: isoFromMs(c.date)
    }))
  };
});
