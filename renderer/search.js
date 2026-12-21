omniDefine('search', function (module, require) {
// Global search box and the command palette (Ctrl+K).
const app = require('./app');
const { empty } = require('./shared');

// --- Global Search ---
const searchInput = document.getElementById('global-search-input');
const searchDropdown = document.getElementById('global-search-results');
searchInput.addEventListener('input', () => {
  const query = searchInput.value.trim().toLowerCase();
  if (!query) {
    searchDropdown.hidden = true;
    return;
  }
  const results = [];
  app.workspace.linkedinJobs.forEach(j => {
    if (j.title.toLowerCase().includes(query)) results.push({ label: j.title, app: 'linkedin', id: j.id });
  });
  app.workspace.candidates.forEach(c => {
    if ([c.name, c.email, c.jobTitle].some(text => String(text || '').toLowerCase().includes(query))) {
      results.push({ label: `${c.name}${c.jobTitle ? ` (${c.jobTitle})` : ''}`, app: 'linkedin', run: () => window.omniViews.openCandidate(c.id) });
    }
  });
  app.workspace.clickupTasks.forEach(t => {
    if (t.title.toLowerCase().includes(query) || t.project.toLowerCase().includes(query)) {
      results.push({ label: `${t.project}: ${t.title}`, app: 'clickup', id: t.id });
    }
  });
  app.workspace.slackChannels.forEach(c => {
    if (c.name.toLowerCase().includes(query) || c.linkedProject.toLowerCase().includes(query)) {
      results.push({ label: `${c.name} (${c.linkedProject})`, app: 'slack', id: c.id });
    }
  });

  searchDropdown.replaceChildren();
  if (!results.length) {
    searchDropdown.append(empty('No matching candidates, jobs, tasks or channels.'));
  } else {
    results.slice(0, 8).forEach(res => {
      const item = document.createElement('div');
      item.className = 'search-result-item';
      const strong = document.createElement('strong');
      strong.textContent = res.label;
      const span = document.createElement('span');
      span.textContent = res.app.toUpperCase();
      item.append(strong, span);
      item.addEventListener('click', () => {
        if (res.id) app.expandedIds.add(res.id);
        searchDropdown.hidden = true;
        searchInput.value = '';
        app.renderAll();
        app.switchTab(res.app);
        res.run?.();
      });
      searchDropdown.append(item);
    });
  }
  searchDropdown.hidden = false;
});

document.addEventListener('click', e => {
  if (!e.target.closest('.search-box')) searchDropdown.hidden = true;
});

// --- Command Palette (Ctrl+K) ---
const cmdModal = document.getElementById('command-palette-modal');
const cmdInput = document.getElementById('command-palette-input');
const cmdList = document.getElementById('command-palette-list');
const commands = [
  { label: 'Go to Home Dashboard', hint: 'Tab', run: () => app.switchTab('home') },
  { label: 'Go to LinkedIn Hiring & Messages', hint: 'Tab', run: () => app.switchTab('linkedin') },
  { label: 'Go to ClickUp Projects & Sprints', hint: 'Tab', run: () => app.switchTab('clickup') },
  { label: 'Go to Slack Workspaces', hint: 'Tab', run: () => app.switchTab('slack') },
  { label: 'Go to Gmail Inbox', hint: 'Tab', run: () => app.switchTab('gmail') },
  { label: 'Go to Audit Log & Team Roles', hint: 'Tab', run: () => app.switchTab('audit') },
  { label: 'Go to Profile & Settings', hint: 'Tab', run: () => app.switchTab('profile') },
  { label: 'Launch Hiring Pipeline (Quick Onboard)', hint: 'Action', adminOnly: true, run: () => app.openPipelineModal() },
  { label: 'Sync All Connected Accounts', hint: 'Action', run: () => document.getElementById('btn-sync-all').click() },
  { label: 'Toggle Light / Dark Mode', hint: 'Theme', run: () => document.getElementById('btn-theme-toggle').click() },
  { label: 'Sign Out', hint: 'Auth', run: () => document.getElementById('btn-logout').click() }
];

function renderCommands(filter = '') {
  cmdList.replaceChildren();
  const q = filter.trim().toLowerCase();
  const available = commands.filter(c => (!c.adminOnly || app.role === 'Admin') && c.label.toLowerCase().includes(q));
  available.forEach((cmd, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `command-item${idx === 0 ? ' active' : ''}`;
    const lbl = document.createElement('span');
    lbl.textContent = cmd.label;
    const hint = document.createElement('small');
    hint.textContent = cmd.hint;
    btn.append(lbl, hint);
    btn.addEventListener('click', () => {
      cmdModal.hidden = true;
      cmd.run();
    });
    cmdList.append(btn);
  });
}

function openCommandPalette() {
  cmdInput.value = '';
  renderCommands('');
  cmdModal.hidden = false;
  cmdInput.focus();
}

document.getElementById('btn-command-palette').addEventListener('click', openCommandPalette);
cmdInput.addEventListener('input', () => renderCommands(cmdInput.value));
cmdInput.addEventListener('keydown', e => {
  if (e.key === 'Enter') {
    e.preventDefault();
    cmdList.querySelector('.command-item')?.click();
  }
});
document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    if (cmdModal.hidden) openCommandPalette();
    else cmdModal.hidden = true;
  } else if (e.key === 'Escape' && !cmdModal.hidden) {
    cmdModal.hidden = true;
  }
});
cmdModal.addEventListener('click', e => {
  if (e.target === cmdModal) cmdModal.hidden = true;
});

module.exports = {  };
});
