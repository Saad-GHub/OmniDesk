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
  const hiring = app.can('candidates.manage'); // candidates and jobs are for Admins and Managers
  if (hiring) app.workspace.linkedinJobs.forEach(j => {
    if (j.title.toLowerCase().includes(query)) results.push({ label: j.title, app: 'linkedin', id: j.id });
  });
  if (hiring) app.workspace.candidates.forEach(c => {
    if ([c.name, c.email, c.jobTitle].some(text => String(text || '').toLowerCase().includes(query))) {
      results.push({ label: `${c.name}${c.jobTitle ? ` (${c.jobTitle})` : ''}`, app: 'linkedin', run: () => window.omniViews.openCandidate(c.id) });
    }
  });
  // People: Slack members, then the people tasks are assigned to.
  const seen = new Set();
  (app.workspace.slackMembers || []).forEach(m => {
    const name = m.name || m.realName || '';
    if (![name, m.email].some(text => String(text || '').toLowerCase().includes(query)) || seen.has(name.toLowerCase())) return;
    seen.add(name.toLowerCase());
    const open = (app.workspace.clickupTasks || []).filter(t => t.status !== 'completed' && (t.assignees || []).some(a => a.toLowerCase() === name.toLowerCase() || name.toLowerCase().startsWith(a.toLowerCase()))).length;
    results.push({ label: `${name}${m.email ? ` · ${m.email}` : ''}${open ? ` · ${app.plural(open, 'open task')}` : ''}`, app: 'slack', kind: 'Person' });
  });
  (app.workspace.clickupTasks || []).forEach(t => {
    if (t.title.toLowerCase().includes(query) || t.project.toLowerCase().includes(query) || (t.assignees || []).some(a => a.toLowerCase().includes(query))) {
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
    searchDropdown.append(empty(app.can('candidates.manage') ? 'No matching people, candidates, jobs, tasks or channels.' : 'No matching people, tasks or channels.'));
  } else {
    results.slice(0, 8).forEach(res => {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'search-result-item';
      const strong = document.createElement('strong');
      strong.textContent = res.label;
      const span = document.createElement('span');
      span.textContent = res.kind || { linkedin: 'LinkedIn', clickup: 'ClickUp', slack: 'Slack' }[res.app];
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
const click = id => document.getElementById(id)?.click();
const quick = name => document.querySelector(`[data-quick="${name}"]`)?.click();
// `words` are other names people may type for the same command.
const commands = [
  { label: 'Go to Home', hint: 'Page', words: 'dashboard start', run: () => app.switchTab('home') },
  { label: 'Go to LinkedIn', hint: 'Page', words: 'chats messages jobs invitations', run: () => app.switchTab('linkedin') },
  { label: 'Go to ClickUp', hint: 'Page', words: 'tasks projects', run: () => app.switchTab('clickup') },
  { label: 'Go to Slack', hint: 'Page', words: 'channels chat messages', run: () => app.switchTab('slack') },
  { label: 'Go to Gmail', hint: 'Page', words: 'email inbox mail', run: () => app.switchTab('gmail') },
  { label: 'Go to Team & activity', hint: 'Page', words: 'audit log users roles', run: () => app.switchTab('audit') },
  { label: 'Go to Settings', hint: 'Page', words: 'profile accounts security preferences', run: () => app.switchTab('profile') },
  { label: 'Hire someone', hint: 'Action', words: 'onboard quick onboard pipeline new hire', perm: 'hiring.run', run: () => app.openPipelineModal() },
  { label: 'Add candidate', hint: 'Action', words: 'applicant', perm: 'candidates.manage', run: () => quick('candidate') },
  { label: 'New task', hint: 'Action', words: 'clickup create task', run: () => quick('task') },
  { label: 'New channel', hint: 'Action', words: 'slack create channel', perm: 'slack.channel.create', run: () => quick('channel') },
  { label: 'New email', hint: 'Action', words: 'gmail compose write mail', run: () => { app.switchTab('gmail'); click('btn-gm-compose'); } },
  { label: 'Sync all accounts', hint: 'Action', words: 'refresh update', run: () => click('btn-sync-all') },
  { label: 'Switch light / dark mode', hint: 'Theme', words: 'light mode dark mode theme', run: () => click('btn-theme-toggle') },
  { label: 'Sign out', hint: 'Account', words: 'log out logout', run: () => app.signOut() }
];

let active = 0;
function renderCommands(filter = '') {
  const q = filter.trim().toLowerCase();
  const available = commands.filter(c => (!c.perm || app.can(c.perm)) && `${c.label} ${c.words}`.toLowerCase().includes(q));
  active = Math.min(active, Math.max(available.length - 1, 0));
  if (!available.length) {
    cmdList.replaceChildren(empty(`No command matches "${filter.trim()}". Try "task", "email" or "settings".`));
    return;
  }
  cmdList.replaceChildren(...available.map((cmd, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `command-item${idx === active ? ' active' : ''}`;
    btn.setAttribute('role', 'option');
    btn.setAttribute('aria-selected', String(idx === active));
    const lbl = document.createElement('span');
    lbl.textContent = cmd.label;
    const hint = document.createElement('small');
    hint.textContent = cmd.hint;
    btn.append(lbl, hint);
    btn.addEventListener('mouseenter', () => { active = idx; mark(); });
    btn.addEventListener('click', () => {
      cmdModal.hidden = true;
      cmd.run();
    });
    return btn;
  }));
}

function mark() {
  cmdList.querySelectorAll('.command-item').forEach((item, idx) => {
    item.classList.toggle('active', idx === active);
    item.setAttribute('aria-selected', String(idx === active));
    if (idx === active) item.scrollIntoView({ block: 'nearest' });
  });
}

function openCommandPalette() {
  cmdInput.value = '';
  active = 0;
  renderCommands('');
  cmdModal.hidden = false;
  cmdInput.focus();
}

document.getElementById('btn-command-palette').addEventListener('click', openCommandPalette);
cmdInput.addEventListener('input', () => { active = 0; renderCommands(cmdInput.value); });
cmdInput.addEventListener('keydown', e => {
  const items = cmdList.querySelectorAll('.command-item');
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    if (!items.length) return;
    active = (active + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    mark();
  } else if (e.key === 'Enter') {
    e.preventDefault();
    items[active]?.click();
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
