// ClickUp: workspace sync, creating, editing, deleting and joining tasks, members, subtasks,
// checklists, status changes and comments.
const { apiJson, jsonBody, collectPages, mapLimit } = require('./api');
const { recordActivity } = require('./db');
const { handle, requireUser, requirePermission } = require('./ipc');
const { accessToken, markSynced } = require('./accounts');
const { parseTaskRef } = require('./clickup-link');
const { createRequest, listRequests, openRequest, finishRequest } = require('./access-requests');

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
    customId: task.custom_id || '',
    teamId: team.id || task.team_id || '',
    listId: task.list?.id || '',
    title: task.name,
    project,
    status: toLocalStatus(task.status),
    priority: (task.priority?.priority || 'normal').toLowerCase(),
    description: (task.text_content || task.description || `Synced from ClickUp (${team.name})`).slice(0, 600),
    assignees: (task.assignees || []).map(a => a.username || a.email).filter(Boolean),
    assigneeIds: (task.assignees || []).map(a => a.id).filter(v => v !== undefined),
    slackChannel: `#proj-${project.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`,
    createdAt: isoFromMs(task.date_created),
    completedAt: isoFromMs(task.date_done || task.date_closed),
    dueAt: isoFromMs(task.due_date),
    source: 'clickup-live'
  };
}

async function syncTeam(team, token, warnings) {
  const projects = [];
  const spaceRows = [];
  const warn = (what, error) => warnings.push(`${what}: ${error.message}`);
  const addLists = (lists, space, folder) => {
    for (const list of lists || []) {
      projects.push({ id: `cu-list-${list.id}`, rawId: list.id, teamId: team.id, name: folder ? `${folder} / ${list.name}` : list.name, space: space.name, workspace: team.name });
    }
  };

  try {
    const { spaces = [] } = await apiJson(`${API}/team/${id(team.id)}/space?archived=false`, token);
    for (const space of spaces) spaceRows.push({ id: String(space.id), name: space.name, teamId: team.id, workspace: team.name });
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
  return { projects, tasks, spaces: spaceRows };
}

handle('sync-clickup', async () => {
  const token = await accessToken('clickup');
  const { teams = [] } = await apiJson(`${API}/team`, token);
  const warnings = [];
  const projects = [];
  const tasks = [];
  const members = [];
  const spaces = [];
  for (const team of teams) {
    for (const { user } of team.members || []) {
      if (user) members.push({ id: user.id, username: user.username || user.email, email: user.email || '', teamId: team.id });
    }
    const result = await syncTeam(team, token, warnings);
    projects.push(...result.projects);
    tasks.push(...result.tasks);
    spaces.push(...result.spaces);
  }
  // Everything failed: report it instead of replacing the saved data with nothing.
  if (warnings.length && !projects.length && !tasks.length) throw new Error(warnings[0]);
  return { teams: teams.map(t => ({ id: t.id, name: t.name })), projects, members, spaces, tasks, warnings, syncedAt: markSynced('clickup') };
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

/** ClickUp user IDs are numbers; anything else is dropped. */
const userIds = list => [...new Set((Array.isArray(list) ? list : []).map(Number).filter(n => Number.isInteger(n) && n > 0))].slice(0, 50);

handle('clickup-create-task', async ({ projectId, title, description, status, priority, dueDate, assignees }) => {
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
    ...(Number.isFinite(due) ? { due_date: due } : {}),
    ...(userIds(assignees).length ? { assignees: userIds(assignees) } : {})
  }));
  await recordActivity('clickup', 'Created ClickUp task', `${name} in ${list.name}`);
  return { task: toTask({ ...created, list: { id: listId, name: list.name } }, { id: created.team_id || '', name: list.name }) };
});

