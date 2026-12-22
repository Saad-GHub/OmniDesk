omniDefine('team', function (module, require) {
// Activity log (search, filters, paging, CSV) and team management for admins.
const app = require('./app');
const { h, icon, empty, avatar, toast, openDialog, timeAgo } = require('./shared');

const el = id => document.getElementById(id);
let page = 0;
let searchTimer = null;

// ---------------------------------------------------------------- activity log
const filters = () => ({
  search: el('audit-search').value.trim(),
  category: el('audit-category').value,
  username: el('audit-user').value,
  from: el('audit-from').value,
  to: el('audit-to').value
});

const CATEGORY_LABEL = { auth: 'Sign-in', admin: 'Admin', pipeline: 'Hiring', oauth: 'Accounts', clickup: 'ClickUp', slack: 'Slack', gmail: 'Gmail', linkedin: 'LinkedIn', workspace: 'Workspace' };
function logPill(item) {
  const failed = /\bfailed\b/i.test(item.ActionTitle);
  const label = CATEGORY_LABEL[item.Category] || String(item.Category);
  return failed ? [`${label} failed`, 'pill-failed'] : [label, ''];
}

function logRow(item) {
  return h('div', { class: 'sub-row' },
    h('div', { class: 'sub-row-info' },
      h('strong', { text: `${item.ActionTitle} · ${item.Username || 'system'}` }),
      h('small', { title: item.CreatedAt ? new Date(item.CreatedAt).toLocaleString() : '', text: [item.Details, item.CreatedAt && timeAgo(item.CreatedAt)].filter(Boolean).join(' · ') })),
    app.makePill(...logPill(item)));
}

async function loadLogs() {
  const list = el('audit-logs-list');
  try {
    const result = await app.invoke('get-activity-logs', { ...filters(), page });
    const pages = Math.max(1, Math.ceil(result.total / result.pageSize));
    if (page >= pages) { page = pages - 1; return loadLogs(); }
    el('audit-count-meta').textContent = `${result.total} event${result.total === 1 ? '' : 's'}`;
    el('audit-page').textContent = `Page ${page + 1} of ${pages}`;
    el('audit-prev').disabled = page === 0;
    el('audit-next').disabled = page >= pages - 1;
    el('audit-pager').hidden = pages <= 1;
    list.replaceChildren(...(result.rows.length ? result.rows.map(logRow) : [empty('No activity matches these filters.')]));
  } catch (error) {
    list.replaceChildren(empty(`Could not load the activity log: ${app.readableError(error)}`));
  }
}

const reload = () => { page = 0; loadLogs(); };
el('audit-search').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(reload, 300); });
['audit-category', 'audit-user', 'audit-from', 'audit-to'].forEach(id => el(id).addEventListener('change', reload));
el('audit-prev').addEventListener('click', () => { page -= 1; loadLogs(); });
el('audit-next').addEventListener('click', () => { page += 1; loadLogs(); });
el('audit-clear').addEventListener('click', () => {
  ['audit-search', 'audit-category', 'audit-user', 'audit-from', 'audit-to'].forEach(id => { el(id).value = ''; });
  reload();
});
el('btn-export-audit').addEventListener('click', async () => {
  try {
    const result = await app.invoke('export-activity-csv', filters());
    if (result.saved) toast(`${result.count} events exported${result.limited ? ' (the newest ones; narrow the dates for the rest)' : ''}`, 'success');
  } catch (error) { app.reportError(error, 'Export failed'); }
});

// ---------------------------------------------------------------- team
async function change(channel, payload, message) {
  try {
    await app.invoke(channel, payload);
    toast(message, 'success');
  } catch (error) { app.reportError(error); }
  load();
}

function confirmDisable(user) {
  const dialog = openDialog(`Turn off ${user.Username}?`, [
    h('p', { class: 'modal-sub', text: 'They are signed out within a minute and cannot sign in until an admin turns the account back on. Nothing is deleted.' })
  ], [{ label: 'Turn off account', primary: true, run: () => { dialog.close(); change('admin-set-active', { userId: user.UserID, active: false }, `${user.Username} is turned off`); } }]);
}

