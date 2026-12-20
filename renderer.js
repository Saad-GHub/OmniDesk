// Runs sandboxed: IPC comes from preload.js (window.omniIpc), icons from the lucide UMD build.
const { ipcRenderer } = omniRequire('electron');
const lucide = omniRequire('lucide');

function createDefaultWorkspace() {
  return {
    schemaVersion: 2,
    profileName: '',
    profileAvatar: '',
    notificationPrefs: {
      linkedin: true,
      clickup: true,
      slack: true,
      gmail: true,
      desktop: true
    },
    linkedinJobs: [],
    linkedinMessages: [],
    detectedCandidates: [],
    clickupProjects: [],
    clickupTasks: [],
    slackWorkspace: null,
    slackMembers: [],
    slackChannels: [],
    slackMissingChannelsScope: false,
    hiredWorkers: [],
    notifications: [],
    lastPipelineRun: null,
    // Added for the workspace views (views/*.js)
    candidates: [],
    linkedinAlerts: [],
    linkedinFeedSyncedAt: null
  };
}

document.addEventListener('DOMContentLoaded', async () => {
  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('omnidesk-theme', theme);
    const toggleBtn = document.getElementById('btn-theme-toggle');
    if (toggleBtn) {
      toggleBtn.innerHTML = `<i data-lucide="${theme === 'light' ? 'moon' : 'sun'}"></i>`;
      toggleBtn.title = theme === 'light' ? 'Switch to Dark Mode' : 'Switch to Light Mode';
    }
    lucide.createIcons({ icons: lucide.icons });
  }

  applyTheme(localStorage.getItem('omnidesk-theme') || 'dark');
  document.getElementById('btn-theme-toggle').addEventListener('click', event => {
    const current = document.documentElement.getAttribute('data-theme') || 'dark';
    const next = current === 'light' ? 'dark' : 'light';
    // Dark-mode wipe: the new theme spreads out from the toggle (motion.js).
    if (window.omniMotion) window.omniMotion.themeWipe(event.currentTarget, () => applyTheme(next));
    else applyTheme(next);
  });
  let workspace = createDefaultWorkspace();
  let connectedAccounts = {};
  let currentRole = 'Employee';
  let activeNotifFilter = 'all';
  let activeLinkedinMsgFilter = 'all';
  let activeClickupFilter = 'all';
  const expandedIds = new Set();
  let pendingHireSource = null;

  const feedback = document.getElementById('account-feedback');
  const inbox = document.getElementById('gmail-inbox');
  let isSyncingGmail = false;
  let isSyncingClickUp = false;
  let isSyncingSlack = false;

  async function saveWorkspace() {
    try {
      await ipcRenderer.invoke('save-workspace-state', workspace);
    } catch {
      // Ignore persistence errors if user is not signed in yet.
    }
  }

  async function loadWorkspace() {
    try {
      const saved = await ipcRenderer.invoke('get-workspace-state');
      if (saved && typeof saved === 'object' && saved.schemaVersion === 2) {
        workspace = { ...createDefaultWorkspace(), ...saved };
      } else {
        workspace = createDefaultWorkspace();
        await saveWorkspace();
      }
    } catch {
      workspace = createDefaultWorkspace();
    }
  }

  function switchTab(targetTab) {
    document.querySelectorAll('.sidebar .nav-btn').forEach(btn => {
      btn.classList.toggle('active', btn.getAttribute('data-tab') === targetTab);
    });
    document.querySelectorAll('.main-content > .tab-pane').forEach(pane => {
      pane.classList.toggle('active', pane.id === `tab-${targetTab}`);
    });
  }

  document.querySelectorAll('.sidebar .nav-btn').forEach(button => {
    button.addEventListener('click', () => switchTab(button.getAttribute('data-tab')));
  });

  document.querySelectorAll('.clickable-card[data-jump]').forEach(card => {
    card.addEventListener('click', () => switchTab(card.getAttribute('data-jump')));
  });

  document.querySelectorAll('.settings-nav-btn').forEach(button => {
    button.addEventListener('click', () => {
      const targetSection = button.getAttribute('data-settings');
      document.querySelectorAll('.settings-nav-btn').forEach(btn => btn.classList.remove('active'));
      button.classList.add('active');
      document.querySelectorAll('.settings-section').forEach(section => {
        section.classList.toggle('active', section.id === `settings-${targetSection}`);
      });
    });
  });

  function setFeedback(message, isError = false) {
    feedback.textContent = message;
    feedback.classList.toggle('error', isError);
  }

  function readableError(error) {
    return (error?.message || 'The account request failed.')
      .replace(/^Error invoking remote method '[^']+':\s*/i, '')
      .replace(/^Error:\s*/i, '');
  }

  function addNotification(app, title, detail) {
    const prefs = workspace.notificationPrefs || {};
    if (prefs[app] === false) return;
    workspace.notifications.unshift({
      id: `n-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      app,
      title,
      detail,
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      unread: true
    });
    if (workspace.notifications.length > 30) workspace.notifications.length = 30;
    if (prefs.desktop !== false && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      new Notification(`OmniDesk · ${app.toUpperCase()}`, { body: `${title} — ${detail}` });
    }
  }

  function makePill(text, className) {
    const span = document.createElement('span');
    span.className = `pill ${className}`;
    span.textContent = text;
    return span;
  }

  function createEmptyNotice(text) {
    const p = document.createElement('p');
    p.className = 'inbox-empty';
    p.textContent = text;
    return p;
  }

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
    right.append(makePill(item.app.toUpperCase(), `pill-${item.app}`));
    if (item.unread) {
      const markBtn = document.createElement('button');
      markBtn.className = 'btn-text btn-sm';
      markBtn.textContent = 'Read';
      markBtn.addEventListener('click', () => {
        item.unread = false;
        saveWorkspace();
        renderAll();
      });
      right.append(markBtn);
    }

    row.append(copy, right);
    return row;
  }

  function renderNotifications() {
    const unreadTotal = workspace.notifications.filter(n => n.unread).length;
    const bellBadge = document.getElementById('header-notif-count');
    bellBadge.hidden = unreadTotal === 0;
    bellBadge.textContent = String(unreadTotal);

    ['linkedin', 'clickup', 'slack'].forEach(app => {
      const count = workspace.notifications.filter(n => n.app === app && n.unread).length;
      const badge = document.getElementById(`nav-badge-${app}`);
      if (badge) {
        badge.hidden = count === 0;
        badge.textContent = String(count);
      }
    });

    const homeList = document.getElementById('home-notifications-list');
    homeList.replaceChildren();
    const homeItems = workspace.notifications.filter(n => activeNotifFilter === 'all' || n.app === activeNotifFilter).slice(0, 6);
    if (!homeItems.length) {
      homeList.append(createEmptyNotice('No live notifications yet. Connect or sync your accounts to see updates.'));
    } else {
      homeItems.forEach(item => homeList.append(createNotificationCard(item)));
    }

    const drawerList = document.getElementById('drawer-notifications-list');
    drawerList.replaceChildren();
    const drawerFilter = document.querySelector('#drawer-notif-filters .filter-pill.active')?.dataset.app || 'all';
    const drawerItems = workspace.notifications.filter(n => drawerFilter === 'all' || n.app === drawerFilter);
    if (!drawerItems.length) {
      drawerList.append(createEmptyNotice('No notifications in this filter.'));
    } else {
      drawerItems.forEach(item => drawerList.append(createNotificationCard(item)));
    }

    const appTargets = [
      ['linkedin', 'linkedin-notifications-list'],
      ['clickup', 'clickup-notifications-list'],
      ['slack', 'slack-notifications-list']
    ];
    appTargets.forEach(([app, elId]) => {
      const container = document.getElementById(elId);
      container.replaceChildren();
      const list = workspace.notifications.filter(n => n.app === app);
      if (!list.length) {
        container.append(createEmptyNotice(`No ${app} notifications yet.`));
      } else {
        list.forEach(item => container.append(createNotificationCard(item)));
      }
    });
  }

  function renderHome() {
    document.getElementById('home-linkedin-count').textContent = `${workspace.hiredWorkers.length} hired`;
    const activeTasks = workspace.clickupTasks.filter(t => t.status !== 'completed').length;
    document.getElementById('home-clickup-count').textContent = `${activeTasks} active`;
    document.getElementById('home-slack-count').textContent = `${workspace.slackChannels.length} channels`;
    document.getElementById('home-workers-total').textContent = `${workspace.hiredWorkers.length} onboarded`;

    const log = document.getElementById('home-pipeline-log');
    log.replaceChildren();
    if (!workspace.hiredWorkers.length) {
      log.append(createEmptyNotice('No workers onboarded yet. Hire a candidate or click + Quick Onboard to run the live pipeline.'));
    } else {
      workspace.hiredWorkers.forEach(worker => {
        if (!worker.checklist) {
          worker.checklist = [
            { label: 'ClickUp Assigned', done: true },
            { label: 'Slack Added', done: Boolean(worker.slackChannel) },
            { label: 'Welcome Kit Sent', done: false },
            { label: 'First Sprint Ready', done: false }
          ];
        }
        const doneSteps = worker.checklist.filter(c => c.done).length;
        const pct = Math.round((doneSteps / worker.checklist.length) * 100);

        const card = document.createElement('div');
        card.className = 'worker-card';

        const head = document.createElement('div');
        head.className = 'worker-head';
        const info = document.createElement('div');
        info.className = 'sub-row-info';
        const title = document.createElement('strong');
        title.textContent = `${worker.name} · ${worker.role}`;
        const sub = document.createElement('small');
        sub.textContent = `ClickUp: ${worker.clickupProject}  →  Slack: ${worker.slackChannel || 'Not added'}`;
        info.append(title, sub);

        const actions = document.createElement('div');
        actions.className = 'sub-row-actions';
        actions.append(makePill(`${pct}% Onboarded`, pct === 100 ? 'pill-hired' : 'pill-in-progress'));
        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'btn-text btn-sm';
        copyBtn.textContent = 'Copy Welcome';
        copyBtn.addEventListener('click', () => {
          const text = `Welcome ${worker.name} (${worker.role})! You have been assigned to ClickUp project "${worker.clickupProject}"${worker.slackChannel ? ` and Slack channel ${worker.slackChannel}` : ''}.`;
          navigator.clipboard?.writeText(text).catch(() => {});
          copyBtn.textContent = 'Copied!';
          setTimeout(() => { copyBtn.textContent = 'Copy Welcome'; }, 1400);
        });
        actions.append(copyBtn);
        head.append(info, actions);

        const barTrack = document.createElement('div');
        barTrack.className = 'progress-track';
        const barFill = document.createElement('div');
        barFill.className = 'progress-fill fill-done';
        barFill.style.width = `${pct}%`;
        barTrack.append(barFill);

        const checks = document.createElement('div');
        checks.className = 'checklist-grid';
        worker.checklist.forEach(step => {
          const lbl = document.createElement('label');
          lbl.className = `check-item${step.done ? ' checked' : ''}`;
          const cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.checked = step.done;
          cb.addEventListener('change', () => {
            step.done = cb.checked;
            saveWorkspace();
            renderHome();
          });
          const span = document.createElement('span');
          span.textContent = step.label;
          lbl.append(cb, span);
          checks.append(lbl);
        });

        card.append(head, barTrack, checks);
        log.append(card);
      });
    }

    const stepLi = document.getElementById('pipe-step-linkedin');
    const stepCu = document.getElementById('pipe-step-clickup');
    const stepSl = document.getElementById('pipe-step-slack');
    [stepLi, stepCu, stepSl].forEach(el => el.classList.remove('done-step'));
    if (workspace.lastPipelineRun) {
      const run = workspace.lastPipelineRun;
      document.getElementById('pipeline-last-run').textContent = `Latest run: ${run.name} (${run.role}) → ${run.clickupProject} → ${run.slackChannel || 'ClickUp only'}`;
      document.getElementById('pipe-linkedin-sub').textContent = `${run.name} approved`;
      document.getElementById('pipe-clickup-sub').textContent = `Assigned to ${run.clickupProject}`;
      document.getElementById('pipe-slack-sub').textContent = run.slackChannel ? `Added to ${run.slackChannel}` : 'Skipped Slack';
      stepLi.classList.add('done-step');
      stepCu.classList.add('done-step');
      if (run.slackChannel) stepSl.classList.add('done-step');
    } else {
      document.getElementById('pipeline-last-run').textContent = 'Hire on LinkedIn → Assign to ClickUp Project → Provision in Slack Workspace';
      document.getElementById('pipe-linkedin-sub').textContent = 'Select applicant or enter hire';
      document.getElementById('pipe-clickup-sub').textContent = 'Assigned to live ClickUp task';
      document.getElementById('pipe-slack-sub').textContent = 'Added to Slack workspace channel';
    }
  }

  function openPipelineModal(prefill = {}) {
    pendingHireSource = prefill.source || null;
    document.getElementById('pipe-candidate-name').value = prefill.name || '';
    document.getElementById('pipe-candidate-email').value = prefill.email || '';
    document.getElementById('pipe-candidate-role').value = prefill.role || '';

    const taskSelect = document.getElementById('pipe-clickup-task');
    taskSelect.replaceChildren();
    const liveProjects = workspace.clickupProjects || [];
    if (!liveProjects.length && !workspace.clickupTasks.length) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = 'Connect & Sync ClickUp first to see your real projects';
      taskSelect.append(opt);
    } else {
      liveProjects.forEach(proj => {
        const opt = document.createElement('option');
        opt.value = proj.id;
        opt.textContent = `[Project] ${proj.space} / ${proj.name}`;
        taskSelect.append(opt);
      });
      workspace.clickupTasks.forEach(task => {
        const opt = document.createElement('option');
        opt.value = task.id;
        opt.textContent = `[Task] ${task.project} — ${task.title} (${task.status})`;
        taskSelect.append(opt);
      });
      if (prefill.taskId) taskSelect.value = prefill.taskId;
    }

    const channelSelect = document.getElementById('pipe-slack-channel');
    channelSelect.replaceChildren();
    workspace.slackChannels.forEach(ch => {
      const opt = document.createElement('option');
      opt.value = ch.name;
      opt.textContent = `${ch.name} (${ch.linkedProject})`;
      channelSelect.append(opt);
    });

    const syncSelectedChannel = () => {
      const selectedTask = workspace.clickupTasks.find(t => t.id === taskSelect.value);
      const targetName = selectedTask?.slackChannel || (selectedTask ? `#proj-${selectedTask.project.toLowerCase().replace(/[^a-z0-9]+/g, '-')}` : '#general');
      if (targetName) {
        const hasOption = [...channelSelect.options].some(o => o.value === targetName);
        if (!hasOption) {
          const opt = document.createElement('option');
          opt.value = targetName;
          opt.textContent = `${targetName} (Link to ${selectedTask?.project || 'Workspace'})`;
          channelSelect.append(opt);
        }
        channelSelect.value = targetName;
      }
    };
    taskSelect.onchange = syncSelectedChannel;
    syncSelectedChannel();

    document.getElementById('pipe-add-slack').checked = true;
    document.getElementById('pipe-slack-channel-wrap').hidden = false;
    document.getElementById('pipeline-modal').hidden = false;
  }

  function renderLinkedIn() {
    const pendingMsgs = workspace.linkedinMessages.filter(m => m.status === 'pending').length;
    const allApplicants = workspace.linkedinJobs.flatMap(j => j.applicants);
    const inPipeline = allApplicants.filter(a => a.status !== 'hired').length;

    document.getElementById('li-stat-pending').textContent = String(pendingMsgs);
    document.getElementById('li-stat-jobs').textContent = String(workspace.linkedinJobs.length);
    document.getElementById('li-stat-hired').textContent = String(workspace.hiredWorkers.length);
    document.getElementById('li-stat-workers').textContent = String(inPipeline + workspace.hiredWorkers.length);

    const connPill = document.getElementById('linkedin-conn-pill');
    const liConnected = connectedAccounts.linkedin?.connected;
    connPill.textContent = liConnected
      ? `Connected: ${connectedAccounts.linkedin.account?.name || connectedAccounts.linkedin.account?.email || 'LinkedIn'}`
      : 'Not connected — connect in Profile';
    connPill.className = `pill ${liConnected ? 'pill-live' : 'pill-pending'}`;

    const jobsList = document.getElementById('linkedin-jobs-list');
    jobsList.replaceChildren();
    if (!workspace.linkedinJobs.length) {
      const notice = liConnected
        ? `Signed in as ${connectedAccounts.linkedin.account?.name || 'LinkedIn Member'}. LinkedIn's standard OAuth API provides profile identity only (Jobs & Inbox APIs require LinkedIn Partner/Recruiter approval). Click "+ Hire Candidate" to onboard someone directly.`
        : 'Connect your LinkedIn account in Profile → Connected Accounts to verify your LinkedIn identity.';
      jobsList.append(createEmptyNotice(notice));
    } else {
      workspace.linkedinJobs.forEach(job => {
        const card = document.createElement('div');
        const isOpen = expandedIds.has(job.id);
        card.className = `expand-card${isOpen ? ' open' : ''}`;

        const summary = document.createElement('button');
        summary.type = 'button';
        summary.className = 'expand-summary';
        const titleWrap = document.createElement('div');
        titleWrap.className = 'expand-title-wrap';
        const title = document.createElement('strong');
        title.textContent = job.title;
        const sub = document.createElement('small');
        sub.textContent = `${job.department} · ${job.applicants.length} applicants`;
        titleWrap.append(title, sub);

        const right = document.createElement('div');
        right.className = 'expand-right';
        right.append(makePill(`${job.applicants.filter(a => a.status === 'hired').length} hired`, 'pill-hired'));
        const chev = document.createElement('span');
        chev.className = 'chevron';
        chev.textContent = '▾';
        right.append(chev);
        summary.append(titleWrap, right);
        summary.addEventListener('click', () => {
          if (expandedIds.has(job.id)) expandedIds.delete(job.id);
          else expandedIds.add(job.id);
          renderLinkedIn();
        });

        const body = document.createElement('div');
        body.className = 'expand-body';
        const subList = document.createElement('div');
        subList.className = 'sub-list';

        job.applicants.forEach(applicant => {
          const row = document.createElement('div');
          row.className = 'sub-row';
          const info = document.createElement('div');
          info.className = 'sub-row-info';
          const name = document.createElement('strong');
          name.textContent = `${applicant.name} — ${applicant.role}`;
          const exp = document.createElement('small');
          exp.textContent = `${applicant.experience} · ${applicant.note}`;
          info.append(name, exp);

          const actions = document.createElement('div');
          actions.className = 'sub-row-actions';
          actions.append(makePill(applicant.status, `pill-${applicant.status}`));
          if (applicant.status !== 'hired') {
            const hireBtn = document.createElement('button');
            hireBtn.className = 'btn-primary btn-sm';
            hireBtn.textContent = 'Hire & Add to Pipeline';
            hireBtn.addEventListener('click', () => {
              openPipelineModal({
                name: applicant.name,
                role: applicant.role,
                taskId: job.defaultProjectId,
                source: { type: 'applicant', jobId: job.id, applicantId: applicant.id }
              });
            });
            actions.append(hireBtn);
          }
          row.append(info, actions);
          subList.append(row);
        });

        body.append(subList);
        card.append(summary, body);
        jobsList.append(card);
      });
    }

    const msgList = document.getElementById('linkedin-messages-list');
    msgList.replaceChildren();
    const filteredMsgs = workspace.linkedinMessages.filter(m => activeLinkedinMsgFilter === 'all' || m.status === activeLinkedinMsgFilter);
    if (!filteredMsgs.length) {
      msgList.append(createEmptyNotice(connectedAccounts.gmail?.connected
        ? 'No LinkedIn message emails found yet. Click "Sync LinkedIn emails" above.'
        : 'Connect Gmail in Profile → Connected Accounts — LinkedIn messages are read from LinkedIn notification emails.'));
    } else {
      filteredMsgs.forEach(msg => {
        const card = document.createElement('div');
        const isOpen = expandedIds.has(msg.id);
        card.className = `expand-card${isOpen ? ' open' : ''}`;

        const summary = document.createElement('button');
        summary.type = 'button';
        summary.className = 'expand-summary';
        const titleWrap = document.createElement('div');
        titleWrap.className = 'expand-title-wrap';
        const title = document.createElement('strong');
        title.textContent = `${msg.sender} · ${msg.role}`;
        const sub = document.createElement('small');
        sub.textContent = `${msg.preview} (${msg.time})`;
        titleWrap.append(title, sub);

        const right = document.createElement('div');
        right.className = 'expand-right';
        right.append(makePill(msg.status, `pill-${msg.status}`));
        const chev = document.createElement('span');
        chev.className = 'chevron';
        chev.textContent = '▾';
        right.append(chev);
        summary.append(titleWrap, right);
        summary.addEventListener('click', () => {
          if (expandedIds.has(msg.id)) expandedIds.delete(msg.id);
          else expandedIds.add(msg.id);
          renderLinkedIn();
        });

        const body = document.createElement('div');
        body.className = 'expand-body';
        const text = document.createElement('p');
        text.className = 'card-sub';
        text.textContent = msg.fullText;
        body.append(text);

        if (msg.replies?.length) {
          const repList = document.createElement('div');
          repList.className = 'sub-list';
          msg.replies.forEach(replyText => {
            const repRow = document.createElement('div');
            repRow.className = 'sub-row';
            const small = document.createElement('small');
            small.textContent = `You: ${replyText}`;
            repRow.append(small);
            repList.append(repRow);
          });
          body.append(repList);
        }

        const replyForm = document.createElement('form');
        replyForm.className = 'inline-form';
        const input = document.createElement('input');
        input.type = 'text';
        input.placeholder = `Note your reply to ${msg.sender} (send it on LinkedIn)…`;
        const sendBtn = document.createElement('button');
        sendBtn.type = 'submit';
        sendBtn.className = 'btn-secondary btn-sm';
        sendBtn.textContent = 'Mark replied';
        const openBtn = document.createElement('button');
        openBtn.type = 'button';
        openBtn.className = 'btn-secondary btn-sm';
        openBtn.textContent = 'Open in LinkedIn';
        openBtn.addEventListener('click', () => {
          ipcRenderer.invoke('open-external', 'https://www.linkedin.com/messaging/').catch(() => {});
        });
        const hireBtn = document.createElement('button');
        hireBtn.type = 'button';
        hireBtn.className = 'btn-primary btn-sm';
        hireBtn.textContent = 'Hire';
        hireBtn.addEventListener('click', () => {
          openPipelineModal({
            name: msg.sender,
            role: msg.role,
            source: { type: 'message', msgId: msg.id }
          });
        });
        replyForm.append(input, sendBtn, openBtn, hireBtn);
        replyForm.addEventListener('submit', e => {
          e.preventDefault();
          const val = input.value.trim();
          if (!val) return;
          msg.replies = msg.replies || [];
          msg.replies.push(val);
          msg.status = 'replied';
          addNotification('linkedin', `Replied to ${msg.sender}`, val);
          saveWorkspace();
          renderAll();
        });

        body.append(replyForm);
        card.append(summary, body);
        msgList.append(card);
      });
    }

    const detectedList = document.getElementById('gmail-detected-candidates-list');
    detectedList.replaceChildren();
    const detected = workspace.detectedCandidates || [];
    if (!detected.length) {
      const msg = connectedAccounts.gmail?.connected
        ? 'No hiring, LinkedIn, or application emails detected in your latest Gmail inbox.'
        : 'Connect Gmail in Profile → Connected Accounts to automatically detect hiring & LinkedIn candidate emails.';
      detectedList.append(createEmptyNotice(msg));
    } else {
      detected.forEach(cand => {
        const row = document.createElement('div');
        row.className = 'sub-row';
        const info = document.createElement('div');
        info.className = 'sub-row-info';
        const title = document.createElement('strong');
        title.textContent = `${cand.name}${cand.email ? ` <${cand.email}>` : ''}`;
        const sub = document.createElement('small');
        sub.textContent = `${cand.role} · ${cand.snippet || ''}`;
        info.append(title, sub);
        const actions = document.createElement('div');
        actions.className = 'sub-row-actions';
        actions.append(makePill('Gmail Live', 'pill-gmail'));
        if (currentRole === 'Admin') {
          const btn = document.createElement('button');
          btn.className = 'btn-primary btn-sm';
          btn.textContent = 'Import to Pipeline';
          btn.addEventListener('click', () => {
            openPipelineModal({ name: cand.name, email: cand.email, role: cand.role });
          });
          actions.append(btn);
        }
        row.append(info, actions);
        detectedList.append(row);
      });
    }
  }

  function renderClickUp() {
    const tasks = workspace.clickupTasks;
    const todoCount = tasks.filter(t => t.status === 'todo').length;
    const progressCount = tasks.filter(t => t.status === 'in-progress').length;
    const doneCount = tasks.filter(t => t.status === 'completed').length;

    document.getElementById('cu-stat-total').textContent = String(tasks.length);
    document.getElementById('cu-stat-todo').textContent = String(todoCount);
    document.getElementById('cu-stat-progress').textContent = String(progressCount);
    document.getElementById('cu-stat-completed').textContent = String(doneCount);

    const chips = document.getElementById('clickup-projects-chips');
    chips.replaceChildren();
    (workspace.clickupProjects || []).forEach(proj => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'project-chip';
      chip.textContent = `${proj.space} / ${proj.name} · + Hire`;
      chip.title = `Launch Hiring Pipeline for ${proj.name}`;
      chip.addEventListener('click', () => openPipelineModal({ taskId: proj.id }));
      chips.append(chip);
    });

    const list = document.getElementById('clickup-tasks-list');
    list.replaceChildren();
    const filtered = tasks.filter(t => activeClickupFilter === 'all' || t.status === activeClickupFilter);

    if (!filtered.length) {
      const msg = connectedAccounts.clickup?.connected
        ? 'No tasks found in this ClickUp filter. Click "Sync ClickUp" or "+ New Project / Task".'
        : 'Connect your ClickUp account in Profile → Connected Accounts to fetch live projects & tasks.';
      list.append(createEmptyNotice(msg));
      return;
    }

    filtered.forEach(task => {
      const card = document.createElement('div');
      const isOpen = expandedIds.has(task.id);
      card.className = `expand-card${isOpen ? ' open' : ''}`;

      const summary = document.createElement('button');
      summary.type = 'button';
      summary.className = 'expand-summary';
      const titleWrap = document.createElement('div');
      titleWrap.className = 'expand-title-wrap';
      const title = document.createElement('strong');
      title.textContent = `${task.project} — ${task.title}`;
      const sub = document.createElement('small');
      const assigneesText = task.assignees.length ? task.assignees.join(', ') : 'Unassigned';
      sub.textContent = `Assigned: ${assigneesText} · Slack: ${task.slackChannel || 'None'}`;
      titleWrap.append(title, sub);

      const right = document.createElement('div');
      right.className = 'expand-right';
      const statusLabel = task.status === 'in-progress' ? 'In Progress' : task.status === 'completed' ? 'Completed' : 'To Do';
      right.append(makePill(statusLabel, `pill-${task.status}`));
      const chev = document.createElement('span');
      chev.className = 'chevron';
      chev.textContent = '▾';
      right.append(chev);
      summary.append(titleWrap, right);
      summary.addEventListener('click', () => {
        if (expandedIds.has(task.id)) expandedIds.delete(task.id);
        else expandedIds.add(task.id);
        renderClickUp();
      });

      const body = document.createElement('div');
      body.className = 'expand-body';
      const desc = document.createElement('p');
      desc.className = 'card-sub';
      desc.textContent = task.description || 'No description provided.';

      const controls = document.createElement('div');
      controls.className = 'sub-row section-spacer-sm';
      const info = document.createElement('div');
      info.className = 'sub-row-info';
      const pLabel = document.createElement('strong');
      pLabel.textContent = `Priority: ${(task.priority || 'normal').toUpperCase()}`;
      const cLabel = document.createElement('small');
      cLabel.textContent = `Linked Slack Channel: ${task.slackChannel || 'Not linked'}`;
      info.append(pLabel, cLabel);

      const actions = document.createElement('div');
      actions.className = 'sub-row-actions';
      const statusSelect = document.createElement('select');
      statusSelect.className = 'filter-pill';
      [['todo', 'To Do'], ['in-progress', 'In Progress'], ['completed', 'Completed']].forEach(([val, lbl]) => {
        const opt = document.createElement('option');
        opt.value = val;
        opt.textContent = lbl;
        statusSelect.append(opt);
      });
      statusSelect.value = task.status;
      statusSelect.addEventListener('change', () => {
        if (window.omniViews?.setTaskStatus) {
          window.omniViews.setTaskStatus(task, statusSelect.value);
          return;
        }
        task.status = statusSelect.value;
        addNotification('clickup', `Task updated: ${task.title}`, `Status changed to ${task.status}`);
        saveWorkspace();
        renderAll();
      });

      const slackBtn = document.createElement('button');
      slackBtn.className = 'btn-secondary btn-sm';
      slackBtn.textContent = 'Open Slack Channel';
      slackBtn.addEventListener('click', () => {
        let ch = workspace.slackChannels.find(c => c.name === task.slackChannel);
        if (!ch) {
          ch = {
            id: `ch-${Date.now()}`,
            name: task.slackChannel || `#proj-${task.project.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
            workspace: workspace.slackWorkspace?.name || connectedAccounts.slack?.account?.workspace || 'Slack Workspace',
            linkedProject: task.project,
            members: [...task.assignees],
            messages: [{ author: 'OmniDesk Bot', text: `Channel linked to ClickUp project "${task.project}".`, time: 'Just now' }]
          };
          workspace.slackChannels.push(ch);
          saveWorkspace();
        }
        expandedIds.add(ch.id);
        renderAll();
        switchTab('slack');
      });

      actions.append(statusSelect, slackBtn);
      controls.append(info, actions);
      body.append(desc, controls);
      card.append(summary, body);
      list.append(card);
    });
  }

  function renderSlack() {
    const slConn = connectedAccounts.slack;
    const workspaceName = workspace.slackWorkspace?.name || slConn?.account?.workspace || 'Not connected';
    document.getElementById('sl-stat-workspaces').textContent = slConn?.connected ? '1' : '0';
    document.getElementById('sl-workspace-name').textContent = workspaceName;
    document.getElementById('sl-stat-channels').textContent = String(workspace.slackChannels.length);

    const uniqueMembers = new Set([
      ...(workspace.slackMembers || []).map(m => m.name),
      ...workspace.slackChannels.flatMap(c => c.members || [])
    ]);
    document.getElementById('sl-stat-members').textContent = String(uniqueMembers.size);
    const slackUnread = workspace.notifications.filter(n => n.app === 'slack' && n.unread).length;
    document.getElementById('sl-stat-alerts').textContent = String(slackUnread);

    const wsPill = document.getElementById('slack-workspace-pill');
    wsPill.textContent = slConn?.connected ? `Connected: ${workspaceName}` : 'Not connected — connect in Profile';
    wsPill.className = `pill ${slConn?.connected ? 'pill-live' : 'pill-pending'}`;

    const wsSummary = document.getElementById('slack-workspaces-summary');
    wsSummary.replaceChildren();
    if (slConn?.connected) {
      const wsRow = document.createElement('div');
      wsRow.className = 'sub-row';
      const wsInfo = document.createElement('div');
      wsInfo.className = 'sub-row-info';
      const wsTitle = document.createElement('strong');
      wsTitle.textContent = `${workspaceName} Workspace`;
      const wsSub = document.createElement('small');
      wsSub.textContent = `${workspace.slackChannels.length} channels · ${uniqueMembers.size} live members`;
      wsInfo.append(wsTitle, wsSub);
      wsRow.append(wsInfo, makePill('Live Connected', 'pill-live'));
      wsSummary.append(wsRow);
    } else {
      wsSummary.append(createEmptyNotice('Connect your Slack account in Profile → Connected Accounts to load your live workspace & members.'));
    }

    const list = document.getElementById('slack-channels-list');
    list.replaceChildren();
    if (!workspace.slackChannels.length) {
      const msg = workspace.slackMissingChannelsScope
        ? 'Slack workspace & members loaded live. To list live Slack channels too, add "channels:read" under User Token Scopes in Slack Dashboard and reconnect, or click "+ Create Channel".'
        : slConn?.connected
          ? 'No channels loaded yet. Click "+ Create Channel" or run the Hiring Pipeline.'
          : 'No Slack channels to show yet.';
      list.append(createEmptyNotice(msg));
      return;
    }

    workspace.slackChannels.forEach(channel => {
      const card = document.createElement('div');
      const isOpen = expandedIds.has(channel.id);
      card.className = `expand-card${isOpen ? ' open' : ''}`;

      const summary = document.createElement('button');
      summary.type = 'button';
      summary.className = 'expand-summary';
      const titleWrap = document.createElement('div');
      titleWrap.className = 'expand-title-wrap';
      const title = document.createElement('strong');
      title.textContent = channel.name;
      const sub = document.createElement('small');
      sub.textContent = `Project: ${channel.linkedProject} · ${(channel.members || []).length} members · ${(channel.messages || []).length} messages`;
      titleWrap.append(title, sub);

      const right = document.createElement('div');
      right.className = 'expand-right';
      right.append(makePill(channel.linkedProject, 'pill-slack'));
      const chev = document.createElement('span');
      chev.className = 'chevron';
      chev.textContent = '▾';
      right.append(chev);
      summary.append(titleWrap, right);
      summary.addEventListener('click', () => {
        if (expandedIds.has(channel.id)) expandedIds.delete(channel.id);
        else expandedIds.add(channel.id);
        renderSlack();
      });

      const body = document.createElement('div');
      body.className = 'expand-body';
      const membersLine = document.createElement('p');
      membersLine.className = 'card-sub';
      membersLine.textContent = `Members: ${(channel.members || []).join(', ') || 'None yet'}`;
      body.append(membersLine);

      const msgList = document.createElement('div');
      msgList.className = 'sub-list';
      (channel.messages || []).slice(-5).forEach(msg => {
        const mRow = document.createElement('div');
        mRow.className = 'sub-row';
        const mInfo = document.createElement('div');
        mInfo.className = 'sub-row-info';
        const mAuthor = document.createElement('strong');
        mAuthor.textContent = `${msg.author} · ${msg.time}`;
        const mText = document.createElement('small');
        mText.textContent = msg.text;
        mInfo.append(mAuthor, mText);
        mRow.append(mInfo);
        msgList.append(mRow);
      });
      body.append(msgList);

      const form = document.createElement('form');
      form.className = 'inline-form';
      const input = document.createElement('input');
      input.type = 'text';
      input.placeholder = `Message ${channel.name}...`;
      const btn = document.createElement('button');
      btn.type = 'submit';
      btn.className = 'btn-primary btn-sm';
      btn.textContent = 'Send';
      form.append(input, btn);
      form.addEventListener('submit', e => {
        e.preventDefault();
        const text = input.value.trim();
        if (!text) return;
        const sender = document.getElementById('profile-display-name').textContent || 'You';
        channel.messages = channel.messages || [];
        channel.messages.push({ author: sender, text, time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) });
        addNotification('slack', `New message in ${channel.name}`, `${sender}: ${text}`);
        saveWorkspace();
        renderAll();
      });

      body.append(form);
      card.append(summary, body);
      list.append(card);
    });
  }

  function renderAnalytics() {
    const tasks = workspace.clickupTasks || [];
    const todo = tasks.filter(t => t.status === 'todo').length;
    const progress = tasks.filter(t => t.status === 'in-progress').length;
    const done = tasks.filter(t => t.status === 'completed').length;
    const total = tasks.length;

    document.getElementById('leg-todo').textContent = String(todo);
    document.getElementById('leg-progress').textContent = String(progress);
    document.getElementById('leg-done').textContent = String(done);
    document.getElementById('donut-center-pct').textContent = total ? `${Math.round((done / total) * 100)}%` : '0%';
    document.getElementById('chart-sprint-summary').textContent = total ? `${total} total tasks` : 'No tasks synced yet';

    const circ = 2 * Math.PI * 46;
    const doneLen = total ? (done / total) * circ : 0;
    const progLen = total ? (progress / total) * circ : 0;
    const todoLen = total ? (todo / total) * circ : 0;

    const segDone = document.getElementById('seg-done');
    const segProg = document.getElementById('seg-progress');
    const segTodo = document.getElementById('seg-todo');
    segDone.style.strokeDasharray = `${doneLen} ${circ}`;
    segDone.style.strokeDashoffset = '0';
    segProg.style.strokeDasharray = `${progLen} ${circ}`;
    segProg.style.strokeDashoffset = `${-doneLen}`;
    segTodo.style.strokeDasharray = `${todoLen} ${circ}`;
    segTodo.style.strokeDashoffset = `${-(doneLen + progLen)}`;

    const detectedCount = (workspace.detectedCandidates || []).length;
    const cuAssigned = workspace.hiredWorkers.length;
    const slAdded = workspace.hiredWorkers.filter(w => Boolean(w.slackChannel)).length;
    const maxFunnel = Math.max(1, detectedCount, cuAssigned, slAdded);
    document.getElementById('fun-detected').textContent = String(detectedCount);
    document.getElementById('fun-clickup').textContent = String(cuAssigned);
    document.getElementById('fun-slack').textContent = String(slAdded);
    document.getElementById('bar-detected').style.width = `${Math.round((detectedCount / maxFunnel) * 100)}%`;
    document.getElementById('bar-clickup').style.width = `${Math.round((cuAssigned / maxFunnel) * 100)}%`;
    document.getElementById('bar-slack').style.width = `${Math.round((slAdded / maxFunnel) * 100)}%`;
  }

  function renderAll() {
    renderHome();
    renderAnalytics();
    renderLinkedIn();
    renderClickUp();
    renderSlack();
    renderNotifications();
    document.dispatchEvent(new CustomEvent('omni:render'));
  }

  // --- Live Sync Functions ---
  async function syncClickUp(showNotification = true) {
    if (isSyncingClickUp || !connectedAccounts.clickup?.connected) return;
    isSyncingClickUp = true;
    const btn = document.getElementById('btn-sync-clickup');
    btn.disabled = true;
    btn.textContent = 'Syncing…';
    try {
      const result = await ipcRenderer.invoke('sync-clickup');
      workspace.clickupProjects = result.projects || [];
      const localOnly = workspace.clickupTasks.filter(t => t.source !== 'clickup-live');
      workspace.clickupTasks = [...(result.tasks || []), ...localOnly];
      document.getElementById('cu-sync-meta').textContent = `Synced ${new Date(result.syncedAt).toLocaleTimeString()} · ${workspace.clickupProjects.length} projects, ${(result.tasks || []).length} tasks`;
      if (showNotification) {
        addNotification('clickup', 'ClickUp workspace synced', `${workspace.clickupProjects.length} projects & ${(result.tasks || []).length} tasks fetched`);
      }
      saveWorkspace();
      renderAll();
    } catch (error) {
      document.getElementById('cu-sync-meta').textContent = readableError(error);
    } finally {
      isSyncingClickUp = false;
      btn.disabled = false;
      btn.textContent = 'Sync ClickUp';
    }
  }

  async function syncSlack(showNotification = false) {
    if (isSyncingSlack || !connectedAccounts.slack?.connected) return;
    isSyncingSlack = true;
    try {
      const result = await ipcRenderer.invoke('sync-slack');
      workspace.slackWorkspace = result.workspace;
      workspace.slackMembers = result.members || [];
      workspace.slackMissingChannelsScope = Boolean(result.missingChannelsScope);
      if (result.channels?.length) {
        const localOnly = workspace.slackChannels.filter(c => c.source !== 'slack-live');
        workspace.slackChannels = [...result.channels, ...localOnly];
      }
      if (showNotification) {
        addNotification('slack', `Synced ${result.workspace.name}`, `${workspace.slackMembers.length} live members loaded`);
      }
      saveWorkspace();
      renderAll();
    } catch {
      // Keep current state if Slack API temporarily fails.
    } finally {
      isSyncingSlack = false;
    }
  }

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
    workspace.linkedinJobs.forEach(j => {
      if (j.title.toLowerCase().includes(query)) results.push({ label: j.title, app: 'linkedin', id: j.id });
      j.applicants.forEach(a => {
        if (a.name.toLowerCase().includes(query) || a.role.toLowerCase().includes(query)) {
          results.push({ label: `${a.name} (${a.role})`, app: 'linkedin', id: j.id });
        }
      });
    });
    workspace.clickupTasks.forEach(t => {
      if (t.title.toLowerCase().includes(query) || t.project.toLowerCase().includes(query)) {
        results.push({ label: `${t.project}: ${t.title}`, app: 'clickup', id: t.id });
      }
    });
    workspace.slackChannels.forEach(c => {
      if (c.name.toLowerCase().includes(query) || c.linkedProject.toLowerCase().includes(query)) {
        results.push({ label: `${c.name} (${c.linkedProject})`, app: 'slack', id: c.id });
      }
    });

    searchDropdown.replaceChildren();
    if (!results.length) {
      searchDropdown.append(createEmptyNotice('No matching live jobs, tasks, or channels.'));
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
          expandedIds.add(res.id);
          searchDropdown.hidden = true;
          searchInput.value = '';
          renderAll();
          switchTab(res.app);
        });
        searchDropdown.append(item);
      });
    }
    searchDropdown.hidden = false;
  });

  document.addEventListener('click', e => {
    if (!e.target.closest('.search-box')) searchDropdown.hidden = true;
  });

  // --- Filters & Modals ---
  document.getElementById('home-notif-filters').addEventListener('click', e => {
    const btn = e.target.closest('.filter-pill');
    if (!btn) return;
    document.querySelectorAll('#home-notif-filters .filter-pill').forEach(p => p.classList.remove('active'));
    btn.classList.add('active');
    activeNotifFilter = btn.dataset.app;
    renderNotifications();
  });

  document.getElementById('drawer-notif-filters').addEventListener('click', e => {
    const btn = e.target.closest('.filter-pill');
    if (!btn) return;
    document.querySelectorAll('#drawer-notif-filters .filter-pill').forEach(p => p.classList.remove('active'));
    btn.classList.add('active');
    renderNotifications();
  });

  document.getElementById('linkedin-msg-filters').addEventListener('click', e => {
    const btn = e.target.closest('.filter-pill');
    if (!btn) return;
    document.querySelectorAll('#linkedin-msg-filters .filter-pill').forEach(p => p.classList.remove('active'));
    btn.classList.add('active');
    activeLinkedinMsgFilter = btn.dataset.filter;
    renderLinkedIn();
  });

  document.getElementById('clickup-status-filters').addEventListener('click', e => {
    const btn = e.target.closest('.filter-pill');
    if (!btn) return;
    document.querySelectorAll('#clickup-status-filters .filter-pill').forEach(p => p.classList.remove('active'));
    btn.classList.add('active');
    activeClickupFilter = btn.dataset.status;
    renderClickUp();
  });

  document.getElementById('btn-mark-all-read').addEventListener('click', () => {
    workspace.notifications.forEach(n => { n.unread = false; });
    saveWorkspace();
    renderNotifications();
  });

  document.getElementById('btn-clear-notifs').addEventListener('click', () => {
    workspace.notifications = [];
    saveWorkspace();
    renderNotifications();
  });

  document.getElementById('btn-sync-slack').addEventListener('click', () => syncSlack(true));

  document.getElementById('btn-sync-all').addEventListener('click', async () => {
    const btn = document.getElementById('btn-sync-all');
    btn.classList.add('spinning');
    btn.disabled = true;
    try {
      await loadAccounts();
      await syncConnectedProvidersOnLoad();
      document.dispatchEvent(new CustomEvent('omni:sync-all'));
    } finally {
      btn.classList.remove('spinning');
      btn.disabled = false;
    }
  });

  document.getElementById('btn-notifications').addEventListener('click', () => {
    const drawer = document.getElementById('notifications-drawer');
    drawer.hidden = !drawer.hidden;
  });
  document.getElementById('btn-close-notif-drawer').addEventListener('click', () => {
    document.getElementById('notifications-drawer').hidden = true;
  });

  document.querySelectorAll('[data-close-modal]').forEach(btn => {
    btn.addEventListener('click', () => {
      document.getElementById(btn.getAttribute('data-close-modal')).hidden = true;
    });
  });

  document.getElementById('btn-quick-onboard').addEventListener('click', () => openPipelineModal());
  document.getElementById('btn-home-run-pipeline').addEventListener('click', () => openPipelineModal());
  document.getElementById('btn-linkedin-quick-hire').addEventListener('click', () => openPipelineModal());
  document.getElementById('btn-new-task').addEventListener('click', () => {
    document.getElementById('task-modal').hidden = false;
  });
  document.getElementById('btn-new-channel').addEventListener('click', () => {
    document.getElementById('new-channel-workspace').value = workspace.slackWorkspace?.name || 'Slack Workspace';
    document.getElementById('channel-modal').hidden = false;
  });

  document.getElementById('pipe-add-slack').addEventListener('change', e => {
    document.getElementById('pipe-slack-channel-wrap').hidden = !e.target.checked;
  });

  document.getElementById('pipeline-form').addEventListener('submit', async e => {
    e.preventDefault();
    const name = document.getElementById('pipe-candidate-name').value.trim();
    const email = document.getElementById('pipe-candidate-email').value.trim();
    const role = document.getElementById('pipe-candidate-role').value.trim();
    const targetId = document.getElementById('pipe-clickup-task').value;
    const addToSlack = document.getElementById('pipe-add-slack').checked;
    const channelName = document.getElementById('pipe-slack-channel').value;

    const projectObj = (workspace.clickupProjects || []).find(p => p.id === targetId);
    const task = workspace.clickupTasks.find(t => t.id === targetId);
    const projectLabel = projectObj ? projectObj.name : task?.project;
    if (!projectLabel) return;

    if (pendingHireSource?.type === 'candidate') {
      const candidate = (workspace.candidates || []).find(c => c.id === pendingHireSource.candidateId);
      if (candidate) { candidate.stage = 'hired'; candidate.hiredFor = projectLabel; }
    } else if (pendingHireSource?.type === 'applicant') {
      const job = workspace.linkedinJobs.find(j => j.id === pendingHireSource.jobId);
      const app = job?.applicants.find(a => a.id === pendingHireSource.applicantId);
      if (app) app.status = 'hired';
    } else if (pendingHireSource?.type === 'message') {
      const msg = workspace.linkedinMessages.find(m => m.id === pendingHireSource.msgId);
      if (msg) {
        msg.status = 'replied';
        msg.replies.push(`Hired for ${projectLabel}!`);
      }
    }

    if (task) {
      if (!task.assignees.includes(name)) task.assignees.push(name);
      if (task.status === 'todo') task.status = 'in-progress';
      expandedIds.add(task.id);
    }

    const slackChannelObj = workspace.slackChannels.find(c => c.name === channelName);
    const apiReport = await ipcRenderer.invoke('execute-hiring-pipeline', {
      candidateName: name,
      candidateEmail: email,
      candidateRole: role,
      clickupTargetId: targetId,
      addToSlack,
      slackChannelId: slackChannelObj?.id || null
    });

    if (connectedAccounts.clickup?.connected) {
      await syncClickUp(false);
    }

    let provisionedChannel = null;
    if (addToSlack && channelName) {
      provisionedChannel = channelName;
      let channel = slackChannelObj;
      if (!channel) {
        channel = {
          id: `ch-${Date.now()}`,
          name: channelName,
          workspace: workspace.slackWorkspace?.name || connectedAccounts.slack?.account?.workspace || 'Slack Workspace',
          linkedProject: projectLabel,
          members: [],
          messages: []
        };
        workspace.slackChannels.push(channel);
      }
      if (!channel.members.includes(name)) channel.members.push(name);
      channel.messages = channel.messages || [];
      channel.messages.push({
        author: 'OmniDesk Pipeline',
        text: `${name} (${role}) → ClickUp: ${apiReport.clickup} | Slack: ${apiReport.slack}`,
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      });
      expandedIds.add(channel.id);
    }

    workspace.hiredWorkers.unshift({
      id: `hire-${Date.now()}`,
      name,
      role,
      clickupProject: projectLabel,
      slackChannel: provisionedChannel,
      hiredAt: 'Just now',
      checklist: [
        { label: 'ClickUp Assigned', done: true },
        { label: 'Slack Added', done: Boolean(provisionedChannel) },
        { label: 'Welcome Kit Sent', done: false },
        { label: 'First Sprint Ready', done: false }
      ]
    });
    workspace.lastPipelineRun = { name, role, clickupProject: projectLabel, slackChannel: provisionedChannel };
    await ipcRenderer.invoke('log-activity', {
      category: 'pipeline',
      title: `Hired ${name} (${role})`,
      details: `ClickUp: ${apiReport.clickup} | Slack: ${apiReport.slack}`
    }).catch(() => {});
    loadAuditAndTeam();

    addNotification('linkedin', `Hired ${name} (${role})`, `Target project: ${projectLabel}`);
    addNotification('clickup', `${projectLabel} updated`, apiReport.clickup);
    if (provisionedChannel) {
      addNotification('slack', `${provisionedChannel} updated`, apiReport.slack);
    }

    document.getElementById('pipeline-modal').hidden = true;
    saveWorkspace();
    renderAll();
    switchTab('home');
  });

  document.getElementById('task-form').addEventListener('submit', e => {
    e.preventDefault();
    const title = document.getElementById('new-task-title').value.trim();
    const project = document.getElementById('new-task-project').value.trim();
    const status = document.getElementById('new-task-status').value;
    let slackChannel = document.getElementById('new-task-channel').value.trim();
    if (!slackChannel) slackChannel = `#proj-${project.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`;
    if (!slackChannel.startsWith('#')) slackChannel = `#${slackChannel}`;
    const description = document.getElementById('new-task-desc').value.trim();

    const newTask = {
      id: `task-${Date.now()}`,
      title,
      project,
      status,
      priority: 'normal',
      description: description || `Project task for ${project}.`,
      assignees: [],
      slackChannel,
      source: 'workspace'
    };
    workspace.clickupTasks.unshift(newTask);
    expandedIds.add(newTask.id);
    addNotification('clickup', `New task created: ${title}`, `Project: ${project}`);
    document.getElementById('task-form').reset();
    document.getElementById('task-modal').hidden = true;
    saveWorkspace();
    renderAll();
  });

  document.getElementById('channel-form').addEventListener('submit', e => {
    e.preventDefault();
    let name = document.getElementById('new-channel-name').value.trim();
    if (!name.startsWith('#')) name = `#${name}`;
    const wsName = document.getElementById('new-channel-workspace').value.trim() || 'Slack Workspace';
    const linkedProject = document.getElementById('new-channel-project').value.trim() || 'General';
    const ch = {
      id: `ch-${Date.now()}`,
      name,
      workspace: wsName,
      linkedProject,
      members: [],
      messages: [{ author: 'OmniDesk Bot', text: `Channel ${name} provisioned for ${linkedProject}.`, time: 'Just now' }]
    };
    workspace.slackChannels.unshift(ch);
    expandedIds.add(ch.id);
    addNotification('slack', `Channel ${name} created`, `Linked to ${linkedProject}`);
    document.getElementById('channel-form').reset();
    document.getElementById('channel-modal').hidden = true;
    saveWorkspace();
    renderAll();
  });

  document.getElementById('btn-sync-clickup').addEventListener('click', () => syncClickUp(true));

  function renderProfileSettings(displayName) {
    const initial = (displayName || 'U').trim().charAt(0).toUpperCase() || 'U';
    ['sidebar-avatar', 'profile-avatar-preview'].forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      el.replaceChildren();
      if (workspace.profileAvatar) {
        const img = document.createElement('img');
        img.src = workspace.profileAvatar;
        img.alt = displayName;
        el.append(img);
      } else {
        el.textContent = initial;
      }
    });
    document.getElementById('btn-remove-avatar').hidden = !workspace.profileAvatar;

    const prefs = workspace.notificationPrefs || {};
    ['linkedin', 'clickup', 'slack', 'gmail', 'desktop'].forEach(key => {
      const box = document.getElementById(`notif-pref-${key}`);
      if (box) box.checked = prefs[key] !== false;
    });
  }

  ['linkedin', 'clickup', 'slack', 'gmail', 'desktop'].forEach(key => {
    const box = document.getElementById(`notif-pref-${key}`);
    if (!box) return;
    box.addEventListener('change', () => {
      workspace.notificationPrefs = workspace.notificationPrefs || {};
      workspace.notificationPrefs[key] = box.checked;
      if (key === 'desktop' && box.checked && typeof Notification !== 'undefined' && Notification.permission === 'default') {
        Notification.requestPermission().catch(() => {});
      }
      saveWorkspace();
    });
  });

  document.getElementById('btn-upload-avatar').addEventListener('click', () => {
    document.getElementById('profile-avatar-input').click();
  });

  document.getElementById('profile-avatar-input').addEventListener('change', e => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const size = 256;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        const minSide = Math.min(img.width, img.height);
        const sx = (img.width - minSide) / 2;
        const sy = (img.height - minSide) / 2;
        ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
        workspace.profileAvatar = canvas.toDataURL('image/jpeg', 0.85);
        saveWorkspace();
        renderProfileSettings(document.getElementById('profile-display-name').textContent);
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  });

  document.getElementById('btn-remove-avatar').addEventListener('click', () => {
    workspace.profileAvatar = '';
    saveWorkspace();
    renderProfileSettings(document.getElementById('profile-display-name').textContent);
  });

  const nameDisplay = document.getElementById('profile-full-name');
  const nameInput = document.getElementById('profile-name-input');
  const editNameBtn = document.getElementById('btn-edit-profile-name');
  const commitNameEdit = () => {
    const next = nameInput.value.trim();
    if (next) {
      workspace.profileName = next;
      document.getElementById('profile-display-name').textContent = next;
      nameDisplay.textContent = next;
      saveWorkspace();
      renderProfileSettings(next);
    }
    nameInput.hidden = true;
    nameDisplay.hidden = false;
    editNameBtn.textContent = 'Edit';
  };
  editNameBtn.addEventListener('click', () => {
    if (nameInput.hidden) {
      nameInput.value = nameDisplay.textContent;
      nameDisplay.hidden = true;
      nameInput.hidden = false;
      editNameBtn.textContent = 'Save';
      nameInput.focus();
    } else {
      commitNameEdit();
    }
  });
  nameInput.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); commitNameEdit(); }
    if (e.key === 'Escape') {
      nameInput.hidden = true;
      nameDisplay.hidden = false;
      editNameBtn.textContent = 'Edit';
    }
  });

  document.getElementById('btn-open-password-modal').addEventListener('click', () => {
    document.getElementById('sec-pass-feedback').textContent = '';
    document.getElementById('password-form').reset();
    document.getElementById('password-modal').hidden = false;
    document.getElementById('sec-current-pass').focus();
  });

  document.getElementById('password-form').addEventListener('submit', async e => {
    e.preventDefault();
    const currentPassword = document.getElementById('sec-current-pass').value;
    const newPassword = document.getElementById('sec-new-pass').value;
    const msg = document.getElementById('sec-pass-feedback');
    try {
      await ipcRenderer.invoke('change-password', { currentPassword, newPassword });
      msg.classList.remove('error');
      msg.textContent = 'Password updated successfully.';
      setTimeout(() => { document.getElementById('password-modal').hidden = true; }, 900);
    } catch (error) {
      msg.classList.add('error');
      msg.textContent = readableError(error);
    }
  });

  document.getElementById('btn-logout').addEventListener('click', () => {
    ipcRenderer.invoke('logout-user');
  });

  // --- Audit Log & Team RBAC ---
  async function loadAuditAndTeam() {
    try {
      const logs = await ipcRenderer.invoke('get-activity-logs');
      const logsList = document.getElementById('audit-logs-list');
      logsList.replaceChildren();
      document.getElementById('audit-count-meta').textContent = `${logs.length} events`;
      if (!logs.length) {
        logsList.append(createEmptyNotice('No SQL Server activity logs recorded yet.'));
      } else {
        logs.forEach(item => {
          const row = document.createElement('div');
          row.className = 'sub-row';
          const info = document.createElement('div');
          info.className = 'sub-row-info';
          const title = document.createElement('strong');
          title.textContent = `${item.ActionTitle} · ${item.Username || 'system'}`;
          const sub = document.createElement('small');
          const when = item.CreatedAt ? new Date(item.CreatedAt).toLocaleString() : '';
          sub.textContent = `${item.Details || item.Category} · ${when}`;
          info.append(title, sub);
          row.append(info, makePill(item.Category.toUpperCase(), 'pill-live'));
          logsList.append(row);
        });
      }

      const users = await ipcRenderer.invoke('get-team-users');
      const teamList = document.getElementById('team-users-list');
      teamList.replaceChildren();
      const visibleUsers = currentRole === 'Admin'
        ? users
        : users.filter(u => u.Username === document.getElementById('profile-username').textContent);
      if (!visibleUsers.length) {
        teamList.append(createEmptyNotice('No team users found in SQL Server.'));
      } else {
        visibleUsers.forEach(u => {
          const row = document.createElement('div');
          row.className = 'sub-row';
          const info = document.createElement('div');
          info.className = 'sub-row-info';
          const name = document.createElement('strong');
          name.textContent = u.Username;
          const sub = document.createElement('small');
          sub.textContent = `Joined ${u.CreatedAt ? new Date(u.CreatedAt).toLocaleDateString() : 'Workspace'}`;
          info.append(name, sub);
          row.append(info, makePill(u.Role || 'Employee', u.Role === 'Admin' ? 'pill-hired' : 'pill-linkedin'));
          teamList.append(row);
        });
      }
    } catch {}
  }

  document.getElementById('btn-refresh-audit').addEventListener('click', loadAuditAndTeam);

  // --- Command Palette (Ctrl+K) ---
  const cmdModal = document.getElementById('command-palette-modal');
  const cmdInput = document.getElementById('command-palette-input');
  const cmdList = document.getElementById('command-palette-list');
  const commands = [
    { label: 'Go to Home Dashboard', hint: 'Tab', run: () => switchTab('home') },
    { label: 'Go to LinkedIn Hiring & Messages', hint: 'Tab', run: () => switchTab('linkedin') },
    { label: 'Go to ClickUp Projects & Sprints', hint: 'Tab', run: () => switchTab('clickup') },
    { label: 'Go to Slack Workspaces', hint: 'Tab', run: () => switchTab('slack') },
    { label: 'Go to Gmail Inbox', hint: 'Tab', run: () => switchTab('gmail') },
    { label: 'Go to Audit Log & Team Roles', hint: 'Tab', run: () => { switchTab('audit'); loadAuditAndTeam(); } },
    { label: 'Go to Profile & Settings', hint: 'Tab', run: () => switchTab('profile') },
    { label: 'Launch Hiring Pipeline (Quick Onboard)', hint: 'Action', adminOnly: true, run: () => openPipelineModal() },
    { label: 'Sync All Connected Accounts', hint: 'Action', run: () => document.getElementById('btn-sync-all').click() },
    { label: 'Toggle Light / Dark Mode', hint: 'Theme', run: () => document.getElementById('btn-theme-toggle').click() },
    { label: 'Sign Out', hint: 'Auth', run: () => ipcRenderer.invoke('logout-user') }
  ];

  function renderCommands(filter = '') {
    cmdList.replaceChildren();
    const q = filter.trim().toLowerCase();
    const available = commands.filter(c => (!c.adminOnly || currentRole === 'Admin') && c.label.toLowerCase().includes(q));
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

  // --- Connected Accounts & Gmail Sync ---
  function renderAccounts(result) {
    connectedAccounts = result.accounts || {};
    currentRole = result.role || 'Employee';
    const isAdmin = currentRole === 'Admin';
    document.getElementById('home-role-pill').textContent = `Role: ${currentRole}`;
    document.getElementById('rbac-access-pill').textContent = isAdmin ? 'Admin View' : 'Employee View';
    ['btn-quick-onboard', 'btn-home-run-pipeline', 'btn-linkedin-quick-hire'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.hidden = !isAdmin;
    });

    const preferredAccount = connectedAccounts.gmail?.account || connectedAccounts.slack?.account || connectedAccounts.linkedin?.account || connectedAccounts.clickup?.account;
    const displayName = workspace.profileName || preferredAccount?.name || result.username || 'OmniDesk User';
    document.getElementById('profile-display-name').textContent = displayName;
    document.getElementById('profile-full-name').textContent = displayName;
    document.getElementById('profile-username').textContent = result.username || 'Signed in';
    document.getElementById('profile-email').textContent = preferredAccount?.email || 'Connect an account to display your email';
    renderProfileSettings(displayName);

    document.querySelectorAll('.account-row').forEach(row => {
      const provider = row.dataset.provider;
      const saved = connectedAccounts[provider];
      const homeState = document.getElementById(`home-${provider}-state`);
      const identity = row.querySelector('.account-email');
      const button = row.querySelector('.account-connect');
      if (saved?.connected) {
        identity.textContent = saved.account?.email || saved.account?.name || 'Connected';
        button.textContent = 'Remove';
        button.classList.add('account-disconnect');
        if (homeState) homeState.textContent = saved.account?.email || saved.account?.name || 'Connected';
      } else {
        identity.textContent = 'Not connected';
        button.textContent = 'Connect';
        button.classList.remove('account-disconnect');
        if (homeState) homeState.textContent = 'Not connected';
      }
    });
    inbox.hidden = !connectedAccounts.gmail?.connected;
    renderAll();
  }

  async function syncConnectedProvidersOnLoad() {
    const tasks = [];
    if (connectedAccounts.gmail?.connected) tasks.push(syncGmail(false));
    if (connectedAccounts.clickup?.connected) tasks.push(syncClickUp(false));
    if (connectedAccounts.slack?.connected) tasks.push(syncSlack(false));
    await Promise.allSettled(tasks);
  }

  async function loadAccounts() {
    try { renderAccounts(await ipcRenderer.invoke('get-connected-accounts')); }
    catch (error) { setFeedback(readableError(error) || 'Could not load connected accounts.', true); }
  }

  async function syncGmail(showFeedback = true) {
    if (isSyncingGmail) return;
    isSyncingGmail = true;
    const syncButton = document.getElementById('btn-sync-gmail');
    syncButton.disabled = true;
    syncButton.textContent = 'Syncing…';
    try {
      const result = await ipcRenderer.invoke('sync-gmail');
      const list = document.getElementById('gmail-message-list');
      list.replaceChildren();
      if (!result.emails.length) {
        list.append(createEmptyNotice('No inbox messages were returned.'));
      }
      result.emails.forEach(email => {
        const item = document.createElement('article');
        item.className = `gmail-message${email.unread ? ' unread' : ''}`;
        const copy = document.createElement('div');
        copy.className = 'gmail-message-copy';
        const subject = document.createElement('strong');
        subject.textContent = email.subject;
        const sender = document.createElement('span');
        sender.textContent = email.from;
        const snippet = document.createElement('p');
        snippet.textContent = email.snippet;
        copy.append(subject, sender, snippet);
        const date = document.createElement('time');
        date.textContent = email.date ? new Date(email.date).toLocaleDateString() : '';
        item.append(copy, date);
        list.append(item);
      });
      workspace.detectedCandidates = result.detectedCandidates || [];
      saveWorkspace();
      document.getElementById('gmail-sync-time').textContent = `Synced ${new Date(result.syncedAt).toLocaleTimeString()} · ${result.unreadCount} unread in this view`;
      document.getElementById('home-gmail-state').textContent = `${result.unreadCount} unread in latest ${result.emails.length}`;
      document.getElementById('home-gmail-count').textContent = `${result.unreadCount} unread`;
      renderAll();
      if (showFeedback) setFeedback('Gmail inbox updated.');
    } catch (error) {
      if (showFeedback) setFeedback(readableError(error) || 'Gmail sync failed.', true);
    } finally {
      isSyncingGmail = false;
      syncButton.disabled = false;
      syncButton.textContent = 'Sync now';
    }
  }

  document.querySelectorAll('.account-connect').forEach(button => {
    button.addEventListener('click', async () => {
      const provider = button.dataset.provider;
      const shouldDisconnect = button.classList.contains('account-disconnect');
      button.disabled = true;
      button.textContent = shouldDisconnect ? 'Disconnecting…' : 'Opening sign-in…';
      setFeedback('');
      try {
        if (shouldDisconnect) {
          await ipcRenderer.invoke('disconnect-account', provider);
          if (provider === 'clickup') workspace.clickupTasks = workspace.clickupTasks.filter(t => t.source !== 'clickup-live');
          if (provider === 'slack') {
            workspace.slackWorkspace = null;
            workspace.slackMembers = [];
            workspace.slackChannels = workspace.slackChannels.filter(c => c.source !== 'slack-live');
          }
          saveWorkspace();
          await loadAccounts();
          setFeedback(`${provider[0].toUpperCase()}${provider.slice(1)} removed from this device. You can revoke OmniDesk access in that provider's security settings.`);
        } else {
          await ipcRenderer.invoke('connect-account', provider);
          await loadAccounts();
          setFeedback('Account connected successfully.');
          addNotification(provider, `${provider[0].toUpperCase()}${provider.slice(1)} connected`, 'Live account linked to OmniDesk');
          saveWorkspace();
          renderNotifications();
          if (provider === 'gmail') await syncGmail(false);
          if (provider === 'clickup') await syncClickUp(true);
          if (provider === 'slack') await syncSlack(true);
        }
      } catch (error) {
        setFeedback(readableError(error) || 'Account connection failed.', true);
        await loadAccounts();
      } finally {
        button.disabled = false;
      }
    });
  });

  document.getElementById('btn-sync-gmail').addEventListener('click', () => syncGmail());

  // Bridge for the workspace views in views/*.js (they render extra sections from the same state).
  window.omni = {
    get workspace() { return workspace; },
    get accounts() { return connectedAccounts; },
    get role() { return currentRole; },
    saveWorkspace,
    renderAll,
    switchTab,
    addNotification,
    openPipelineModal,
    makePill,
    createEmptyNotice,
    readableError,
    invoke: (channel, payload) => ipcRenderer.invoke(channel, payload),
    lucide
  };

  await loadWorkspace();
  await loadAccounts();
  await loadAuditAndTeam();
  await syncConnectedProvidersOnLoad();
  document.dispatchEvent(new CustomEvent('omni:ready'));
  window.setInterval(() => {
    if (!inbox.hidden) syncGmail(false);
  }, 60000);
});
