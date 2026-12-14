// Loads the workspace views (views/*.js). They add sections on top of renderer.js,
// read its state through window.omni, and re-render whenever renderer.js renders.
(function () {
  const modules = {
    overview: omniRequire('./views/overview'),
    linkedin: omniRequire('./views/linkedin'),
    clickup: omniRequire('./views/clickup'),
    slack: omniRequire('./views/slack'),
    gmail: omniRequire('./views/gmail')
  };
  const list = Object.values(modules);

  window.omniViews = {
    setTaskStatus: modules.clickup.setTaskStatus,
    openTaskDetail: modules.clickup.openTaskDetail,
    openCandidate: modules.linkedin.openCandidate
  };

  const each = (method, ...args) => list.forEach(m => {
    try { m[method]?.(...args); } catch (error) { console.error(`[views] ${method} failed:`, error); }
  });

  document.addEventListener('DOMContentLoaded', () => each('bind'));
  document.addEventListener('omni:render', () => each('render'));
  document.addEventListener('omni:ready', () => each('onReady'));
  // Escape closes the top-most open dialog (the command palette handles itself).
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    const open = [...document.querySelectorAll('.modal-backdrop:not([hidden])')].filter(m => m.id !== 'command-palette-modal');
    if (open.length) open[open.length - 1].hidden = true;
  });
  document.addEventListener('omni:sync-all', () => each('onSyncAll'));
})();
