omniDefine('linkedin-page', function (module, require) {
// LinkedIn page: message inbox and other hiring emails.
const app = require('./app');
const { icon, empty, openExternal, setActivePill, timeAgo } = require('./shared');

let activeLinkedinMsgFilter = 'all';

function renderLinkedIn() {
  const pendingMsgs = app.workspace.linkedinMessages.filter(m => m.status === 'pending').length;
  const inPipeline = app.workspace.candidates.filter(c => !['hired', 'rejected'].includes(c.stage)).length;

  document.getElementById('li-stat-pending').textContent = String(pendingMsgs);
  document.getElementById('li-stat-jobs').textContent = String(app.workspace.linkedinJobs.length);
  document.getElementById('li-stat-hired').textContent = String(app.workspace.hiredWorkers.length);
  document.getElementById('li-stat-workers').textContent = String(inPipeline);
  const hiring = app.can('candidates.manage');
  document.getElementById('li-stat-invites').textContent = String((app.workspace.linkedinAlerts || []).filter(a => a.kind === 'invitation').length);
  document.getElementById('li-stat-mails').textContent = String((app.workspace.linkedinMails || []).filter(m => m.unread).length);
  document.getElementById('li-stat-jobs-sub').textContent = hiring ? 'Taking applicants now' : 'At your company, to share';
  document.getElementById('li-jobs-sub').textContent = hiring ? 'With their candidates and ClickUp project' : 'Know someone? Copy a job and send it to them';
  document.getElementById('li-subtitle').textContent = hiring
    ? 'Applicants, chats, notifications and mails from your LinkedIn emails'
    : 'Your LinkedIn chats, notifications and mails, and the jobs open at your company';

  const connPill = document.getElementById('linkedin-conn-pill');
  const liConnected = app.accounts.linkedin?.connected;
  connPill.textContent = liConnected
    ? `Connected: ${app.accounts.linkedin.account?.name || app.accounts.linkedin.account?.email || 'LinkedIn'}`
    : 'Not connected — connect in Settings';
  connPill.className = `pill ${liConnected ? 'pill-live' : 'pill-pending'}`;

  const msgList = document.getElementById('linkedin-messages-list');
  msgList.replaceChildren();
  const filteredMsgs = app.workspace.linkedinMessages.filter(m => activeLinkedinMsgFilter === 'all' || m.status === activeLinkedinMsgFilter);
  if (!filteredMsgs.length) {
    msgList.append(empty(app.accounts.gmail?.connected
      ? 'No LinkedIn message emails found yet. Click "Sync LinkedIn emails" above.'
      : 'Connect Gmail in Settings → Connected Accounts — LinkedIn messages are read from LinkedIn notification emails.'));
  } else {
    filteredMsgs.forEach(msg => {
      const card = document.createElement('div');
      const isOpen = app.expandedIds.has(msg.id);
      card.className = `expand-card${isOpen ? ' open' : ''}`;

      const summary = document.createElement('button');
      summary.type = 'button';
      summary.className = 'expand-summary';
      const titleWrap = document.createElement('div');
      titleWrap.className = 'expand-title-wrap';
      const title = document.createElement('strong');
      title.textContent = msg.role && msg.role !== 'LinkedIn message' ? `${msg.sender} · ${msg.role}` : msg.sender;
      const sub = document.createElement('small');
      const when = (msg.receivedAt && timeAgo(msg.receivedAt)) || msg.time;
      sub.textContent = when ? `${msg.preview} · ${when}` : msg.preview;
      titleWrap.append(title, sub);

      const right = document.createElement('div');
      right.className = 'expand-right';
      right.append(app.makePill(msg.status, `pill-${msg.status}`));
      const chev = document.createElement('span');
      chev.className = 'chevron';
      chev.append(icon('chevron-down'));
      right.append(chev);
      summary.append(titleWrap, right);
      summary.addEventListener('click', () => {
        if (app.expandedIds.has(msg.id)) app.expandedIds.delete(msg.id);
        else app.expandedIds.add(msg.id);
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
        openExternal('https://www.linkedin.com/messaging/');
      });
      const hireBtn = document.createElement('button');
      hireBtn.type = 'button';
      hireBtn.className = 'btn-primary btn-sm';
      hireBtn.textContent = 'Hire';
      hireBtn.hidden = !app.can('hiring.run');
      hireBtn.addEventListener('click', () => {
        app.openPipelineModal({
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
        app.addNotification('linkedin', `Replied to ${msg.sender}`, val);
        app.saveWorkspace();
        app.renderAll();
      });

      body.append(replyForm);
      card.append(summary, body);
      msgList.append(card);
    });
  }

  const detectedList = document.getElementById('gmail-detected-candidates-list');
  detectedList.replaceChildren();
  const detected = app.workspace.detectedCandidates || [];
  if (!detected.length) {
    const msg = app.accounts.gmail?.connected
      ? 'No applications from outside LinkedIn in your latest emails.'
      : 'Connect Gmail in Settings → Connected Accounts to find applications sent by email.';
    detectedList.append(empty(msg));
  } else {
    detected.forEach(cand => {
      const row = document.createElement('div');
      row.className = 'sub-row';
      const info = document.createElement('div');
      info.className = 'sub-row-info';
      const title = document.createElement('strong');
      title.textContent = cand.name;
      if (cand.email) {
        const mail = document.createElement('span');
        mail.className = 'row-meta';
        mail.textContent = cand.email;
        title.append(' ', mail);
      }
      const sub = document.createElement('small');
      sub.textContent = [cand.role, cand.snippet].filter(Boolean).join(' · ');
      info.append(title, sub);
      const actions = document.createElement('div');
      actions.className = 'sub-row-actions';
      if (app.can('hiring.run')) {
        const btn = document.createElement('button');
        btn.className = 'btn-primary btn-sm';
        btn.textContent = 'Hire';
        btn.addEventListener('click', () => {
          app.openPipelineModal({ name: cand.name, email: cand.email, role: cand.role });
        });
        actions.append(btn);
      }
      row.append(info, actions);
      detectedList.append(row);
    });
  }
}

document.getElementById('linkedin-msg-filters').addEventListener('click', event => {
  const button = event.target.closest('.filter-pill');
  if (!button) return;
  setActivePill(event.currentTarget, button);
  activeLinkedinMsgFilter = button.dataset.filter;
  renderLinkedIn();
});

module.exports = { render: renderLinkedIn };
});