function resetPassword(user) {
  const clear = h('input', { type: 'checkbox' });
  const dialog = openDialog(`Reset the password of ${user.Username}?`, [
    h('p', { class: 'modal-sub', text: 'Their current password stops working. You get a temporary password to pass on, and they must choose a new one at the next sign-in.' }),
    user.TotpEnabled ? h('label', { class: 'checkbox-row' }, clear, h('span', { text: 'They lost their phone: also turn off two-step verification' })) : null
  ], [{
    label: 'Reset password', primary: true, run: async () => {
      try {
        const result = await app.invoke('admin-reset-password', { userId: user.UserID, clearTwoStep: clear.checked });
        openDialog(`Temporary password for ${result.username}`, [
          h('p', { class: 'modal-sub', text: 'Shown only once. Give it to them in person or by phone.' }),
          h('code', { class: 'secret-code', text: result.temporaryPassword })
        ]);
        dialog.close();
        load();
      } catch (error) { app.reportError(error); }
    }
  }]);
}

function adminControls(user) {
  const role = h('select', { class: 'select-sm', 'aria-label': `Role of ${user.Username}` }, ['Employee', 'Manager', 'Admin'].map(r => h('option', { value: r, text: r })));
  role.value = user.Role;
  role.addEventListener('change', () => change('admin-set-role', { userId: user.UserID, role: role.value }, `${user.Username} is now ${role.value}`));
  return [
    role,
    h('button', { class: 'icon-btn icon-btn-sm', title: 'Reset password', 'aria-label': `Reset password of ${user.Username}`, on: { click: () => resetPassword(user) } }, icon('key-round')),
    user.IsActive
      ? h('button', { class: 'icon-btn icon-btn-sm', title: 'Turn off account', 'aria-label': `Turn off ${user.Username}`, on: { click: () => confirmDisable(user) } }, icon('user-x'))
      : h('button', { class: 'icon-btn icon-btn-sm', title: 'Turn on account', 'aria-label': `Turn on ${user.Username}`, on: { click: () => change('admin-set-active', { userId: user.UserID, active: true }, `${user.Username} is turned on`) } }, icon('user-check'))
  ];
}

function userRow(user) {
  const notes = [
    user.LastLoginAt ? `Last sign-in ${timeAgo(user.LastLoginAt)}` : 'Has not signed in yet',
    user.TotpEnabled ? 'Two-step on' : '',
    user.MustChangePassword ? 'Must choose a new password' : ''
  ].filter(Boolean).join(' · ');
  return h('div', { class: `sub-row${user.IsActive ? '' : ' is-off'}` },
    avatar(user.Username, 'sm'),
    h('div', { class: 'sub-row-info grow' }, h('strong', {}, user.Username, user.isSelf ? h('span', { class: 'you-tag', text: 'You' }) : null), h('small', { text: notes })),
    h('div', { class: 'sub-row-actions' },
      user.IsActive ? null : app.makePill('Off', 'pill-pending'),
      app.can('team.manage') && !user.isSelf ? adminControls(user) : app.makePill(user.Role || 'Employee', { Admin: 'pill-hired', Manager: 'pill-in-progress' }[user.Role] || 'pill-linkedin')));
}

async function loadTeam() {
  const list = el('team-users-list');
  try {
    const users = await app.invoke('get-team-users');
    list.replaceChildren(...(users.length ? users.map(userRow) : [empty('No team users found.')]));
    const select = el('audit-user');
    const selected = select.value;
    select.hidden = !app.can('audit.all');
    select.replaceChildren(h('option', { value: '', text: 'Everyone' }), ...users.map(u => h('option', { value: u.Username, text: u.Username })), h('option', { value: 'system', text: 'system' }));
    select.value = selected;
  } catch (error) {
    list.replaceChildren(empty(`Could not load the team: ${app.readableError(error)}`));
  }
}

const load = () => Promise.all([loadLogs(), loadTeam()]);
el('btn-refresh-audit').addEventListener('click', load);
document.addEventListener('omni:tab', event => { if (event.detail === 'audit') load(); });

module.exports = { load };
});
