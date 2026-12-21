// Mutable state shared by the main-process modules.
module.exports = {
  mainWindow: null,
  currentUser: null, // { id, username, role, stamp }
  userCheckedAt: 0,
  activeOAuthWindows: new Set()
};
