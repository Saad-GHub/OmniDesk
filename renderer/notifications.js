omniDefine('notifications', function (module, require) {
// Notification lists: the bell's drawer and each provider page.
const app = require('./app');
const { empty, setActivePill, timeAgo } = require('./shared');
const APP_NAMES = { linkedin: 'LinkedIn', clickup: 'ClickUp', slack: 'Slack', gmail: 'Gmail', omnidesk: 'OmniDesk', calendar: 'Calendar' };

function createNotificationCard(item) {
  const row = document.createElement('div');
  row.className = `notif-item${item.unread ? ' unread' : ''}`;

  const copy = document.createElement('div');
  copy.className = 'notif-item-copy';
  const title = document.createElement('strong');
  title.textContent = item.title;
  const detail = document.createElement('small');
  const when = (item.at && timeAgo(item.at)) || item.time;
  detail.textContent = item.detail;
  if (when) {
    const stamp = document.createElement('span');
    stamp.className = 'nowrap';
    stamp.textContent = ` · ${when}`;
    detail.append(stamp);
  }
  if (item.at) detail.title = new Date(item.at).toLocaleString();
  copy.append(title, detail);

  const right = document.createElement('div');
  right.className = 'sub-row-actions';
  right.append(app.makePill(APP_NAMES[item.app] || item.app, `pill-${item.app}`));
  if (item.unread) {
    const markBtn = document.createElement('button');
    markBtn.className = 'btn-text btn-sm';
    markBtn.textContent = 'Mark read';
    markBtn.addEventListener('click', () => {
      item.unread = false;
      app.saveWorkspace();
      app.renderAll();
    });
    right.append(markBtn);
  }

  row.append(copy, right);
  return row;
}

function renderNotifications() {
  const unreadTotal = app.workspace.notifications.filter(n => n.unread).length;
  const bellBadge = document.getElementById('header-notif-count');
  bellBadge.hidden = unreadTotal === 0;
  bellBadge.textContent = String(unreadTotal);

  ['linkedin', 'clickup', 'slack'].forEach(source => {
    const count = app.workspace.notifications.filter(n => n.app === source && n.unread).length;
    const badge = document.getElementById(`nav-badge-${source}`);
    if (badge) {
      badge.hidden = count === 0;
      badge.textContent = String(count);
    }
  });

  const drawerList = document.getElementById('drawer-notifications-list');
  drawerList.replaceChildren();
  const drawerFilter = document.querySelector('#drawer-notif-filters .filter-pill.active')?.dataset.app || 'all';
  const drawerItems = app.workspace.notifications.filter(n => drawerFilter === 'all' || n.app === drawerFilter);
  if (!drawerItems.length) {
    drawerList.append(empty('No notifications in this filter.'));
  } else {
    drawerItems.forEach(item => drawerList.append(createNotificationCard(item)));
  }

  const appTargets = [
    ['linkedin', 'linkedin-notifications-list'],
    ['clickup', 'clickup-notifications-list'],
    ['slack', 'slack-notifications-list']
  ];
  appTargets.forEach(([source, elId]) => {
    const container = document.getElementById(elId);
    container.replaceChildren();
    const list = app.workspace.notifications.filter(n => n.app === source);
    container.closest('.card').hidden = !list.length; // an empty card only takes up space
    list.forEach(item => container.append(createNotificationCard(item)));
  });
}

document.getElementById('drawer-notif-filters').addEventListener('click', event => {
  const button = event.target.closest('.filter-pill');
  if (!button) return;
  setActivePill(event.currentTarget, button);
  renderNotifications();
});
document.getElementById('btn-mark-all-read').addEventListener('click', () => {
  app.workspace.notifications.forEach(n => { n.unread = false; });
  app.saveWorkspace();
  renderNotifications();
});
document.getElementById('btn-clear-notifs').addEventListener('click', () => {
  app.workspace.notifications = [];
  app.saveWorkspace();
  renderNotifications();
});
const drawer = document.getElementById('notifications-drawer');
const bell = document.getElementById('btn-notifications');
function showDrawer(open) {
  drawer.hidden = !open;
  bell.setAttribute('aria-expanded', String(open));
}
bell.addEventListener('click', () => showDrawer(drawer.hidden));
document.getElementById('btn-close-notif-drawer').addEventListener('click', () => { showDrawer(false); bell.focus(); });
document.addEventListener('omni:tab', () => showDrawer(false));
document.addEventListener('pointerdown', event => {
  if (!drawer.hidden && !drawer.contains(event.target) && !bell.contains(event.target)) showDrawer(false);
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || drawer.hidden || drawer.inert) return; // inert: a popup is open and Escape closes that
  showDrawer(false);
  bell.focus();
});

module.exports = { render: renderNotifications };
});
