// Loads .env into process.env. Import this before any module that reads settings.
const { app } = require('electron');
const fs = require('fs');
const path = require('path');

// Project folder first (development), then the per-user app data folder
// (installed builds, where the app folder is read-only and has no .env).
const locations = [path.join(__dirname, '..', '.env')];
try { locations.push(path.join(app.getPath('userData'), '.env')); } catch { /* no user data folder yet */ }

for (const envPath of locations) {
  try {
    if (!fs.existsSync(envPath)) continue;
    for (const line of fs.readFileSync(envPath, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (match && !process.env[match[1]]) process.env[match[1]] = match[2].replace(/^(["'])(.*)\1$/, '$2');
    }
  } catch (error) {
    console.error('Could not read .env:', error.message);
  }
}
