// Checks that hold the pieces of the app together: IPC channels, page scripts and the installer list.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const jsIn = folder => fs.readdirSync(path.join(root, folder)).filter(f => f.endsWith('.js')).map(f => `${folder}/${f}`);
const channelsIn = (files, pattern) => new Set(files.flatMap(file => [...read(file).matchAll(pattern)].map(match => match[1])));

const handled = channelsIn(jsIn('main'), /\bhandle\('([\w-]+)'/g);
const allowed = new Set([...read('preload.js').match(/INVOKE_CHANNELS = new Set\(\[([\s\S]*?)\]\)/)[1].matchAll(/'([\w-]+)'/g)].map(m => m[1]));

test('the preload allow-list matches the handlers exactly', () => {
  assert.deepEqual([...allowed].sort(), [...handled].sort());
});

test('pages only call channels that exist', () => {
  const used = channelsIn([...jsIn('renderer'), ...jsIn('views')], /\b(?:invoke|change)\('([\w-]+)'/g);
  assert.deepEqual([...used].filter(channel => !handled.has(channel)), []);
});

test('every handler checks who is signed in', () => {
  const open = new Set(['logout-user', 'open-external', 'get-update-status', 'check-for-updates', 'install-update']);
  const guard = /requireUser|requireAdmin|requirePermission|confirmPassword|accessToken|accountsReply|changeUser|resumePath|listEmails/;
  for (const file of jsIn('main')) {
    for (const part of read(file).split(/\n(?=handle\()/).slice(1)) {
      const channel = part.match(/^handle\('([\w-]+)'/)[1];
      if (!open.has(channel)) assert.match(part, guard, `${channel} in ${file}`);
    }
  }
});

test('every page module that is loaded by name has a script tag', () => {
  const tags = new Set([...read('index.html').matchAll(/<script src="([^"]+)"/g)].map(m => m[1]));
  const used = channelsIn(['renderer.js', 'views.js'], /omniRequire\('\.\/([\w/-]+)'\)/g);
  assert.ok(used.size > 5);
  assert.deepEqual([...used].filter(name => !tags.has(`${name}.js`)), []);
});

test('scripts on both pages exist and are packed into the installer', () => {
  const packed = JSON.parse(read('package.json')).build.files;
  const isPacked = file => packed.some(pattern => pattern === file || (pattern.endsWith('/**') && file.startsWith(pattern.slice(0, -2))));
  const scripts = ['index.html', 'login.html'].flatMap(page => [...read(page).matchAll(/<script src="([^"]+)"/g)].map(m => m[1])).filter(src => !src.startsWith('node_modules/'));
  const required = ['main.js', ...jsIn('main')].flatMap(file => [...read(file).matchAll(/require\('(\.[^']+)'\)/g)].map(m => `${path.posix.join(path.posix.dirname(file), m[1])}.js`));
  for (const file of new Set([...scripts, ...required, ...jsIn('main')])) {
    assert.ok(fs.existsSync(path.join(root, file)), `${file} is missing`);
    assert.ok(isPacked(file), `${file} is not in package.json build.files`);
  }
});
