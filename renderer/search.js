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
      results.push({ label: `${t.project}: ${t.title}`, app: 'clickup', run: () => window.omniViews.openTaskDetail(t.id) });
    }
  });
  app.workspace.slackChannels.forEach(c => {
    if (c.name.toLowerCase().includes(query) || (c.linkedProject || '').toLowerCase().includes(query)) {
      results.push({ label: c.linkedProject ? `${c.name} (${c.linkedProject})` : c.name, app: 'slack', id: c.id });
    }
  });

  searchDropdown.replaceChildren();
  if (!results.length) {
    searchDropdown.append(empty('No matching candidates, jobs, tasks or channels.'));
  } else {
    results.slice(0, 8).forEach(res => {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'search-result-item';
      const strong = document.createElement('strong');
      strong.textContent = res.label;
      const span = document.createElement('span');
      span.textContent = { linkedin: 'LinkedIn', clickup: 'ClickUp', slack: 'Slack' }[res.app];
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
  { label: 'Go to Home', hint: 'Page', run: () => app.switchTab('home') },
  { label: 'Go to LinkedIn', hint: 'Page', run: () => app.switchTab('linkedin') },
  { label: 'Go to ClickUp', hint: 'Page', run: () => app.switchTab('clickup') },
  { label: 'Go to Slack', hint: 'Page', run: () => app.switchTab('slack') },
  { label: 'Go to Gmail', hint: 'Page', run: () => app.switchTab('gmail') },
  { label: 'Go to Team & activity', hint: 'Page', run: () => app.switchTab('audit') },
  { label: 'Go to Settings', hint: 'Page', run: () => app.switchTab('profile') },
  { label: 'Hire someone', hint: 'Action', adminOnly: true, run: () => app.openPipelineModal() },
  { label: 'Sync all accounts', hint: 'Action', run: () => document.getElementById('btn-sync-all').click() },
  { label: 'Switch light / dark mode', hint: 'Theme', run: () => document.getElementById('btn-theme-toggle').click() },
  { label: 'Sign out', hint: 'Account', run: () => app.signOut() }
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
