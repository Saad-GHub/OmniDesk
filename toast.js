// Toast notifications. UI-only: watches the existing `.account-feedback` status lines
// (account connect/sync, password change) and mirrors each new message as a toast,
// so renderer.js needs no changes. Also exposes window.omniToast(message, type).
(function () {
  const ICONS = {
    success: '<path d="M20 6 9 17l-5-5"/>',
    error: '<circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/>',
    info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>'
  };

  function region() {
    return document.getElementById('toast-region');
  }

  function omniToast(message, type = 'info') {
    const host = region();
    if (!host || !message) return;
    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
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
    while (host.children.length > 4) host.firstElementChild.remove();

    const dismiss = () => {
      toast.classList.add('leaving');
      setTimeout(() => toast.remove(), 200);
    };
    close.addEventListener('click', dismiss);
    setTimeout(dismiss, type === 'error' ? 6000 : 3800);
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
