// The database guide: copy buttons, the settings maker and the ticked-off steps.
import './words.js';
import './glide.js';

// ---------------------------------------------------------------- copy buttons
for (const block of document.querySelectorAll('pre[data-copy]')) {
  const frame = document.createElement('div');
  const button = document.createElement('button');
  frame.className = 'code';
  button.type = 'button';
  button.textContent = 'Copy';
  block.replaceWith(frame);
  frame.append(block, button);
  let timer = 0;
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(block.textContent);
      button.textContent = 'Copied';
      button.classList.add('ok');
    } catch {
      // No permission: select the text, so Ctrl+C does it.
      getSelection().selectAllChildren(block);
      button.textContent = 'Ctrl+C';
    }
    clearTimeout(timer);
    timer = setTimeout(() => { button.textContent = 'Copy'; button.classList.remove('ok'); }, 1800);
  });
}

// ---------------------------------------------------------------- settings for this or another computer
const env = document.getElementById('env');
const host = document.getElementById('host');
const elsewhere = document.getElementById('where-there');
function writeSettings() {
  document.getElementById('host-row').hidden = !elsewhere.checked;
  const server = elsewhere.checked ? host.value.trim() || 'OFFICE-PC' : 'localhost';
  env.textContent = env.textContent.replace(/^DB_SERVER=.*$/m, () => `DB_SERVER=${server}`);
}
for (const input of document.querySelectorAll('.maker input')) input.addEventListener('input', writeSettings);
writeSettings();

// ---------------------------------------------------------------- finished steps, remembered in this browser
const STORE = 'omnidesk-setup-done';
let done = new Set();
try { done = new Set(JSON.parse(localStorage.getItem(STORE)) || []); } catch { /* start with none */ }
const sections = [...document.querySelectorAll('.guide section[id]')];
const count = document.getElementById('count');
const showCount = () => { count.textContent = `${done.size} of ${sections.length} done`; };
done = new Set(sections.map(section => section.id).filter(id => done.has(id)));
for (const section of sections) {
  const label = document.createElement('label');
  const box = document.createElement('input');
  label.className = 'tickoff';
  box.type = 'checkbox';
  box.id = `done-${section.id}`;
  box.checked = done.has(section.id);
  label.append(box, 'I have done this step');
  section.append(label);
  box.addEventListener('change', () => {
    if (box.checked) done.add(section.id); else done.delete(section.id);
    try { localStorage.setItem(STORE, JSON.stringify([...done])); } catch { /* still counts until the page closes */ }
    showCount();
  });
}
showCount();
