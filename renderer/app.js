omniDefine('app', function (module, require) {
const APP_NAMES = { linkedin: 'LinkedIn', clickup: 'ClickUp', slack: 'Slack', gmail: 'Gmail', omnidesk: 'OmniDesk', calendar: 'Calendar' };
// Shared state and helpers for every page module. Also published as window.omni for views/*.js.
const { ipcRenderer } = require('electron');

const DEFAULT_ONBOARDING = ['Welcome kit sent', 'Laptop and accounts ready', 'Met the team', 'First sprint ready'];

function createDefaultWorkspace() {
  return {
    schemaVersion: 2,
    profileName: '',
    profileAvatar: '',
    notificationPrefs: { linkedin: true, clickup: true, slack: true, gmail: true, desktop: true },
    autoSyncMinutes: 5, // 0 = off
    onboardingTemplate: [...DEFAULT_ONBOARDING],
    linkedinJobs: [],
    linkedinMessages: [],
    detectedCandidates: [],
    clickupProjects: [],
    clickupTasks: [],
    clickupMembers: [],
    clickupSpaces: [],
    clickupTeams: [],
    slackWorkspace: null,
    slackMembers: [],
    slackChannels: [],
    slackWaiting: [], // new hires to add to a channel once they join Slack
    taskChannels: {}, // ClickUp task id → the Slack channel last used with it in a hire
    slackMissingChannelsScope: false,
    hiredWorkers: [],
    notifications: [],
    lastPipelineRun: null,
    candidates: [], // stored in SQL Server; everything else in a local file
    linkedinAlerts: [],
    linkedinFeedSyncedAt: null
  };
}

const app = {
  workspace: createDefaultWorkspace(),
  accounts: {},
  username: '',
  role: 'Employee',
  permissions: [], // from roles.js in the main process, which checks them again on every action
  roleInfo: '',
  expandedIds: new Set(),

  /** True when the signed-in role may do this (roles.js). Hiding a control is only a convenience. */
  can: permission => app.permissions.includes(permission),

  /** Hides every element marked data-perm="…" that the role may not use, and leaves a page it cannot open. */
  applyPermissions() {
    document.body.dataset.role = app.role;
    document.querySelectorAll('[data-perm]').forEach(el => el.classList.toggle('no-perm', !app.can(el.dataset.perm)));
    // The opposite: shown only to people without that permission (an Employee's own version of a card).
    document.querySelectorAll('[data-perm-not]').forEach(el => el.classList.toggle('no-perm', app.can(el.dataset.permNot)));
    const current = document.querySelector('.sidebar .nav-btn.active');
    if (current?.classList.contains('no-perm')) app.switchTab('home');
  },
  pages: [], // modules with render(), filled in by renderer.js

  invoke: (channel, payload) => ipcRenderer.invoke(channel, payload),

  onUpdateStatus: listener => ipcRenderer.on('update-status', (_event, status) => listener(status)),

  readableError(error) {
    return (error?.message || 'Something went wrong. Please try again.')
      .replace(/^Error invoking remote method '[^']+':\s*/i, '')
      .replace(/^Error:\s*/i, '');
  },

  /** Shows a failed action to the user instead of hiding it. */
  reportError(error, prefix = '') {
    const text = app.readableError(error);
    console.error(prefix, error);
    window.omniToast?.(prefix ? `${prefix}: ${text}` : text, 'error');
  },

  async loadWorkspace() {
    try {
      const { state, warning } = await app.invoke('get-workspace-state');
      app.workspace = { ...createDefaultWorkspace(), ...state };
      if (warning) window.omniToast?.(warning, 'error');
    } catch (error) {
      // Saving now would replace the user's real data with an empty workspace.
      savingBlocked = true;
      app.reportError(error, 'Your workspace could not be loaded, so changes will not be saved');
    }
    upgradeWorkspace(app.workspace);
    rememberSent(app.workspace);
  },

  /** Picks up hires, jobs and candidates other people saved; quietly does nothing when offline. */
  async refreshTeamData() {
    if (savingBlocked || saving || !app.workspace) return false;
    try {
      const { shared, fields } = await app.invoke('get-team-data');
      if (!shared || saving) return false;
      const changed = Object.keys(fields).filter(key => JSON.stringify(fields[key]) !== lastSent.get(key));
      if (!changed.length) return false;
      // Keys this page changed but has not saved yet are kept.
      for (const key of changed) {
        if (JSON.stringify(app.workspace[key]) !== lastSent.get(key)) continue;
        app.workspace[key] = fields[key];
        lastSent.set(key, JSON.stringify(fields[key]));
      }
      upgradeWorkspace(app.workspace);
      app.renderAll?.();
      return true;
    } catch {
      return false;
    }
  },

  /** plural(1, 'member') -> "1 member" */
  plural: (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`,

  async saveWorkspace() {
    if (savingBlocked) return false;
    // Only the parts that changed since the last save are sent.
    const changes = {};
    const texts = new Map();
    for (const [key, value] of Object.entries(app.workspace)) {
      const text = JSON.stringify(value);
      if (text !== lastSent.get(key)) { changes[key] = value; texts.set(key, text); }
    }
    if (!texts.size) return true;
    saving = true;
    try {
      const result = await app.invoke('save-workspace-state', { changes });
      for (const [key, text] of texts) lastSent.set(key, text);
      app.showDatabase(!result.candidatesPending);
      const problem = result.candidatesPending ? 'The database is not reachable. Candidates are kept on this PC and saved to SQL Server the next time OmniDesk opens.' : '';
      if (problem && problem !== lastSaveProblem) window.omniToast?.(problem, 'error');
      lastSaveProblem = problem;
      return true;
    } catch (error) {
      const problem = app.readableError(error);
      if (problem !== lastSaveProblem) app.reportError(error, 'Not saved');
      lastSaveProblem = problem;
      return false;
    } finally {
      saving = false;
    }
  },

  showDatabase(connected) {
    const status = document.getElementById('db-status-indicator');
    const text = connected ? 'Database connected' : 'Database not reachable';
    status.classList.toggle('connected', connected);
    status.classList.toggle('disconnected', !connected);
    status.title = text;
    status.querySelector('.status-text').textContent = text;
  },

  /** `background` renders wait while the user is typing in a card, so their text is not lost. */
  renderAll({ background = false } = {}) {
    const typing = document.activeElement;
    if (background && typing?.matches?.('.expand-card input, .worker-card input[type="text"]') && typing.value) {
      typing.addEventListener('blur', () => app.renderAll({ background: true }), { once: true });
      return;
    }
    for (const page of app.pages) {
      try { page.render?.(); } catch (error) { console.error('Page render failed:', error); }
    }
    document.dispatchEvent(new CustomEvent('omni:render'));
  },

  switchTab(targetTab) {
    if (document.querySelector(`.sidebar .nav-btn[data-tab="${targetTab}"]`)?.classList.contains('no-perm')) targetTab = 'home';
    document.querySelectorAll('.sidebar .nav-btn').forEach(btn => {
      const isCurrent = btn.getAttribute('data-tab') === targetTab;
      btn.classList.toggle('active', isCurrent);
      if (isCurrent) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    });
    document.querySelectorAll('.main-content > .tab-pane').forEach(pane => {
      pane.classList.toggle('active', pane.id === `tab-${targetTab}`);
    });
    document.dispatchEvent(new CustomEvent('omni:tab', { detail: targetTab }));
  },

  addNotification(source, title, detail) {
    const prefs = app.workspace.notificationPrefs || {};
    if (prefs[source] === false) return;
    const list = app.workspace.notifications;
    list.unshift({
      id: `n-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      app: source,
      title,
      detail,
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      at: Date.now(),
      unread: true
    });
    if (list.length > 30) list.length = 30;
    if (prefs.desktop !== false && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      new Notification(`OmniDesk · ${APP_NAMES[source] || source}`, { body: `${title} — ${detail}` });
    }
  },

  makePill(text, className) {
    const span = document.createElement('span');
    span.className = `pill ${className}`;
    // Pills read as sentence case everywhere: 'pending' -> 'Pending', 'in-progress' -> 'In progress'.
    const str = String(text ?? '');
    span.textContent = /^[a-z]/.test(str) ? str.charAt(0).toUpperCase() + str.slice(1).replace(/-/g, ' ') : str;
    return span;
  }
};

let savingBlocked = false;
let lastSaveProblem = '';
let saving = false;
// key -> JSON of what the main process last got, so a save sends only what changed.
const lastSent = new Map();
function rememberSent(workspace) {
  lastSent.clear();
  for (const [key, value] of Object.entries(workspace)) lastSent.set(key, JSON.stringify(value));
}

/** Brings data saved by older versions up to date. */
function upgradeWorkspace(workspace) {
  for (const worker of workspace.hiredWorkers) {
    // Older versions stored the text "Just now"; the id holds the real time.
    if (!worker.hiredAt || Number.isNaN(new Date(worker.hiredAt).getTime())) {
      const time = Number(String(worker.id || '').replace('hire-', ''));
      worker.hiredAt = time > 0 ? new Date(time).toISOString() : '';
    }
    worker.checklist = worker.checklist || [
      { label: 'ClickUp Assigned', done: true },
      { label: 'Slack Added', done: Boolean(worker.slackChannel) }
    ];
  }
}

window.omni = app;
module.exports = app;
});
