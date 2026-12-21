omniDefine('dialogs', function (module) {
// Keyboard focus for every popup (.modal-backdrop), however it is opened or closed:
// the page behind cannot be reached, focus starts inside, and it returns to where it was.
let lastFocus = null; // last focused element outside any popup
let current = null;

const isOpen = modal => modal.isConnected && !modal.hidden;
const visible = element => element.checkVisibility({ checkVisibilityCSS: true });

document.querySelectorAll('.modal-backdrop .modal-card:not([role])').forEach((card, index) => {
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');
  const title = card.querySelector('h3');
  if (!title) return;
  title.id ||= `dialog-title-${index}`;
  card.setAttribute('aria-labelledby', title.id);
});

function firstField(modal) {
  const pick = selector => [...modal.querySelectorAll(selector)].find(element => !element.disabled && visible(element));
  // Without a field, start on the first footer button: in a question that is Cancel.
  return pick('input, select, textarea') || pick('.modal-footer button') || pick('button');
}

function update() {
  const open = [...document.querySelectorAll('.modal-backdrop')].filter(isOpen);
  const top = open[open.length - 1] || null;
  document.querySelectorAll('.sidebar, .main-content, .notif-drawer').forEach(area => { area.inert = Boolean(top); });
  open.forEach(modal => { modal.inert = modal !== top; });
  if (top === current) return;
  current = top;
  if (top) {
    if (!top.contains(document.activeElement)) firstField(top)?.focus();
    return;
  }
  // Just after closing, the browser may still report the field in the hidden popup.
  const here = document.activeElement;
  const isLost = !here || here === document.body || here.closest('.modal-backdrop');
  if (isLost && lastFocus?.isConnected && visible(lastFocus)) lastFocus.focus();
}

document.addEventListener('focusin', event => { if (!event.target.closest('.modal-backdrop')) lastFocus = event.target; });

const observer = new MutationObserver(update);
observer.observe(document.body, { childList: true });
document.querySelectorAll('.modal-backdrop').forEach(modal => observer.observe(modal, { attributes: true, attributeFilter: ['hidden'] }));

module.exports = {};
});
