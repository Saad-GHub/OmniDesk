omniDefine('home', function (module, require) {
// Home page: counters, latest pipeline run, sprint breakdown and onboarding checklists.
const app = require('./app');
const { h, icon, empty, openDialog, toast, timeAgo } = require('./shared');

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
    setTimeout(() => { button.textContent = 'Copy welcome'; }, 1400);
  } catch { toast('Could not copy to the clipboard.', 'error'); }
}

const openHires = new Set(); // hire cards opened to show their checklist

function workerCard(worker) {
  const total = worker.checklist.length;
  const done = worker.checklist.filter(s => s.done).length;
  const pct = total ? Math.round((done / total) * 100) : 100;
  const isOpen = openHires.has(worker.id);
  const toggle = () => { if (isOpen) openHires.delete(worker.id); else openHires.add(worker.id); renderHires(); };
  const addInput = h('input', { type: 'text', placeholder: 'Add a step for this person…', maxlength: '120', 'aria-label': `Add an onboarding step for ${worker.name}` });
  const head = h('div', { class: 'worker-head' },
    h('div', { class: 'sub-row-info' },
      h('strong', { text: `${worker.name} · ${worker.role}` }),
      h('small', { text: `${worker.hiredAt ? `Hired ${new Date(worker.hiredAt).toLocaleDateString([], { day: 'numeric', month: 'short' })} · ` : ''}${worker.clickupProject} · ${worker.slackChannel || 'not in Slack yet'}` })),
    h('div', { class: 'sub-row-actions' },
      app.makePill(`${done}/${total} done`, pct === 100 ? 'pill-hired' : 'pill-in-progress'),
      h('button', { type: 'button', class: 'btn-text btn-sm', 'aria-expanded': String(isOpen), text: isOpen ? 'Hide' : 'Checklist', on: { click: toggle } })));
  const track = h('div', { class: 'progress-track' }, h('div', { class: 'progress-fill fill-done', style: `width:${pct}%` }));
  if (!isOpen) return h('div', { class: 'worker-card is-closed' }, head, track);
  return h('div', { class: 'worker-card' },
    head, track,
    h('div', { class: 'worker-tools' }, h('button', { type: 'button', class: 'btn-text btn-sm', text: 'Copy welcome', on: { click: e => copyWelcome(worker, e.currentTarget) } })),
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
  const steps = [...app.workspace.onboardingTemplate];
  const list = h('div', { class: 'template-list', role: 'list' });
  const draw = focusIndex => {
    list.replaceChildren(...steps.map((step, i) => {
      const input = h('input', { type: 'text', value: step, maxlength: '120', 'aria-label': `Step ${i + 1}`, on: { input: e => { steps[i] = e.target.value; } } });
      const move = (dir, label, glyph) => h('button', { type: 'button', class: 'icon-btn icon-btn-sm', title: label, 'aria-label': `${label}: ${step || `step ${i + 1}`}`, disabled: dir < 0 ? i === 0 : i === steps.length - 1,
        on: { click: () => { const j = i + dir; [steps[i], steps[j]] = [steps[j], steps[i]]; draw(j); } } }, icon(glyph, 'mini-icon'));
      return h('div', { class: 'template-row', role: 'listitem' },
        h('span', { class: 'template-num', text: String(i + 1) }), input,
        move(-1, 'Move up', 'arrow-up'), move(1, 'Move down', 'arrow-down'),
        h('button', { type: 'button', class: 'icon-btn icon-btn-sm', title: 'Remove step', 'aria-label': `Remove ${step || `step ${i + 1}`}`, on: { click: () => { steps.splice(i, 1); draw(Math.min(i, steps.length - 1)); } } }, icon('trash-2', 'mini-icon')));
    }));
    if (!steps.length) list.append(empty('No steps yet. Add the first one below.'));
    if (focusIndex !== undefined) list.querySelectorAll('input')[focusIndex]?.focus();
  };
  const addInput = h('input', { type: 'text', maxlength: '120', placeholder: 'e.g. Meet your buddy', 'aria-label': 'New step' });
  const add = () => { const v = addInput.value.trim(); if (!v || steps.length >= 50) return; steps.push(v); addInput.value = ''; draw(); addInput.focus(); };
  addInput.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
  draw();
  const dialog = openDialog('Onboarding checklist for new hires', [
    h('p', { class: 'modal-sub', text: 'Every new hire starts with these steps, plus the ClickUp and Slack steps. People already hired keep their current list.' }),
    list,
    h('div', { class: 'template-add' }, addInput, h('button', { type: 'button', class: 'btn-secondary btn-sm', text: 'Add step', on: { click: add } }))
  ], [{
    label: 'Save', primary: true, run: () => {
      app.workspace.onboardingTemplate = steps.map(line => String(line).trim().slice(0, 120)).filter(Boolean).slice(0, 50);
      app.saveWorkspace();
      dialog.close();
      toast('Checklist saved', 'success');
    }
  }]);
}
document.getElementById('btn-edit-onboarding').addEventListener('click', editTemplate);

// ---------------------------------------------------------------- render
const SHORT_LIST = 4;
let showAllHires = false;
/** People still being onboarded come first; the rest stay behind "Show more". */
function renderHires() {
  const isDone = worker => worker.checklist.every(step => step.done);
  const hires = [...app.workspace.hiredWorkers].sort((a, b) => isDone(a) - isDone(b));
  const rows = (showAllHires ? hires : hires.slice(0, SHORT_LIST)).map(workerCard);
  if (hires.length > SHORT_LIST) {
    rows.push(h('button', {
      type: 'button', class: 'btn-text list-toggle', text: showAllHires ? 'Show fewer' : `Show ${hires.length - SHORT_LIST} more`,
      on: { click: () => { showAllHires = !showAllHires; renderHires(); } }
    }));
  }
  queueBalance();
  document.getElementById('home-pipeline-log').replaceChildren(...(rows.length ? rows : [empty('Nobody hired yet. New hires and their checklists appear here.')]));
}

function renderLastHire() {
  const run = app.workspace.lastPipelineRun;
  setText('pipeline-last-run', run ? `Last hire: ${run.name} (${run.role}), ${run.clickupProject}${run.slackChannel ? `, ${run.slackChannel}` : ''}` : 'Every candidate, from first contact to Slack');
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
    segment.style.visibility = length ? '' : 'hidden'; // round ends would still draw a dot
    segment.style.strokeDashoffset = String(-offset);
    offset += length;
    setText(`leg-${name}`, value);
  }
  setText('donut-center-pct', total ? `${Math.round((segments[0][1] / total) * 100)}%` : '0%');
  setText('chart-sprint-summary', total ? `${total} total tasks` : 'No tasks synced yet');
}

