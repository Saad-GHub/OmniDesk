omniDefine('security', function (module, require) {
// Settings → Security: two-step verification, recovery code, sign-out and app updates.
const app = require('./app');
const { h, openDialog, toast } = require('./shared');

const el = id => document.getElementById(id);

/** Asks for the current password, then runs `work(password)`. The dialog stays open on a wrong password. */
function askPassword(title, text, buttonLabel, work) {
  const input = h('input', { type: 'password', autocomplete: 'current-password', 'aria-label': 'Current password', placeholder: 'Current password' });
  const problem = h('p', { class: 'account-feedback error', role: 'alert' });
  const dialog = openDialog(title, [h('p', { class: 'modal-sub', text }), input, problem], [{
    label: buttonLabel, primary: true, run: async () => {
      problem.textContent = '';
      try {
        await work(input.value);
        dialog.close();
      } catch (error) { problem.textContent = app.readableError(error); }
    }
  }]);
  input.focus();
}

function showRecoveryCode(code) {
  openDialog('Save your recovery code', [
    h('p', { class: 'modal-sub', text: 'It resets your password if you forget it, and gets you in if you lose your phone. It is shown only once and replaces any older code.' }),
    h('code', { class: 'secret-code', text: code })
  ], [{
    label: 'Copy code', run: async () => {
      try { await navigator.clipboard.writeText(code); toast('Recovery code copied', 'success'); }
      catch { toast('Could not copy. Select the code and press Ctrl+C.', 'error'); }
    }
  }]);
}

function setUpTwoStep({ qr, secret }) {
  const input = h('input', { type: 'text', inputmode: 'numeric', maxlength: '7', placeholder: '6-digit code', 'aria-label': '6-digit code' });
  const problem = h('p', { class: 'account-feedback error', role: 'alert' });
  const dialog = openDialog('Set up two-step verification', [
    h('p', { class: 'modal-sub', text: 'Scan this with Google Authenticator, Microsoft Authenticator or a similar app, then type the code it shows.' }),
    h('img', { class: 'qr-code', src: qr, alt: 'QR code for your authenticator app', width: '220', height: '220' }),
    h('p', { class: 'modal-sub' }, 'Cannot scan? Type this key: ', h('code', { text: secret })),
    input, problem
  ], [{
    label: 'Turn on', primary: true, run: async () => {
      problem.textContent = '';
      try {
        const { recoveryCode } = await app.invoke('two-step-enable', { code: input.value });
        dialog.close();
        toast('Two-step verification is on', 'success');
        showRecoveryCode(recoveryCode);
        loadStatus();
      } catch (error) { problem.textContent = app.readableError(error); }
    }
  }]);
  input.focus();
}

let twoStepOn = false;
async function loadStatus() {
  try {
    const status = await app.invoke('get-security-status');
    twoStepOn = status.twoStep;
    el('two-step-status').textContent = twoStepOn
      ? 'On. Signing in also asks for a code from your authenticator app.'
      : 'Off. Turn it on to also ask for a code from your phone when signing in.';
    el('btn-two-step').textContent = twoStepOn ? 'Turn off' : 'Set up';
    el('recovery-status').textContent = status.hasRecoveryCode
      ? 'You have a recovery code. Create a new one if you no longer have it.'
      : 'You have no recovery code. Without one, only an admin can reset a forgotten password.';
  } catch (error) { app.reportError(error, 'Security settings'); }
}

el('btn-two-step').addEventListener('click', () => {
  if (twoStepOn) {
    askPassword('Turn off two-step verification?', 'After this, only your password protects this account.', 'Turn off', async password => {
      await app.invoke('two-step-disable', { password });
      toast('Two-step verification is off', 'success');
      loadStatus();
    });
  } else {
    askPassword('Set up two-step verification', 'Enter your current password to continue.', 'Continue', async password => {
      setUpTwoStep(await app.invoke('two-step-start', { password }));
    });
  }
});
el('btn-recovery-code').addEventListener('click', () => {
  askPassword('Create a recovery code', 'Enter your current password. Any older recovery code stops working.', 'Create code', async password => {
    showRecoveryCode((await app.invoke('create-recovery-code', { password })).recoveryCode);
    loadStatus();
  });
});
// The button has to be held down (motion.js); the Ctrl+K command calls this directly.
app.signOut = async () => {
  await app.saveWorkspace();
  app.invoke('logout-user').catch(error => app.reportError(error));
};
el('btn-logout').addEventListener('click', app.signOut);

// ---------------------------------------------------------------- updates
function showUpdate({ state, version, next, percent }) {
  el('update-version').textContent = `OmniDesk ${version}`;
  el('update-status').textContent = {
    development: 'Running from source. Updates work in the installed app.',
    idle: 'Updates are checked automatically.',
    checking: 'Checking for updates…',
    current: 'You have the latest version.',
    unpublished: 'No release has been published on GitHub yet, so there is nothing to update to.',
    downloading: `Downloading version ${next}… ${percent}%`,
    ready: `Version ${next} is ready. It installs when you close OmniDesk, or right now.`,
    error: 'Could not check for updates. Check your internet connection.'
  }[state];
  const button = el('btn-update');
  button.hidden = ['development', 'checking', 'downloading'].includes(state);
  button.textContent = state === 'ready' ? 'Restart and update' : 'Check for updates';
  button.dataset.ready = String(state === 'ready');
}
app.onUpdateStatus(showUpdate);
el('btn-update').addEventListener('click', async event => {
  try {
    if (event.currentTarget.dataset.ready === 'true') {
      await app.saveWorkspace();
      await app.invoke('install-update');
    } else showUpdate(await app.invoke('check-for-updates'));
  } catch (error) { app.reportError(error, 'Update'); }
});

async function load() {
  loadStatus();
  try { showUpdate(await app.invoke('get-update-status')); } catch (error) { app.reportError(error, 'Update'); }
}

module.exports = { load };
});
