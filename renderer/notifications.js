omniDefine('notifications', function (module, require) {
// Notification lists: home card, drawer and each provider page.
const app = require('./app');
const { empty, setActivePill } = require('./shared');

let activeNotifFilter = 'all';

function createNotificationCard(item) {
  const row = document.createElement('div');
  row.className = `notif-item${item.unread ? ' unread' : ''}`;

  const copy = document.createElement('div');
  copy.className = 'notif-item-copy';
  const title = document.createElement('strong');
  title.textContent = item.title;
  const detail = document.createElement('small');
  detail.textContent = `${item.detail} · ${item.time}`;
  copy.append(title, detail);

  const right = document.createElement('div');
  right.className = 'sub-row-actions';
  right.append(app.makePill(item.app.toUpperCase(), `pill-${item.app}`));
  if (item.unread) {
    const markBtn = document.createElement('button');
    markBtn.className = 'btn-text btn-sm';
    markBtn.textContent = 'Read';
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

  const homeList = document.getElementById('home-notifications-list');
  homeList.replaceChildren();
  const homeItems = app.workspace.notifications.filter(n => activeNotifFilter === 'all' || n.app === activeNotifFilter).slice(0, 6);
  if (!homeItems.length) {
    homeList.append(empty('No live notifications yet. Connect or sync your accounts to see updates.'));
  } else {
    homeItems.forEach(item => homeList.append(createNotificationCard(item)));
  }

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
    if (!list.length) {
      container.append(empty(`No ${source} notifications yet.`));
    } else {
      list.forEach(item => container.append(createNotificationCard(item)));
    }
  });
}

for (const [group, apply] of [['home-notif-filters', source => { activeNotifFilter = source; }], ['drawer-notif-filters', () => {}]]) {
  document.getElementById(group).addEventListener('click', event => {
    const button = event.target.closest('.filter-pill');
    if (!button) return;
    setActivePill(event.currentTarget, button);
    apply(button.dataset.app);
    renderNotifications();
  });
}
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
document.getElementById('btn-notifications').addEventListener('click', () => { drawer.hidden = !drawer.hidden; });
document.getElementById('btn-close-notif-drawer').addEventListener('click', () => { drawer.hidden = true; });

module.exports = { render: renderNotifications };
});