// ---------------------------------------------------------------- greeting, my tasks, channels, activity
function renderGreeting() {
  const hour = new Date().getHours();
  const part = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const first = String(app.workspace.profileName || app.username || '').trim().split(/\s+/)[0];
  const name = first.charAt(0).toUpperCase() + first.slice(1);
  setText('home-greeting', name ? `${part}, ${name}` : part);
  setText('home-date', new Date().toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' }));
  const pill = document.getElementById('home-role-pill');
  pill.textContent = app.role;
  pill.className = `pill ${{ Admin: 'pill-hired', Manager: 'pill-in-progress' }[app.role] || 'pill-linkedin'}`;
  pill.title = app.roleInfo;
  setText('home-role-info', '');
  const settingsPill = document.getElementById('profile-role');
  if (settingsPill) {
    settingsPill.textContent = app.role;
    settingsPill.className = pill.className;
    setText('profile-role-info', app.roleInfo);
  }
}

/** The names that mean "me" on a ClickUp task: profile name, sign-in name and the ClickUp account. */
function myNames() {
  const account = app.accounts.clickup?.account || {};
  return [app.workspace.profileName, app.username, account.name, account.username, account.email]
    .filter(Boolean).map(n => String(n).toLowerCase());
}

const PRIORITY_RANK = { urgent: 0, high: 1, normal: 2, low: 3 };
function renderMyTasks() {
  const names = myNames();
  const open = app.workspace.clickupTasks.filter(t => t.status !== 'completed');
  const mine = open.filter(t => (t.assignees || []).some(a => names.includes(String(a).toLowerCase())));
  const list = (mine.length ? mine : open).slice().sort((a, b) =>
    (a.dueAt ? new Date(a.dueAt) : Infinity) - (b.dueAt ? new Date(b.dueAt) : Infinity) ||
    (PRIORITY_RANK[a.priority] ?? 2) - (PRIORITY_RANK[b.priority] ?? 2));
  setText('home-mytasks-sub', mine.length ? `${mine.length} open task${mine.length > 1 ? 's' : ''} on you` : open.length ? 'None on you yet. Open tasks, soonest first' : 'No open tasks');
  const due = t => {
    if (!t.dueAt) return '';
    const days = Math.round((new Date(t.dueAt) - Date.now()) / 864e5);
    return days < 0 ? `${-days} day${days < -1 ? 's' : ''} late` : days === 0 ? 'due today' : days === 1 ? 'due tomorrow' : `due in ${days} days`;
  };
  const rows = list.slice(0, 5).map(t => h('div', { class: 'sub-row clickable-row', role: 'button', tabindex: '0', on: { click: () => window.omniViews.openTaskDetail(t.id) } },
    h('span', { class: `status-dot status-${t.status}` }),
    h('div', { class: 'sub-row-info' }, h('strong', { text: t.title }), h('small', { text: [t.project, due(t), t.priority && t.priority !== 'normal' ? t.priority : ''].filter(Boolean).join(' · ') })),
    due(t).endsWith('late') ? app.makePill('Late', 'pill-pending') : null));
  document.getElementById('home-mytasks').replaceChildren(...(rows.length ? rows : [empty(app.accounts.clickup?.connected ? 'No open tasks. Nice!' : 'Connect ClickUp in Settings to see your tasks.')]));
}

function renderChannels() {
  const channels = app.workspace.slackChannels.filter(c => c.isMember !== false);
  setText('home-channels-sub', channels.length ? `${channels.length} channel${channels.length > 1 ? 's' : ''} you are in` : 'Channels you are in');
  const rows = channels.slice(0, 5).map(c => h('div', { class: 'sub-row clickable-row', role: 'button', tabindex: '0', on: { click: () => { app.switchTab('slack'); window.omniViews.openChannel?.(c.id); } } },
    icon(c.isPrivate ? 'lock' : 'hash', 'mini-icon'),
    h('div', { class: 'sub-row-info' }, h('strong', { text: c.name.replace(/^#/, '') }), h('small', { text: [c.members?.length ? `${c.members.length} members` : '', c.topic || c.purpose || ''].filter(Boolean).join(' · ') }))));
  document.getElementById('home-channels').replaceChildren(...(rows.length ? rows : [empty(app.accounts.slack?.connected ? 'You are not in any channel yet. Join one on the Slack page.' : 'Connect Slack in Settings to see your channels.')]));
}

const ACTIVITY_ICON = { auth: 'log-in', admin: 'shield', pipeline: 'rocket', oauth: 'link', clickup: 'square-check-big', slack: 'hash', gmail: 'mail' };
let activityAt = 0;
let activityRows = null;
async function renderActivity(force = false) {
  const everyone = app.can('audit.all');
  setText('home-activity-title', everyone ? 'Team activity' : 'Recent activity');
  setText('home-activity-sub', everyone ? 'What your team did in OmniDesk' : 'What you did in OmniDesk');
  const box = document.getElementById('home-activity');
  const draw = () => box.replaceChildren(...(activityRows?.length ? activityRows.slice(0, 6).map(r => h('div', { class: 'sub-row' },
    icon(ACTIVITY_ICON[r.Category] || 'activity', 'mini-icon'),
    h('div', { class: 'sub-row-info' }, h('strong', { text: r.ActionTitle }), h('small', { text: [everyone ? r.Username : '', timeAgo(r.CreatedAt)].filter(Boolean).join(' · ') })))) : [empty(activityRows ? 'Nothing yet.' : 'Loading…')]));
  draw();
  queueBalance();
  if (!force && Date.now() - activityAt < 60000) return; // at most once a minute
  activityAt = Date.now();
  try {
    activityRows = (await app.invoke('get-activity-logs', { page: 0 })).rows || [];
  } catch { activityRows = activityRows || []; }
  draw();
  queueBalance();
}
document.addEventListener('omni:tab', event => { if (event.detail === 'home') renderActivity(true); });

// Home cards in reading order. Each goes to whichever column is shorter at that point, so the two
// columns end close in height whatever the role and however long each list is.
const HOME_CARDS = ['home-attention-list', 'home-mytasks', 'home-stage-bar', 'home-interviews', 'home-pipeline-log', 'home-channels', 'home-activity'];
let balanceQueued = false;

function balanceColumns() {
  const left = document.getElementById('home-col-left');
  const right = document.getElementById('home-col-right');
  if (!left || !document.getElementById('tab-home').classList.contains('active')) return;
  const cards = HOME_CARDS.map(id => document.getElementById(id)?.closest('.card')).filter(Boolean);
  // One column on narrow windows: keep the reading order.
  if (getComputedStyle(left.parentElement).gridTemplateColumns.split(' ').length < 2) {
    cards.forEach(card => left.append(card));
    return;
  }
  const gap = parseFloat(getComputedStyle(left).rowGap) || 0;
  const sizes = cards.map(card => (card.offsetHeight ? card.offsetHeight + gap : 0)); // hidden cards take no room
  // "Needs your attention" opens the left column and "My tasks" the right; the rest (5 cards, so
  // 32 ways) go where the two columns end closest in height. Order inside a column stays as listed.
  let best = null;
  for (let mask = 0; mask < 1 << (cards.length - 2); mask++) {
    let l = sizes[0];
    let r = sizes[1];
    for (let i = 2; i < cards.length; i++) if (mask & (1 << (i - 2))) r += sizes[i]; else l += sizes[i];
    const diff = Math.abs(l - r);
    if (!best || diff < best.diff - 1) best = { mask, diff };
  }
  cards.forEach((card, i) => {
    const column = i === 0 ? left : i === 1 ? right : best.mask & (1 << (i - 2)) ? right : left;
    if (card.parentElement !== column || column.lastElementChild !== card) column.append(card);
  });
}

/** Balances once the current render is finished (reading offsetHeight then gives the new layout). */
function queueBalance() {
  if (balanceQueued) return;
  balanceQueued = true;
  setTimeout(() => { balanceQueued = false; balanceColumns(); }, 0);
}
window.addEventListener('resize', queueBalance);
document.addEventListener('omni:tab', event => { if (event.detail === 'home') queueBalance(); });

function render() {
  const { hiredWorkers, clickupTasks, slackChannels } = app.workspace;
  setText('home-attention-sub', app.can('candidates.manage') ? 'Applicants, messages and urgent tasks' : 'LinkedIn chats, invitations and urgent tasks');
  renderGreeting();
  renderMyTasks();
  renderChannels();
  renderActivity();
  app.applyPermissions();
  if (app.can('candidates.manage')) {
    setText('home-linkedin-count', `${hiredWorkers.length} hired`);
  } else {
    const chats = (app.workspace.linkedinMessages || []).filter(m => m.status === 'pending').length;
    setText('home-linkedin-count', app.plural(chats, 'new chat'));
  }
  const li = app.accounts.linkedin;
  setText('home-linkedin-state', li?.connected || app.accounts.gmail?.connected ? `${app.plural((app.workspace.linkedinJobs || []).length, 'open job')}` : 'Not connected');
  setText('home-clickup-count', `${clickupTasks.filter(t => t.status !== 'completed').length} active`);
  setText('home-slack-count', app.plural(slackChannels.length, 'channel'));
  // The cards' second line says something about the work, not the same account email four times.
  const urgent = clickupTasks.filter(t => t.status !== 'completed' && ['urgent', 'high'].includes(t.priority)).length;
  if (app.accounts.clickup?.connected) setText('home-clickup-state', urgent ? `${urgent} urgent or high` : 'Nothing urgent');
  const slackUnread = (app.workspace.notifications || []).filter(n => n.app === 'slack' && n.unread).length;
  if (app.accounts.slack?.connected) setText('home-slack-state', slackUnread ? app.plural(slackUnread, 'unread alert') : 'All caught up');
  if (app.accounts.gmail?.connected) setText('home-gmail-state', 'In your latest emails');
  setText('home-workers-total', `${hiredWorkers.length} onboarded`);
  renderHires();
  renderLastHire();
  renderSprint();
  queueBalance();
}

module.exports = { render };
});
