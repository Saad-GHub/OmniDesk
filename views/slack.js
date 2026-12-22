omniDefine('slack', function (module, require) {
// Slack page additions: channel chat (read + post), members directory, onboarding tracker.
const { h, icon, avatar, toast, openExternal, empty, skeleton, timeAgo, openDialog, confirmDialog } = require('./shared');

let selectedId = null;
const history = new Map(); // channelId -> { messages, missingScope, loading, error, loadedAt }

const omni = () => window.omni;
const ws = () => window.omni.workspace;
const isLive = ch => String(ch?.id || '').startsWith('sl-');
const channels = () => ws().slackChannels || [];
const selected = () => channels().find(c => c.id === selectedId);

async function loadHistory(channel, force = false) {
  if (!isLive(channel) || channel.isMember === false) return;
  const cached = history.get(channel.id);
  if (cached?.loading || (!force && cached && Date.now() - cached.loadedAt < 30000)) return;
  history.set(channel.id, { ...(cached || {}), loading: true });
  renderChat();
  try {
    const res = await omni().invoke('slack-channel-history', { channelId: channel.id, limit: 30 });
    if (res.notMember) channel.isMember = false;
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
  ch.isMember === false ? h('small', { class: 'chat-channel-join', text: 'Join' })
    : isLive(ch) ? h('i', { class: 'live-dot', title: 'Live Slack channel' }) : null)));
}

const EMOJI = { '+1': '👍', white_check_mark: '✅', eyes: '👀', tada: '🎉', heart: '❤️', raised_hands: '🙌', joy: '😂', pray: '🙏', fire: '🔥', thumbsup: '👍', smile: '😄', rocket: '🚀' };
const QUICK = ['+1', 'white_check_mark', 'eyes', 'tada'];
const emoji = name => EMOJI[name] || `:${name}:`;
const scopeToast = (what, scope) => toast(`Slack needs the "${scope}" permission to ${what}. Add it to your Slack app and to SLACK_EXTRA_USER_SCOPES in .env, then reconnect Slack.`, 'error');

async function react(ch, m, name, after) {
  const mine = (m.reactions || []).find(r => r.name === name)?.mine;
  try {
    const res = await omni().invoke('slack-react', { channelId: ch.id, ts: m.ts, name, remove: Boolean(mine) });
    if (res.missingScope) { scopeToast('add reactions', res.missingScope); return; }
    const list = m.reactions = m.reactions || [];
    const found = list.find(r => r.name === name);
    if (mine) { found.count -= 1; found.mine = false; if (found.count <= 0) list.splice(list.indexOf(found), 1); }
    else if (found) { found.count += 1; found.mine = true; } else list.push({ name, count: 1, mine: true });
    after();
  } catch (error) { toast(`Slack: ${omni().readableError(error)}`, 'error'); }
}

function messageRow(m, ch = null, { inThread = false, after = () => renderChat() } = {}) {
  const when = m.time && !Number.isNaN(new Date(m.time).getTime()) ? new Date(m.time) : null;
  const live = ch && isLive(ch) && m.ts;
  const reactions = live && (m.reactions || []).length ? h('div', { class: 'chat-reactions' }, ...m.reactions.map(r =>
    h('button', { type: 'button', class: `chat-reaction${r.mine ? ' mine' : ''}`, title: `:${r.name}:`, on: { click: () => react(ch, m, r.name, after) } }, `${emoji(r.name)} ${r.count}`))) : null;
  const files = (m.files || []).length ? h('div', { class: 'chat-files' }, ...m.files.map(f =>
    h('button', { type: 'button', class: 'chat-file', title: 'Open in Slack', on: { click: () => openExternal(f.url) } }, icon('paperclip', 'mini-icon'), h('span', { text: f.name }), f.type ? h('small', { text: f.type }) : null))) : null;
  const tools = live ? h('div', { class: 'chat-msg-tools' },
    ...QUICK.map(name => h('button', { type: 'button', class: 'chat-tool', title: `React :${name}:`, 'aria-label': `React ${name}`, on: { click: () => react(ch, m, name, after) } }, emoji(name))),
    inThread ? null : h('button', { type: 'button', class: 'chat-tool chat-tool-text', text: 'Reply', on: { click: () => openThread(ch, m) } })) : null;
  const replies = live && !inThread && m.replyCount ? h('button', { type: 'button', class: 'btn-text btn-sm chat-replies', text: `${m.replyCount} ${m.replyCount === 1 ? 'reply' : 'replies'}`, on: { click: () => openThread(ch, m) } }) : null;
  return h('div', { class: 'chat-msg' },
    avatar(m.author, 'sm'),
    h('div', { class: 'chat-msg-body' },
      h('div', { class: 'chat-msg-head' }, h('strong', { text: m.author }), h('small', { text: when ? timeAgo(when) : (m.time || '') }), tools),
      m.text ? h('p', { text: m.text }) : null,
      files, reactions, replies
    ));
}

