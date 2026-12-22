omniDefine('shared', function (module, require) {
// Small DOM helpers shared by the workspace views.
const lucide = require('lucide');

function toPascal(name) {
  return String(name).replace(/(^|-)([a-z0-9])/g, (_m, _d, c) => c.toUpperCase());
}

/** Lucide icon as an <svg> element, e.g. icon('user-plus'). */
function icon(name, className = '') {
  const node = lucide.icons[toPascal(name)] || lucide.icons.Circle;
  const svg = lucide.createElement(node);
  svg.setAttribute('aria-hidden', 'true');
  if (className) svg.setAttribute('class', `${svg.getAttribute('class') || ''} ${className}`.trim());
  return svg;
}

/** Brand logo from the sprite in index.html, e.g. brand('linkedin'). */
function brand(name, className = 'brand-svg') {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', className);
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(NS, 'use');
  use.setAttribute('href', `#logo-${name}`);
  svg.append(use);
  return svg;
}

/**
 * Tiny element builder: h('button', { class: 'btn', text: 'Go', on: { click } }, child...)
 * Text is always set with textContent (never innerHTML) so email/Slack content can't inject markup.
 */
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key === 'text') el.textContent = value;
    else if (key === 'on') Object.entries(value).forEach(([evt, fn]) => el.addEventListener(evt, fn));
    else if (key === 'dataset') Object.assign(el.dataset, value);
    else if (key in el && typeof value !== 'string') el[key] = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

function initials(name) {
  const parts = String(name || '?').trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] || '?') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

const AVATAR_HUES = [200, 330, 160, 30, 265, 10, 120, 290];
function avatar(name, size = 'sm') {
  let hash = 0;
  for (const ch of String(name || '')) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  const hue = AVATAR_HUES[hash % AVATAR_HUES.length];
  return h('span', { class: `avatar-chip avatar-${size}`, style: `--hue:${hue}`, title: name || '', text: initials(name) });
}

function timeAgo(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const diff = (Date.now() - date.getTime()) / 1000;
  if (diff < 60) return 'just now';
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  if (diff < 86400 * 7) return `${Math.floor(diff / 86400)}d ago`;
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function toast(message, type = 'info') {
  window.omniToast?.(message, type);
}

function openExternal(url) {
  return window.omni.invoke('open-external', url)
    .then(result => { if (!result.opened) toast('This link cannot be opened from OmniDesk.', 'error'); })
    .catch(error => window.omni.reportError(error, 'Could not open the link'));
}

function gmailUrl(threadId) {
  return `https://mail.google.com/mail/u/0/#all/${encodeURIComponent(threadId)}`;
}

const GMAIL_SCOPE_HELP = 'Gmail read permission is missing. Go to Settings → Connected Accounts, disconnect Gmail, connect again and TICK the "Read your email" checkbox on the Google screen.';
/** Turn provider errors into something the user can act on. */
function friendlyError(error) {
  const text = window.omni?.readableError(error) || String(error?.message || error || '');
  if (/insufficient authentication scopes|insufficientPermissions|ACCESS_TOKEN_SCOPE_INSUFFICIENT/i.test(text)) return GMAIL_SCOPE_HELP;
  return text;
}

function empty(text) {
  return h('p', { class: 'inbox-empty', text });
}

/** Shimmering placeholder rows shown while a list loads (motion.js reveals the real rows). */
function skeleton(rows = 4, label = 'Loading…') {
  const list = h('div', { class: 'skeleton-list', role: 'status', 'aria-label': label });
  for (let i = 0; i < rows; i++) {
    list.append(h('div', { class: 'skeleton-row' },
      h('span', { class: 'skeleton-avatar' }),
      h('span', { class: 'skeleton-lines' }, h('span', { class: 'skeleton-line' }), h('span', { class: 'skeleton-line short' }))));
  }
  return list;
}

/**
 * Opens a dialog. `content` is a list of elements, `buttons` is [{ label, run, primary }].
 * It is removed from the page when closed, so codes and passwords in it do not linger.
 */
function openDialog(title, content, buttons = [], { wide = false } = {}) {
  const dialog = { close: () => backdrop.remove() };
  const card = h('div', { class: `modal-card${wide ? ' modal-wide' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('div', { class: 'modal-header' }, h('h3', { text: title }), h('button', { type: 'button', class: 'modal-close', 'aria-label': 'Close', on: { click: () => dialog.close() } }, icon('x'))),
    h('form', { class: 'modal-form', on: { submit: event => { event.preventDefault(); primary?.click(); } } }, content,
      h('div', { class: 'modal-footer' },
        h('button', { type: 'button', class: 'btn-secondary', text: buttons.length ? 'Cancel' : 'Close', on: { click: () => dialog.close() } }),
        buttons.map(button => h('button', {
          type: 'button', class: button.primary ? 'btn-primary' : 'btn-secondary', text: button.label, on: {
            click: async event => {
              const target = event.currentTarget;
              target.disabled = true; // a second click must not repeat the action
              try { await button.run(); } finally { target.disabled = false; }
            }
          }
        })))));
  const primary = card.querySelector('.modal-footer .btn-primary');
  const backdrop = h('div', { class: 'modal-backdrop', dataset: { dynamic: 'true' } }, card);
  document.body.append(backdrop);
  return dialog;
}

/** Wire a column (or any element) as a drop target for draggable cards. */
function dropZone(el, onDrop) {
  el.addEventListener('dragover', e => { e.preventDefault(); el.classList.add('drag-over'); });
  el.addEventListener('dragleave', e => { if (!el.contains(e.relatedTarget)) el.classList.remove('drag-over'); });
  el.addEventListener('drop', e => {
    e.preventDefault();
    el.classList.remove('drag-over');
    const id = e.dataTransfer.getData('text/plain');
    if (id) onDrop(id);
  });
}

function draggable(el, id) {
  el.draggable = true;
  el.dataset.dragId = id;
  el.addEventListener('dragstart', e => {
    e.dataTransfer.setData('text/plain', id);
    e.dataTransfer.effectAllowed = 'move';
    requestAnimationFrame(() => el.classList.add('dragging'));
  });
  el.addEventListener('dragend', () => el.classList.remove('dragging'));
}

/** Activate one .filter-pill in a group and return its button. */
function setActivePill(group, button) {
  group.querySelectorAll('.filter-pill').forEach(b => b.classList.toggle('active', b === button));
}

/** Asks a yes/no question in OmniDesk's own dialog. Resolves true when the person confirms. */
function confirmDialog({ title, message, confirmText = 'Confirm' }) {
  return new Promise(resolve => {
    let answered = false;
    const dialog = openDialog(title, h('p', { class: 'modal-sub', text: message }), [{
      label: confirmText, primary: true, run: () => { answered = true; dialog.close(); resolve(true); }
    }]);
    const close = dialog.close;
    dialog.close = () => { close(); if (!answered) resolve(false); };
  });
}

module.exports = { confirmDialog, friendlyError, h, icon, brand, avatar, initials, timeAgo, toast, openExternal, gmailUrl, empty, skeleton, dropZone, draggable, setActivePill, openDialog };
});
