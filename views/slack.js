omniDefine('slack', function (module, require) {
// Slack page additions: channel chat (read + post), members directory, onboarding tracker.
const { h, icon, avatar, toast, openExternal, empty, skeleton, timeAgo } = require('./shared');

let selectedId = null;
const history = new Map(); // channelId -> { messages, missingScope, loading, error, loadedAt }

const omni = () => window.omni;
const ws = () => window.omni.workspace;
const isLive = ch => String(ch?.id || '').startsWith('sl-');
const channels = () => ws().slackChannels || [];
const selected = () => channels().find(c => c.id === selectedId);

async function loadHistory(channel, force = false) {
  if (!isLive(channel)) return;
  const cached = history.get(channel.id);
  if (cached?.loading || (!force && cached && Date.now() - cached.loadedAt < 30000)) return;
  history.set(channel.id, { ...(cached || {}), loading: true });
  renderChat();
  try {
    const res = await omni().invoke('slack-channel-history', { channelId: channel.id, limit: 30 });
    history.set(channel.id, { messages: res.messages || [], missingScope: res.missingScope || null, loadedAt: Date.now() });
  } catch (error) {
    history.set(channel.id, { messages: [], error: omni().readableError(error), loadedAt: Date.now() });
  }
  if (selectedId === channel.id) renderChat();
}

function renderChannels() {
  const box = document.getElementById('sl-chat-channels');
  if (!box) return;
  const list = channels();
  if (!list.length) {
    box.replaceChildren(h('p', { class: 'chat-channels-empty', text: omni().accounts.slack?.connected ? 'No channels yet' : 'Connect Slack first' }));
    return;
  }
  if (!list.some(c => c.id === selectedId)) selectedId = list[0].id;
  box.replaceChildren(...list.map(ch => h('button', {
    type: 'button', class: `chat-channel${ch.id === selectedId ? ' active' : ''}`, title: ch.linkedProject || '',
    on: { click: () => { selectedId = ch.id; renderChannels(); renderChat(); loadHistory(ch); } }
  },
  icon(isLive(ch) ? 'hash' : 'hard-drive', 'mini-icon'),
  h('span', { text: ch.name.replace(/^#/, '') }),
  isLive(ch) ? h('i', { class: 'live-dot', title: 'Live Slack channel' }) : null)));
}

function messageRow(m) {
  const when = m.time && !Number.isNaN(new Date(m.time).getTime()) ? new Date(m.time) : null;
  return h('div', { class: 'chat-msg' },
    avatar(m.author, 'sm'),
    h('div', { class: 'chat-msg-body' },
      h('div', { class: 'chat-msg-head' }, h('strong', { text: m.author }), h('small', { text: when ? timeAgo(when) : (m.time || '') })),
      h('p', { text: m.text })
    ));
}

function renderChat() {
  const head = document.getElementById('sl-chat-head');
  const box = document.getElementById('sl-chat-messages');
  const input = document.getElementById('sl-chat-input');
  const send = document.getElementById('sl-chat-send');
  if (!head || !box) return;
  const ch = selected();
  input.disabled = send.disabled = !ch;
  if (!ch) {
    head.replaceChildren();
    box.replaceChildren(empty('Pick a channel on the left.'));
    input.placeholder = 'Select a channel to start chatting';
    return;
  }
  input.placeholder = `Message ${ch.name}`;
  const teamId = ws().slackWorkspace?.id;
  head.replaceChildren(
    h('div', { class: 'chat-head-title' }, h('strong', { text: ch.name }), h('small', { text: `${ch.linkedProject || 'Slack channel'} · ${memberText(ch)}` })),
    h('div', { class: 'sub-row-actions' },
      omni().makePill(isLive(ch) ? 'Live' : 'Local only', isLive(ch) ? 'pill-live' : ''),
      isLive(ch) && teamId ? h('button', { class: 'btn-text btn-sm', text: 'Open in Slack', on: { click: () => openExternal(`https://app.slack.com/client/${encodeURIComponent(teamId)}/${encodeURIComponent(ch.id.slice(3))}`) } }) : null)
  );

  if (!isLive(ch)) {
    const msgs = ch.messages || [];
    box.replaceChildren(...(msgs.length ? msgs.slice(-30).map(messageRow) : [empty('No messages yet. This channel only exists inside OmniDesk.')]));
  } else {
    const state = history.get(ch.id);
    if (!state || (state.loading && !state.messages)) box.replaceChildren(skeleton(4, 'Loading messages…'));
    else if (state.missingScope) box.replaceChildren(h('div', { class: 'scope-notice' }, icon('lock-keyhole'), h('div', {},
      h('strong', { text: 'Slack needs one more permission' }),
      h('small', { text: `Add "${state.missingScope}" (and "groups:history" for private channels) to your Slack app's User Token Scopes, add it to SLACK_EXTRA_USER_SCOPES in .env, then reconnect Slack.` }))));
    else if (state.error) box.replaceChildren(empty(`Could not load messages: ${state.error}`));
    else box.replaceChildren(...(state.messages.length ? state.messages.map(messageRow) : [empty('No messages in this channel yet.')]));
  }
  box.scrollTop = box.scrollHeight;
}

async function sendMessage(e) {
  e.preventDefault();
  const ch = selected();
  const input = document.getElementById('sl-chat-input');
  const text = input.value.trim();
  if (!ch || !text) return;
  input.value = '';
  const author = document.getElementById('profile-display-name')?.textContent || 'You';
  if (!isLive(ch)) {
    ch.messages = [...(ch.messages || []), { author, text, time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) }];
    omni().saveWorkspace();
    renderChat();
    return;
  }
  try {
    const res = await omni().invoke('slack-post-message', { channelId: ch.id, text });
    if (res.missingScope) {
      input.value = text;
      toast(`Slack needs the "${res.missingScope}" permission to post. Add it to your Slack app and SLACK_EXTRA_USER_SCOPES, then reconnect.`, 'error');
      return;
    }
    toast(`Sent to ${ch.name}`, 'success');
    await loadHistory(ch, true);
  } catch (error) {
    input.value = text;
    toast(`Slack: ${omni().readableError(error)}`, 'error');
  }
}

function renderMembers() {
  const box = document.getElementById('sl-members-list');
  if (!box) return;
  const members = ws().slackMembers || [];
  const hires = new Set((ws().hiredWorkers || []).map(w => w.name.toLowerCase()));
  const meta = document.getElementById('sl-members-meta');
  if (meta) meta.textContent = members.length ? `${members.length} people in ${ws().slackWorkspace?.name || 'your workspace'}` : 'People in your Slack workspace';
  if (!members.length) {
    box.replaceChildren(empty(omni().accounts.slack?.connected ? 'No members loaded yet — click Sync Slack.' : 'Connect Slack to see your team.'));
    return;
  }
  box.replaceChildren(...members.slice(0, 40).map(m => h('div', { class: 'member-card' },
    avatar(m.name, 'md'),
    h('div', { class: 'member-copy' }, h('strong', { text: m.name }), h('small', { text: m.email || 'No email shared' })),
    hires.has(String(m.name).toLowerCase()) ? h('span', { class: 'pill pill-hired', text: 'New hire' }) : null
  )));
}

function renderOnboarding() {
  const box = document.getElementById('sl-onboarding-list');
  if (!box) return;
  const hires = ws().hiredWorkers || [];
  if (!hires.length) {
    box.replaceChildren(empty('No hires yet. Use Hire someone to add the first one.'));
    return;
  }
  box.replaceChildren(...hires.slice(0, 10).map(w => {
    const done = (w.checklist || []).filter(s => s.done).length;
    const total = (w.checklist || []).length || 1;
    return h('div', { class: 'sub-row' },
      avatar(w.name, 'sm'),
      h('div', { class: 'sub-row-info grow' },
        h('strong', { text: `${w.name} · ${w.role}` }),
        h('small', { text: `${w.slackChannel ? `In ${w.slackChannel}` : 'Not in a Slack channel'} · ${done}/${total} checklist steps` })),
      omni().makePill(w.slackChannel ? 'In Slack' : 'Pending', w.slackChannel ? 'pill-live' : 'pill-pending'));
  }));
}

function bind() {
  document.getElementById('sl-chat-form')?.addEventListener('submit', sendMessage);
  document.getElementById('btn-sl-chat-refresh')?.addEventListener('click', () => {
    const ch = selected();
    if (ch) loadHistory(ch, true);
  });
  // Every way to this page (sidebar, Ctrl+K, links on other pages) goes through switchTab.
  document.addEventListener('omni:tab', event => {
    const ch = event.detail === 'slack' && selected();
    if (ch) loadHistory(ch);
  });
}

function render() {
  if (!window.omni) return;
  renderChannels();
  renderChat();
  const ch = selected();
  // Channels that arrive while the page is already open still need their first load.
  if (ch && !history.has(ch.id) && document.getElementById('tab-slack').classList.contains('active')) loadHistory(ch);
  renderMembers();
  renderOnboarding();
}

const memberText = ch => {
  const count = ch.memberCount ?? (ch.members || []).length;
  return `${count} member${count === 1 ? '' : 's'}`;
};

function openChannel(id) {
  selectedId = id;
  render();
  const channel = selected();
  if (channel) loadHistory(channel);
  document.getElementById('sl-chat-form').scrollIntoView({ behavior: 'smooth', block: 'center' });
}

module.exports = { bind, render, openChannel };
});