/** A message's thread: replies and a box to answer in the thread. */
function openThread(ch, parent) {
  const list = h('div', { class: 'chat-messages thread-messages' }, skeleton(3, 'Loading replies…'));
  const input = h('input', { type: 'text', maxlength: '3000', placeholder: 'Reply in thread…', 'aria-label': 'Reply' });
  let messages = [];
  const draw = () => {
    list.replaceChildren(...messages.map(m => messageRow(m, ch, { inThread: true, after: draw })));
    list.scrollTop = list.scrollHeight;
  };
  const load = async () => {
    try {
      const res = await omni().invoke('slack-thread', { channelId: ch.id, ts: parent.threadTs || parent.ts });
      if (res.missingScope) { list.replaceChildren(empty(`Slack needs the "${res.missingScope}" permission to show replies.`)); return; }
      messages = res.messages;
      draw();
    } catch (error) { list.replaceChildren(empty(`Could not load the thread: ${omni().readableError(error)}`)); }
  };
  const dialog = openDialog(`Thread in ${ch.name}`, [list, input], [{
    label: 'Reply', primary: true, run: async () => {
      const text = input.value.trim();
      if (!text) return;
      try {
        const res = await omni().invoke('slack-post-message', { channelId: ch.id, text, threadTs: parent.threadTs || parent.ts });
        if (res.missingScope) { scopeToast('post', res.missingScope); return; }
        input.value = '';
        parent.replyCount = (parent.replyCount || 0) + 1;
        await load();
        renderChat();
      } catch (error) { toast(`Slack: ${omni().readableError(error)}`, 'error'); }
    }
  }], { wide: true });
  load();
  input.focus();
  return dialog;
}

async function leaveChannel(ch) {
  const ok = await confirmDialog({ title: `Leave ${ch.name}?`, message: 'You stop getting its messages in Slack and OmniDesk. You can join a public channel again later.', confirmText: 'Leave channel' });
  if (!ok) return;
  try {
    const res = await omni().invoke('slack-leave-channel', { channelId: ch.id });
    if (res.missingScope) { scopeToast('leave channels', res.missingScope); return; }
    if (ch.isPrivate) ws().slackChannels = channels().filter(c => c.id !== ch.id);
    else ch.isMember = false;
    history.delete(ch.id);
    omni().saveWorkspace();
    omni().renderAll();
    toast(`You left ${ch.name}`, 'success');
  } catch (error) { toast(`Slack: ${omni().readableError(error)}`, 'error'); }
}

/** A direct message to one person, for example a welcome note to a new hire. */
function messagePerson(member) {
  const text = h('textarea', { rows: '4', maxlength: '3000', placeholder: `Write to ${member.name}…` });
  const dialog = openDialog(`Message ${member.name}`, [h('p', { class: 'modal-sub', text: 'Sent from your own Slack account as a direct message.' }), text], [{
    label: 'Send', primary: true, run: async () => {
      if (!text.value.trim()) return;
      try {
        const res = await omni().invoke('slack-direct-message', { userId: member.id, text: text.value });
        if (res.missingScope) { scopeToast('send direct messages', res.missingScope); return; }
        toast(`Sent to ${member.name}`, 'success');
        dialog.close();
      } catch (error) { toast(`Slack: ${omni().readableError(error)}`, 'error'); }
    }
  }]);
  text.focus();
}

