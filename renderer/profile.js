omniDefine('profile', function (module, require) {
// Profile page: name, picture, notification settings and password.
const app = require('./app');

function renderProfileSettings(displayName) {
  const initial = (displayName || 'U').trim().charAt(0).toUpperCase() || 'U';
  ['sidebar-avatar', 'profile-avatar-preview'].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    el.replaceChildren();
    if (app.workspace.profileAvatar) {
      const img = document.createElement('img');
      img.src = app.workspace.profileAvatar;
      img.alt = displayName;
      el.append(img);
    } else {
      el.textContent = initial;
    }
  });
  document.getElementById('btn-remove-avatar').hidden = !app.workspace.profileAvatar;

  const prefs = app.workspace.notificationPrefs || {};
  ['linkedin', 'clickup', 'slack', 'gmail', 'desktop'].forEach(key => {
    const box = document.getElementById(`notif-pref-${key}`);
    if (box) box.checked = prefs[key] !== false;
  });
}

['linkedin', 'clickup', 'slack', 'gmail', 'desktop'].forEach(key => {
  const box = document.getElementById(`notif-pref-${key}`);
  if (!box) return;
  box.addEventListener('change', () => {
    app.workspace.notificationPrefs = app.workspace.notificationPrefs || {};
    app.workspace.notificationPrefs[key] = box.checked;
    if (key === 'desktop' && box.checked && typeof Notification !== 'undefined' && Notification.permission === 'default') {
      Notification.requestPermission().catch(() => {});
    }
    app.saveWorkspace();
  });
});

document.getElementById('btn-upload-avatar').addEventListener('click', () => {
  document.getElementById('profile-avatar-input').click();
});

document.getElementById('profile-avatar-input').addEventListener('change', e => {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      const size = 256;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      const minSide = Math.min(img.width, img.height);
      const sx = (img.width - minSide) / 2;
      const sy = (img.height - minSide) / 2;
      ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
      app.workspace.profileAvatar = canvas.toDataURL('image/jpeg', 0.85);
      app.saveWorkspace();
      renderProfileSettings(document.getElementById('profile-display-name').textContent);
    };
    img.src = reader.result;
  };
  reader.readAsDataURL(file);
  e.target.value = '';
});

document.getElementById('btn-remove-avatar').addEventListener('click', () => {
  app.workspace.profileAvatar = '';
  app.saveWorkspace();
  renderProfileSettings(document.getElementById('profile-display-name').textContent);
});

const nameDisplay = document.getElementById('profile-full-name');
const nameInput = document.getElementById('profile-name-input');
const editNameBtn = document.getElementById('btn-edit-profile-name');
const commitNameEdit = () => {
  const next = nameInput.value.trim();
  if (next) {
    app.workspace.profileName = next;
    document.getElementById('profile-display-name').textContent = next;
    nameDisplay.textContent = next;
    app.saveWorkspace();
    renderProfileSettings(next);
  }
  nameInput.hidden = true;
  nameDisplay.hidden = false;
  editNameBtn.textContent = 'Edit';
};
editNameBtn.addEventListener('click', () => {
  if (nameInput.hidden) {
    nameInput.value = nameDisplay.textContent;
    nameDisplay.hidden = true;
    nameInput.hidden = false;
    editNameBtn.textContent = 'Save';
    nameInput.focus();
  } else {
    commitNameEdit();
  }
});
nameInput.addEventListener('keydown', e => {
  if (e.key === 'Enter') { e.preventDefault(); commitNameEdit(); }
  if (e.key === 'Escape') {
    nameInput.hidden = true;
    nameDisplay.hidden = false;
    editNameBtn.textContent = 'Edit';
  }
});

document.getElementById('btn-open-password-modal').addEventListener('click', () => {
  document.getElementById('sec-pass-feedback').textContent = '';
  document.getElementById('password-form').reset();
  document.getElementById('password-modal').hidden = false;
  document.getElementById('sec-current-pass').focus();
});

document.getElementById('password-form').addEventListener('submit', async e => {
  e.preventDefault();
  const currentPassword = document.getElementById('sec-current-pass').value;
  const newPassword = document.getElementById('sec-new-pass').value;
  const msg = document.getElementById('sec-pass-feedback');
  try {
    await app.invoke('change-password', { currentPassword, newPassword });
    msg.classList.remove('error');
    msg.textContent = 'Password updated successfully.';
    setTimeout(() => { document.getElementById('password-modal').hidden = true; }, 900);
  } catch (error) {
    msg.classList.add('error');
    msg.textContent = app.readableError(error);
  }
});

module.exports = { renderSettings: renderProfileSettings };
});
