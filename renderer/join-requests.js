omniDefine('join-requests', function (module, require) {
// Join requests on the Slack and ClickUp pages: people asking to be added to a private channel or a
// task, and the requests you sent yourself. Saved in the company database (main/access-requests.js).
const app = require('./app');
const { h, icon, avatar, toast, empty, timeAgo, confirmDialog } = require('./shared');

const PAGES = {
  slack: { box: 'slack-requests', meta: 'slack-requests-meta', word: 'channel' },
  clickup: { box: 'clickup-requests', meta: 'clickup-requests-meta', word: 'task' }
};
const REFRESH_MS = 30000;
const BACKGROUND_MS = 2 * 60000; // checks for new requests and answers while OmniDesk is open
const state = { slack: null, clickup: null };
const loadedAt = { slack: 0, clickup: 0 };
const loading = new Set();

/** The channel or task this person has, so they are able to add someone to it. */
function targetFor(provider, request) {
  const w = app.workspace;
  if (provider === 'slack') {
    const channel = (w.slackChannels || []).find(c => c.id === `sl-${request.targetId}`);
    return channel && channel.isMember !== false ? { name: channel.name, isPrivate: channel.isPrivate } : null;
  }
  // OmniDesk loads at most 1,500 tasks, so a task may be missing here although this person can open it.
  // Approving checks access in ClickUp, so the request is shown either way.
  const task = (w.clickupTasks || []).find(t => t.rawId === request.targetId || (t.customId && t.customId === request.targetId));
  return task ? { name: `"${task.title}"`, project: task.project } : { name: `task ${request.targetId}` };
}

const STATUS = {
  pending: ['Waiting', 'pill-pending'],
  approved: ['Approved', 'pill-live'],
  declined: ['Declined', 'pill-failed'],
  cancelled: ['Cancelled', '']
};

function when(value) {
  const d = value ? new Date(value) : null;
  return d && !Number.isNaN(d.getTime()) ? timeAgo(d) : '';
}

async function decide(provider, request, approve, button) {
  button.disabled = true;
  try {
    if (approve) {
      let res = await app.invoke(`${provider}-approve-request`, { requestId: request.id });
      if (res.needsInvite) {
        const { email, workspace, who } = res.needsInvite;
        const ok = await confirmDialog({
          title: `Invite ${who} to ClickUp?`,
          message: `${who} is not in the "${workspace}" ClickUp Workspace yet. OmniDesk can invite ${email}: ClickUp emails them, and it may use a paid seat. Then they are added to the task.`,
          confirmText: 'Invite and add'
        });
        if (!ok) return;
        res = await app.invoke('clickup-approve-request', { requestId: request.id, invite: true });
      }
      if (res.missingScope) {
        toast(`${provider === 'slack' ? 'Slack' : 'ClickUp'} needs the "${res.missingScope}" permission to add people. Add it to your app and to the .env scopes, then reconnect.`, 'error');
        return;
      }
      toast(`${request.requesterLabel} was ${res.invited ? 'invited to the Workspace and ' : ''}added to ${res.channel || res.task}`, 'success');
      app.addNotification(provider, `Approved ${request.requester}`, `Added to ${res.channel || res.task}`);
    } else {
      await app.invoke('access-request-decline', { provider, requestId: request.id });
      toast(`Declined ${request.requester}'s request`, 'success');
    }
    await refresh(provider, true);
  } catch (error) {
    app.reportError(error, approve ? 'Could not approve the request' : 'Could not decline the request');
    refresh(provider, true);
  } finally {
    button.disabled = false;
  }
}

async function cancel(provider, request, button) {
  button.disabled = true;
  try {
    await app.invoke('access-request-cancel', { requestId: request.id });
    await refresh(provider, true);
  } catch (error) {
    app.reportError(error, 'Could not cancel the request');
    button.disabled = false;
  }
}

function incomingRow(provider, request, target) {
  const approve = h('button', { type: 'button', class: 'btn-primary btn-sm', text: 'Approve' });
  const decline = h('button', { type: 'button', class: 'btn-secondary btn-sm', text: 'Decline' });
  approve.addEventListener('click', () => decide(provider, request, true, approve));
  decline.addEventListener('click', () => decide(provider, request, false, decline));
  const label = request.requesterLabel !== request.requester ? `${request.requesterLabel} (${request.requester} in OmniDesk)` : request.requester;
  return h('div', { class: 'sub-row request-row' },
    avatar(request.requesterLabel, 'sm'),
    h('div', { class: 'sub-row-info' },
      h('strong', { text: `${label} wants to join ${target.name}` }),
      h('small', { text: [request.note ? `“${request.note}”` : '', when(request.createdAt)].filter(Boolean).join(' · ') })),
    h('div', { class: 'sub-row-actions' }, decline, approve));
}

function mineRow(provider, request) {
  const [text, cls] = STATUS[request.status] || [request.status, ''];
  const name = request.targetName || (provider === 'slack' ? `a private channel (${request.targetId})` : targetFor(provider, request).name);
  const detail = request.status === 'pending'
    ? `Sent ${when(request.createdAt)} · anyone with access can approve it`
    : `${text}${request.decidedBy ? ` by ${request.decidedBy}` : ''} ${when(request.decidedAt)}`;
  const actions = h('div', { class: 'sub-row-actions' }, app.makePill(text, cls));
  if (request.status === 'pending') {
    const button = h('button', { type: 'button', class: 'btn-text btn-sm', text: 'Cancel' });
    button.addEventListener('click', () => cancel(provider, request, button));
    actions.prepend(button);
  }
  return h('div', { class: 'sub-row request-row' },
    icon(provider === 'slack' ? 'lock-keyhole' : 'list-checks', 'mini-icon'),
    h('div', { class: 'sub-row-info' }, h('strong', { text: `You asked to join ${name}` }), h('small', { text: detail })),
    actions);
}

function render(provider) {
  const page = PAGES[provider];
  const box = document.getElementById(page.box);
  if (!box) return;
  const meta = document.getElementById(page.meta);
  if (!app.accounts[provider]?.connected) {
    box.replaceChildren(empty(`Connect ${provider === 'slack' ? 'Slack' : 'ClickUp'} to see join requests.`));
    if (meta) meta.textContent = '';
    return;
  }
  const data = state[provider];
  if (!data) { box.replaceChildren(empty('Loading requests…')); return; }
  const incoming = data.incoming.map(r => [r, targetFor(provider, r)]).filter(([, t]) => t);
  const mine = data.mine.filter(r => r.status === 'pending' || Date.now() - new Date(r.decidedAt || r.createdAt).getTime() < 7 * 864e5);
  if (meta) meta.textContent = incoming.length ? `${app.plural(incoming.length, 'request')} waiting for you` : `People who asked to join a ${page.word} you are in`;
  const rows = [
    ...incoming.map(([r, t]) => incomingRow(provider, r, t)),
    ...mine.map(r => mineRow(provider, r))
  ];
  box.replaceChildren(...(rows.length ? rows : [empty(`No join requests. When someone asks to join a ${page.word} you are in, it shows here.`)]));
}

async function refresh(provider, force = false) {
  if (!app.accounts[provider]?.connected || loading.has(provider)) return render(provider);
  if (!force && Date.now() - loadedAt[provider] < REFRESH_MS) return render(provider);
  loading.add(provider);
  try {
    state[provider] = await app.invoke(`${provider}-requests`);
    loadedAt[provider] = Date.now();
    announce(provider, state[provider]);
  } catch (error) {
    console.warn(`Join requests (${provider}):`, error);
    state[provider] = state[provider] || { mine: [], incoming: [] };
  } finally {
    loading.delete(provider);
  }
  render(provider);
}

/** Sends a join request; returns true when it was saved. */
async function send(provider, details) {
  try {
    const res = await app.invoke(`${provider}-request-join`, details);
    toast(res.existing ? 'You already asked for this. It is still waiting.' : 'Request sent. Anyone who has access can approve it in OmniDesk.', 'success');
    refresh(provider, true);
    return true;
  } catch (error) {
    app.reportError(error, 'Request was not sent');
    return false;
  }
}

// ---------------------------------------------------------------- alerts
// New requests for you, and answers to your own requests, become notifications (and so the sidebar
// badge and, when allowed, a desktop notification). What was announced is remembered per account.
const seenKey = provider => `omnidesk-requests-seen-${provider}-${document.getElementById('profile-display-name')?.textContent || 'me'}`;
function announce(provider, data) {
  let seen;
  try { seen = new Set(JSON.parse(localStorage.getItem(seenKey(provider)) || '[]')); } catch { seen = new Set(); }
  const first = !localStorage.getItem(seenKey(provider));
  let changed = false;
  for (const r of data.incoming) {
    const target = targetFor(provider, r);
    const key = `in-${r.id}`;
    if (!target || seen.has(key)) continue;
    seen.add(key);
    app.addNotification(provider, 'New join request', `${r.requesterLabel} wants to join ${target.name}`);
    changed = true;
  }
  for (const r of data.mine) {
    if (r.status === 'pending' || r.status === 'cancelled') continue;
    const key = `mine-${r.id}-${r.status}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (r.status === 'approved' && provider === 'slack') {
      const channel = (app.workspace.slackChannels || []).find(c => c.id === `sl-${r.targetId}`);
      if (channel) channel.isMember = true;
    }
    if (first) continue; // answers from before this computer started checking are not news
    const name = r.targetName || (provider === 'slack' ? 'the private channel' : targetFor(provider, r).name);
    app.addNotification(provider, r.status === 'approved' ? 'Join request approved' : 'Join request declined',
      `${r.decidedBy || 'Someone'} ${r.status} your request to join ${name}`);
    changed = true;
  }
  localStorage.setItem(seenKey(provider), JSON.stringify([...seen].slice(-300)));
  if (changed) {
    app.saveWorkspace();
    app.renderAll();
  }
}

setInterval(() => { for (const p of Object.keys(PAGES)) refresh(p, true); }, BACKGROUND_MS);
setTimeout(() => { for (const p of Object.keys(PAGES)) refresh(p, true); }, 8000);

document.addEventListener('omni:tab', e => { if (PAGES[e.detail]) refresh(e.detail); });
document.addEventListener('omni:render', () => { render('slack'); render('clickup'); });

app.sendJoinRequest = send;
module.exports = { refresh, render, send };
});