function renderChat() {
  const head = document.getElementById('sl-chat-head');
  const box = document.getElementById('sl-chat-messages');
  const input = document.getElementById('sl-chat-input');
  const send = document.getElementById('sl-chat-send');
  if (!head || !box) return;
  const ch = selected();
  input.disabled = send.disabled = !ch || ch.isMember === false;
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
      isLive(ch) && ch.isMember !== false ? h('button', { class: 'btn-text btn-sm', text: 'Leave', on: { click: () => leaveChannel(ch) } }) : null,
      isLive(ch) && teamId ? h('button', { class: 'btn-text btn-sm', text: 'Open in Slack', on: { click: () => openExternal(`https://app.slack.com/client/${encodeURIComponent(teamId)}/${encodeURIComponent(ch.id.slice(3))}`) } }) : null)
  );

  if (ch.isMember === false) {
    const join = h('button', { type: 'button', class: 'btn-primary btn-sm', text: `Join ${ch.name}` });
    join.addEventListener('click', async () => {
      join.disabled = true;
      const done = await omni().joinSlackChannel?.({ channelId: ch.id });
      if (!done || done.canRequest) { join.disabled = false; return; }
      history.delete(ch.id);
      renderChannels();
      renderChat();
      loadHistory(ch, true);
    });
    const ask = h('button', { type: 'button', class: 'btn-primary btn-sm', text: 'Ask to join' });
    ask.addEventListener('click', async () => {
      ask.disabled = true;
      if (!(await omni().sendJoinRequest?.('slack', { channelId: ch.id }))) ask.disabled = false;
      else ask.textContent = 'Request sent';
    });
    input.placeholder = `Join ${ch.name} to post here`;
    box.replaceChildren(h('div', { class: 'join-notice' }, icon('hash'), h('div', {},
      h('strong', { text: `You are not in ${ch.name} yet` }),
      h('small', { text: ch.isPrivate ? 'It is a private channel. Ask to join, and one of its members can approve it in OmniDesk.' : 'It is a public channel in your workspace. Join it to read the messages and post here.' })), ch.isPrivate ? ask : join));
  } else if (!isLive(ch)) {
    const msgs = ch.messages || [];
    box.replaceChildren(...(msgs.length ? msgs.slice(-30).map(m => messageRow(m)) : [empty('No messages yet. This channel only exists inside OmniDesk.')]));
  } else {
    const state = history.get(ch.id);
    if (!state || (state.loading && !state.messages)) box.replaceChildren(skeleton(4, 'Loading messages…'));
    else if (state.missingScope) box.replaceChildren(h('div', { class: 'scope-notice' }, icon('lock-keyhole'), h('div', {},
      h('strong', { text: 'Slack needs one more permission' }),
      h('small', { text: `Add "${state.missingScope}" (and "groups:history" for private channels) to your Slack app's User Token Scopes, add it to SLACK_EXTRA_USER_SCOPES in .env, then reconnect Slack.` }))));
    else if (state.error) box.replaceChildren(empty(`Could not load messages: ${state.error}`));
    else box.replaceChildren(...(state.messages.length ? state.messages.map(m => messageRow(m, ch)) : [empty('No messages in this channel yet.')]));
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
    hires.has(String(m.name).toLowerCase()) ? h('span', { class: 'pill pill-hired', text: 'New hire' }) : null,
    /^[UW][A-Z0-9]{6,}$/.test(String(m.id || '')) ? h('button', { type: 'button', class: 'icon-btn icon-btn-sm', title: `Message ${m.name}`, 'aria-label': `Message ${m.name}`, on: { click: () => messagePerson(m) } }, icon('message-circle')) : null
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
