// Toast notifications. UI-only: watches the existing `.account-feedback` status lines
// (account connect/sync, password change) and mirrors each new message as a toast,
// so renderer.js needs no changes. Also exposes window.omniToast(message, type).
//
// Toasts pile into a compact stack; hovering the stack fans it out (and pauses the
// auto-dismiss timers). The success icon draws its circle and tick.
(function () {
  const ICONS = {
    success: '<circle class="draw-circle" cx="12" cy="12" r="10" pathLength="1"/><path class="draw-tick" d="m7.5 12.5 3 3 6-6.5" pathLength="1"/>',
    error: '<circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/>',
    info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>'
  };
  const GAP = 8;
  const MAX_TOASTS = 4;
  let expanded = false;
  let collapseTimer = null;

  function region() {
    return document.getElementById('toast-region');
  }

  /** Position every toast: a stacked pile, or fanned out while hovered. */
  function layout() {
    const host = region();
    if (!host) return;
    const toasts = [...host.querySelectorAll('.toast:not(.leaving)')].reverse(); // newest first
    let offset = 0;
    toasts.forEach((toast, i) => {
      const y = expanded ? -offset : -i * 10;
      const scale = expanded ? 1 : 1 - Math.min(i, 3) * 0.05;
      toast.style.transform = `translateY(${y}px) scale(${scale})`;
      toast.style.opacity = expanded || i < 3 ? '1' : '0';
      toast.style.zIndex = String(100 - i);
      toast.classList.toggle('toast-behind', !expanded && i > 0);
      offset += toast.offsetHeight + GAP;
    });
    host.style.height = `${expanded ? offset : (toasts[0]?.offsetHeight || 0) + Math.min(toasts.length - 1, 2) * 10}px`;
  }

  function startTimer(toast, ms) {
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => dismiss(toast), ms);
  }

  function setExpanded(value) {
    const host = region();
    if (!host || expanded === value) return;
    expanded = value;
    host.classList.toggle('expanded', value);
    host.querySelectorAll('.toast:not(.leaving)').forEach(toast => {
      if (value) clearTimeout(toast._timer);
      else startTimer(toast, 2500);
    });
    layout();
  }

  function dismiss(toast) {
    if (!toast.isConnected || toast.classList.contains('leaving')) return;
    clearTimeout(toast._timer);
    toast.classList.add('leaving');
    layout();
    setTimeout(() => {
      toast.remove();
      if (!region()?.querySelector('.toast')) setExpanded(false);
      layout();
    }, 220);
  }

  function omniToast(message, type = 'info') {
    const host = region();
    if (!host || !message) return;
    const toast = document.createElement('div');
    toast.className = `toast toast-${type} entering`;
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    icon.setAttribute('viewBox', '0 0 24 24');
    icon.setAttribute('aria-hidden', 'true');
    icon.innerHTML = ICONS[type] || ICONS.info;
    const text = document.createElement('span');
    text.textContent = message;
    const close = document.createElement('button');
    close.className = 'toast-close';
    close.setAttribute('aria-label', 'Dismiss');
    close.textContent = '×';
    toast.append(icon, text, close);
    host.append(toast);
    const live = [...host.querySelectorAll('.toast:not(.leaving)')];
    live.slice(0, Math.max(0, live.length - MAX_TOASTS)).forEach(dismiss);

    toast.addEventListener('mouseenter', () => { clearTimeout(collapseTimer); setExpanded(true); });
    toast.addEventListener('mouseleave', () => {
      clearTimeout(collapseTimer);
      collapseTimer = setTimeout(() => setExpanded(false), 160);
    });
    close.addEventListener('click', () => dismiss(toast));
    requestAnimationFrame(() => {
      layout();
      requestAnimationFrame(() => toast.classList.remove('entering'));
    });
    if (!expanded) startTimer(toast, type === 'error' ? 6000 : 3800);
  }

  window.omniToast = omniToast;

  document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('.account-feedback').forEach(el => {
      let last = '';
      new MutationObserver(() => {
        const message = el.textContent.trim();
        if (!message || message === last) return;
        last = message;
        const isError = el.classList.contains('error') || /fail|error|incorrect|could not|unable|invalid/i.test(message);
        const isPending = /…|\.\.\.$/.test(message);
        omniToast(message, isError ? 'error' : isPending ? 'info' : 'success');
      }).observe(el, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    });
  });
})();