// A new Space for a new list, from the New task dialog. ClickUp lets only Workspace owners and
// admins (and members their settings allow) make Spaces.
handle('clickup-create-space', async ({ teamId, name }) => {
  await requirePermission('clickup.space.create');
  const spaceName = String(name || '').trim().slice(0, 100);
  if (!spaceName) throw new Error('Space name is required.');
  if (!/^[\w-]{1,40}$/.test(String(teamId || ''))) throw new Error('Choose a ClickUp Workspace for the Space.');
  const token = await accessToken('clickup');
  let space;
  try {
    space = await apiJson(`${API}/team/${id(teamId)}/space`, token, jsonBody('POST', { name: spaceName, multiple_assignees: true }));
  } catch (error) {
    if (error.status === 401 || error.status === 403) throw new Error('Your ClickUp role cannot create Spaces in this Workspace. Ask a Workspace owner or admin.', { cause: error });
    throw error;
  }
  if (!space?.id) throw new Error('ClickUp did not create the Space. Try again.');
  await recordActivity('clickup', 'Created ClickUp Space', spaceName);
  return { space: { id: String(space.id), name: space.name || spaceName, teamId } };
});

// A new list straight from the New task dialog. ClickUp puts a list in a Space (folderless here).
handle('clickup-create-list', async ({ spaceId, name }) => {
  await requirePermission('clickup.list.create');
  const listName = String(name || '').trim().slice(0, 200);
  if (!listName) throw new Error('List name is required.');
  if (!/^[\w-]{1,40}$/.test(String(spaceId || ''))) throw new Error('Choose a ClickUp Space for the list.');
  const token = await accessToken('clickup');
  const space = await apiJson(`${API}/space/${id(spaceId)}`, token);
  let list;
  try {
    list = await apiJson(`${API}/space/${id(spaceId)}/list`, token, jsonBody('POST', { name: listName }));
  } catch (error) {
    if (error.status === 401 || error.status === 403) throw new Error(`You are not allowed to create lists in "${space.name}". Ask a ClickUp admin of that Space.`, { cause: error });
    throw error;
  }
  if (!list?.id) throw new Error('ClickUp did not create the list. Try again.');
  await recordActivity('clickup', 'Created ClickUp list', `${listName} in ${space.name}`);
  const teamId = space.team_id || space.team?.id || '';
  return { project: { id: `cu-list-${list.id}`, rawId: list.id, teamId, name: list.name || listName, space: space.name, workspace: '' } };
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

// ---------------------------------------------------------------- members and joining
const me = async token => (await apiJson(`${API}/user`, token)).user;

/** Reads a task by its ID or custom ID. Custom IDs need the Workspace, so each one is tried. */
async function readTask(token, ref) {
  if (ref.id) return apiJson(`${API}/task/${id(ref.id)}`, token);
  const teams = ref.team ? [{ id: ref.team }] : (await apiJson(`${API}/team`, token)).teams || [];
  let last = null;
  for (const team of teams) {
    try {
      return await apiJson(`${API}/task/${id(ref.customId)}?custom_task_ids=true&team_id=${id(team.id)}`, token);
    } catch (error) { last = error; }
  }
  throw last || new Error('Task not found.');
}

const noAccess = error => [401, 403, 404].includes(error.status) || /not found|not authorized|no access|access denied|OAUTH_0(19|23|27)/i.test(error.message);
const refOf = rawId => parseTaskRef(String(rawId || '').replace(/^cu-/, ''));

async function asTask(token, task) {
  const { teams = [] } = await apiJson(`${API}/team`, token).catch(() => ({}));
  const team = teams.find(t => String(t.id) === String(task.team_id)) || { id: task.team_id || '', name: '' };
  return toTask(task, team);
}

// Joining a task means becoming one of its assignees, as in ClickUp. Without access to its
// space, OmniDesk offers a join request that someone who can open the task approves.
handle('clickup-join-task', async ({ task: input }) => {
  requireUser();
  const ref = parseTaskRef(input);
  if (!ref) throw new Error('Paste a ClickUp task link, or type the task ID, such as 86b0x1y2z or DEV-123.');
  const token = await accessToken('clickup');
  const user = await me(token);
  let task;
  try {
    task = await readTask(token, ref);
  } catch (error) {
    if (noAccess(error)) return { canRequest: { taskId: ref.id || ref.customId, teamId: ref.team || '', reason: 'OmniDesk cannot open this task with your ClickUp account. It may be in a space you are not part of.' } };
    throw error;
  }
  const already = (task.assignees || []).some(a => String(a.id) === String(user.id));
  if (!already) {
    await apiJson(`${API}/task/${id(task.id)}`, token, jsonBody('PUT', { assignees: { add: [user.id], rem: [] } }));
    task.assignees = [...(task.assignees || []), user];
    await recordActivity('clickup', 'Joined ClickUp task', task.name);
  }
  return { task: await asTask(token, task), already };
});

handle('clickup-task-members', async ({ taskId, add, remove }) => {
  requireUser();
  if (!String(taskId || '').startsWith('cu-')) throw new Error('Members can only be changed on ClickUp tasks.');
  const adds = userIds(add);
  const rems = userIds(remove);
  if (!adds.length && !rems.length) throw new Error('Choose someone to add or remove.');
  const token = await accessToken('clickup');
  const rawId = String(taskId).slice(3);
  await apiJson(`${API}/task/${id(rawId)}`, token, jsonBody('PUT', { assignees: { add: adds, rem: rems } }));
  const task = await apiJson(`${API}/task/${id(rawId)}`, token);
  await recordActivity('clickup', 'Changed task members', task.name);
  return { task: await asTask(token, task) };
});

handle('clickup-request-join', async ({ taskId, teamId, note }) => {
  const ref = refOf(taskId);
  if (!ref) throw new Error('This is not a ClickUp task ID.');
  const token = await accessToken('clickup');
  const user = await me(token);
  return createRequest('clickup', { teamId: teamId || ref.team || '', targetId: ref.id || ref.customId, externalId: user.id, label: user.username || user.email, email: user.email, note });
});

handle('clickup-requests', async () => {
  const token = await accessToken('clickup');
  const { teams = [] } = await apiJson(`${API}/team`, token);
  return listRequests('clickup', teams.map(t => t.id));
});

// Someone outside the task's Workspace has to be invited to it first. ClickUp emails them, and the
// invite may take a paid seat, so OmniDesk asks the approver before doing it (invite: true).
handle('clickup-approve-request', async ({ requestId, invite }) => {
  const { request, externalId } = await openRequest(requestId, 'clickup');
  const token = await accessToken('clickup');
  let task;
  try {
    task = await readTask(token, refOf(request.TargetID) || { id: request.TargetID });
  } catch (error) {
    if (noAccess(error)) throw new Error('You cannot open this task in ClickUp either, so you cannot add people to it.', { cause: error });
    throw error;
  }
  let userId = Number(externalId);
  const { teams = [] } = await apiJson(`${API}/team`, token);
  const team = teams.find(t => String(t.id) === String(task.team_id));
  const inTeam = !team || (team.members || []).some(m => String(m.user?.id) === String(userId));
  const who = request.RequesterLabel || request.RequesterName;
  if (!inTeam) {
    if (!request.RequesterEmail) throw new Error(`${who} is not in the "${team.name}" ClickUp Workspace, and their email is not known. Invite them in ClickUp first.`);
    if (!invite) return { needsInvite: { email: request.RequesterEmail, workspace: team.name, who } };
    try {
      const invited = await apiJson(`${API}/team/${id(team.id)}/user`, token, jsonBody('POST', { email: request.RequesterEmail, admin: false }));
      userId = Number(invited?.user?.id || invited?.team?.members?.find(m => String(m.user?.email || '').toLowerCase() === request.RequesterEmail.toLowerCase())?.user?.id || userId);
      await recordActivity('clickup', 'Invited to ClickUp Workspace', `${request.RequesterEmail} → ${team.name}`);
    } catch (error) {
      throw new Error(`ClickUp did not accept the invite: ${error.message}. Inviting people may need a Workspace admin or a paid plan.`, { cause: error });
    }
  }
  try {
    await apiJson(`${API}/task/${id(task.id)}`, token, jsonBody('PUT', { assignees: { add: [userId], rem: [] } }));
  } catch (error) {
    if (error.status === 400) throw new Error(`${request.RequesterLabel || request.RequesterName} could not be added. Check that they are in this ClickUp Workspace and can see this space.`, { cause: error });
    throw error;
  }
  const recorded = await finishRequest(request.RequestID, 'approved', `${request.RequesterName} → ${task.name} (ClickUp)`);
  if (!recorded) throw new Error('Someone else answered this request first.');
  return { approved: true, task: task.name, invited: !inTeam };
});

// ---------------------------------------------------------------- editing a task
const liveId = taskId => {
  if (!String(taskId || '').startsWith('cu-')) throw new Error('This is not a ClickUp task.');
  return String(taskId).slice(3);
};

handle('clickup-update-task', async ({ taskId, title, description, priority, dueDate }) => {
  requireUser();
  const rawId = liveId(taskId);
  const name = String(title || '').trim().slice(0, 300);
  if (!name) throw new Error('Task title is required.');
  const due = dueDate ? new Date(`${dueDate}T12:00:00`).getTime() : null;
  if (dueDate && !Number.isFinite(due)) throw new Error('The due date is not valid.');
  const token = await accessToken('clickup');
  await apiJson(`${API}/task/${id(rawId)}`, token, jsonBody('PUT', {
    name,
    description: String(description || '').slice(0, 5000),
    priority: PRIORITY[priority] || null,
    due_date: due
  }));
  const task = await apiJson(`${API}/task/${id(rawId)}`, token);
  await recordActivity('clickup', 'Edited ClickUp task', name);
  return { task: await asTask(token, task) };
});

handle('clickup-delete-task', async ({ taskId }) => {
  await requirePermission('clickup.task.delete');
  const rawId = liveId(taskId);
  const token = await accessToken('clickup');
  const task = await apiJson(`${API}/task/${id(rawId)}`, token).catch(() => ({ name: rawId }));
  await apiJson(`${API}/task/${id(rawId)}`, token, { method: 'DELETE' });
  await recordActivity('clickup', 'Deleted ClickUp task', task.name);
  return { deleted: true };
});

handle('clickup-task-extras', async ({ taskId }) => {
  const rawId = liveId(taskId);
  const token = await accessToken('clickup');
  const task = await apiJson(`${API}/task/${id(rawId)}?include_subtasks=true`, token);
  return {
    subtasks: (task.subtasks || []).map(t => ({ id: `cu-${t.id}`, title: t.name, status: toLocalStatus(t.status), assignees: (t.assignees || []).map(a => a.username || a.email).filter(Boolean) })),
    checklists: (task.checklists || []).map(c => ({
      id: c.id,
      name: c.name,
      items: (c.items || []).slice().sort((a, b) => (a.orderindex ?? 0) - (b.orderindex ?? 0)).map(i => ({ id: i.id, name: i.name, resolved: Boolean(i.resolved) }))
    }))
  };
});

handle('clickup-create-subtask', async ({ taskId, title }) => {
  requireUser();
  const rawId = liveId(taskId);
  const name = String(title || '').trim().slice(0, 300);
  if (!name) throw new Error('Write the subtask first.');
  const token = await accessToken('clickup');
  const parent = await apiJson(`${API}/task/${id(rawId)}`, token);
  const created = await apiJson(`${API}/list/${id(parent.list?.id)}/task`, token, jsonBody('POST', { name, parent: rawId }));
  await recordActivity('clickup', 'Added subtask', `${name} under ${parent.name}`);
  return { subtask: { id: `cu-${created.id}`, title: created.name || name, status: toLocalStatus(created.status), assignees: [] } };
});

handle('clickup-checklist-item', async ({ checklistId, itemId, resolved, name, add }) => {
  requireUser();
  if (!/^[\w-]{3,64}$/.test(String(checklistId || ''))) throw new Error('This checklist is not valid.');
  const token = await accessToken('clickup');
  if (add) {
    const text = String(name || '').trim().slice(0, 300);
    if (!text) throw new Error('Write the checklist item first.');
    const res = await apiJson(`${API}/checklist/${id(checklistId)}/checklist_item`, token, jsonBody('POST', { name: text }));
    const item = (res.checklist?.items || []).find(i => i.name === text) || { id: '', name: text };
    return { item: { id: item.id, name: item.name, resolved: false } };
  }
  if (!/^[\w-]{3,64}$/.test(String(itemId || ''))) throw new Error('This checklist item is not valid.');
  await apiJson(`${API}/checklist/${id(checklistId)}/checklist_item/${id(itemId)}`, token, jsonBody('PUT', { resolved: Boolean(resolved) }));
  return { updated: true };
});
