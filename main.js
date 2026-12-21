// OmniDesk main process: creates the window and loads the IPC modules in main/.
const { app, BrowserWindow } = require('electron');
const path = require('path');

require('./main/env'); // first: the other modules read settings from .env
const state = require('./main/state');
const { connectDB } = require('./main/db');
const { isAppPageUrl } = require('./main/ipc');
const { restoreSession } = require('./main/session');

// Each of these registers its own IPC handlers.
require('./main/auth-ipc');
require('./main/admin');
require('./main/audit');
require('./main/workspace');
require('./main/accounts');
require('./main/gmail');
require('./main/clickup');
require('./main/slack');
require('./main/pipeline');
require('./main/files');
const { startUpdater } = require('./main/updater');

function createWindow() {
  const appIcon = path.join(__dirname, 'omnidesk.ico');
  state.mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    icon: appIcon,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true
    }
  });
  state.mainWindow.setIcon(appIcon);
  // The workspace only ever shows its own local pages: block navigation away
  // from them and never open new windows from page content.
  state.mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!isAppPageUrl(url)) event.preventDefault();
  });
  state.mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  state.mainWindow.loadFile('login.html');
}

if (process.platform === 'win32') app.setAppUserModelId('com.devcubix.omnidesk');

app.whenReady().then(() => {
  connectDB();
  createWindow();
  restoreSession();
  startUpdater();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  for (const authWindow of state.activeOAuthWindows) if (!authWindow.isDestroyed()) authWindow.close();
});
