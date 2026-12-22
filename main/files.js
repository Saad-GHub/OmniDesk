// Candidate resumes (copied into OmniDesk's own folder) and opening links in the browser.
const { app, dialog, shell } = require('electron');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const state = require('./state');
const { handle, requireUser, requirePermission } = require('./ipc');

const RESUME_TYPES = ['pdf', 'doc', 'docx'];
const MAX_RESUME_BYTES = 10 * 1024 * 1024;
const resumeFolder = () => path.join(app.getPath('userData'), 'resumes', String(requireUser().id));

/** Only names this module created are accepted, so a page cannot open other files. */
function resumePath(file) {
  if (!/^[0-9a-f]{32}\.(pdf|docx?)$/.test(String(file || ''))) throw new Error('That resume file is not valid.');
  return path.join(resumeFolder(), file);
}

handle('resume-attach', async () => {
  await requirePermission('candidates.manage');
  const { canceled, filePaths } = await dialog.showOpenDialog(state.mainWindow, {
    title: 'Choose a resume', properties: ['openFile'], filters: [{ name: 'Resume', extensions: RESUME_TYPES }]
  });
  if (canceled || !filePaths[0]) return { attached: false };
  const source = filePaths[0];
  const extension = path.extname(source).slice(1).toLowerCase();
  if (!RESUME_TYPES.includes(extension)) throw new Error('Choose a PDF, DOC or DOCX file.');
  const { size } = fs.statSync(source);
  if (size > MAX_RESUME_BYTES) throw new Error('The resume must be 10 MB or smaller.');
  const file = `${crypto.randomBytes(16).toString('hex')}.${extension}`;
  fs.mkdirSync(resumeFolder(), { recursive: true });
  fs.copyFileSync(source, resumePath(file));
  return { attached: true, resume: { file, name: path.basename(source).slice(0, 200), size, addedAt: new Date().toISOString() } };
});

handle('resume-open', async ({ file }) => {
  await requirePermission('candidates.manage');
  const target = resumePath(file);
  if (!fs.existsSync(target)) throw new Error('This resume is not on this PC. It may have been added on another computer.');
  const problem = await shell.openPath(target);
  if (problem) throw new Error(problem);
  return { opened: true };
});

handle('resume-remove', async ({ file }) => {
  await requirePermission('candidates.manage');
  fs.rmSync(resumePath(file), { force: true });
  return { removed: true };
});

// Open a provider page in the user's browser (allow-listed hosts only).
const EXTERNAL_HOSTS = ['linkedin.com', 'mail.google.com', 'calendar.google.com', 'clickup.com', 'slack.com'];
handle('open-external', async url => {
  let parsed;
  try { parsed = new URL(String(url)); } catch { return { opened: false }; }
  const allowed = parsed.protocol === 'https:' && EXTERNAL_HOSTS.some(h => parsed.hostname === h || parsed.hostname.endsWith(`.${h}`));
  if (!allowed) return { opened: false };
  await shell.openExternal(parsed.toString());
  return { opened: true };
});
