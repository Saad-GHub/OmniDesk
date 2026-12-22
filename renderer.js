// Starts the workspace page. The pages themselves live in renderer/ and views/;
// navigation, theme and dialog buttons shared by all of them are set up here.
(function () {
  const lucide = omniRequire('lucide');
  const app = omniRequire('./renderer/app');
  const accounts = omniRequire('./renderer/accounts');
  const sync = omniRequire('./renderer/sync');
  omniRequire('./renderer/dialogs');

  app.pages = ['home', 'linkedin-page', 'clickup-page', 'slack-page', 'notifications', 'sync'].map(name => omniRequire(name));

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('omnidesk-theme', theme);
    const toggle = document.getElementById('btn-theme-toggle');
    toggle.innerHTML = `<i data-lucide="${theme === 'light' ? 'moon' : 'sun'}"></i>`;
    toggle.title = theme === 'light' ? 'Switch to Dark Mode' : 'Switch to Light Mode';
    lucide.createIcons({ icons: lucide.icons });
  }
  applyTheme(localStorage.getItem('omnidesk-theme') || 'dark');
  document.getElementById('btn-theme-toggle').addEventListener('click', event => {
    const next = document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
    // Dark-mode wipe: the new theme spreads out from the toggle (motion.js).
    if (window.omniMotion) window.omniMotion.themeWipe(event.currentTarget, () => applyTheme(next));
    else applyTheme(next);
  });

  document.querySelectorAll('.sidebar .nav-btn').forEach(button => {
    button.addEventListener('click', () => app.switchTab(button.getAttribute('data-tab')));
  });
  document.querySelectorAll('.clickable-card[data-jump]').forEach(card => {
    card.addEventListener('click', () => app.switchTab(card.getAttribute('data-jump')));
  });
  document.querySelectorAll('[data-jump-btn]').forEach(button => {
    button.addEventListener('click', () => app.switchTab(button.dataset.jumpBtn));
  });
  // Cards and rows that act as buttons also work from the keyboard.
  document.addEventListener('keydown', event => {
    if ((event.key !== 'Enter' && event.key !== ' ') || !event.target.matches?.('[role="button"]:not(button)')) return;
    event.preventDefault();
    event.target.click();
  });
  document.querySelectorAll('.settings-nav-btn').forEach(button => {
    button.addEventListener('click', () => {
      document.querySelectorAll('.settings-nav-btn').forEach(other => other.classList.toggle('active', other === button));
      document.querySelectorAll('.settings-section').forEach(section => {
        section.classList.toggle('active', section.id === `settings-${button.getAttribute('data-settings')}`);
      });
    });
  });
  document.querySelectorAll('[data-close-modal]').forEach(button => {
    button.addEventListener('click', () => { document.getElementById(button.getAttribute('data-close-modal')).hidden = true; });
  });

  document.addEventListener('DOMContentLoaded', async () => {
    // Saved data first, so the page is usable at once; the network work follows in the background.
    await app.loadWorkspace();
    await accounts.load();
    document.dispatchEvent(new CustomEvent('omni:ready'));
    omniRequire('./renderer/team').load();
    omniRequire('./renderer/security').load();
    sync.start();
    accounts.refreshProfiles();
    // Hires, jobs and candidates are shared: pick up what teammates saved.
    setInterval(() => app.refreshTeamData(), 60 * 1000);
    window.addEventListener('focus', () => app.refreshTeamData());
  });
})();
