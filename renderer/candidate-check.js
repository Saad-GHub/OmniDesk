omniDefine('candidate-check', function (module, require) {
// Live checks for a candidate's email and LinkedIn link, shown under the fields that hold them.
// Used by the candidate window and the hire steps. The real checks run in main/identity-check.js.
const { h, icon, openExternal } = require('./shared');

const app = () => window.omni;

/** A status line: ok (green), warn (amber), bad (red) or busy, with notes and optional actions. */
function paint(box, level, text, extra = []) {
  box.hidden = !level;
  box.className = `check-status is-${level || 'none'}`;
  const glyph = { ok: 'circle-check', warn: 'triangle-alert', bad: 'circle-x', busy: 'loader-circle' }[level] || 'info';
  box.replaceChildren(icon(glyph, 'mini-icon'), h('span', { class: 'check-text', text }), ...extra);
}

/**
 * Wires one email field and one LinkedIn field. `otherCandidates()` returns the saved candidates
 * to compare against (so the same person is not saved twice). Returns { verify, reset, state }.
 */
function attach({ email, emailBox, linkedin, linkedinBox, otherCandidates = () => [] }) {
  const state = { email: null, linkedin: null, confirmedUrl: '' };
  let emailRun = 0;
  let timer = null;

  const duplicate = (field, value) => otherCandidates().find(c => value && String(c[field] || '').toLowerCase() === value.toLowerCase());

  async function checkEmail() {
    const run = ++emailRun;
    const value = email.value.trim();
    if (!value) { state.email = null; paint(emailBox, ''); return null; }
    paint(emailBox, 'busy', 'Checking the email…');
    let result;
    try {
      result = (await app().invoke('check-candidate', { email: value })).email;
    } catch (error) {
      result = { level: 'warn', email: value, notes: [`Could not check it now: ${error.message}`] };
    }
    if (run !== emailRun) return state.email;
    state.email = result;
    if (result.level === 'bad') {
      const fix = result.suggestion ? [h('button', { type: 'button', class: 'btn-text btn-sm', text: `Use ${result.suggestion}`, on: { click: () => { email.value = result.suggestion; checkEmail(); } } })] : [];
      paint(emailBox, 'bad', result.problem, fix);
      return result;
    }
    email.value = result.email;
    const twin = duplicate('email', result.email);
    const notes = [...(result.notes || [])];
    if (twin) notes.unshift(`Already saved for ${twin.name}.`);
    const level = twin ? 'warn' : result.level;
    paint(emailBox, level, `${level === 'ok' ? 'Email looks right. ' : ''}${notes.join(' ')}`);
    return result;
  }

  function checkLinkedIn() {
    const value = linkedin.value.trim();
    if (!value) { state.linkedin = null; paint(linkedinBox, ''); return Promise.resolve(null); }
    return app().invoke('check-candidate', { linkedin: value }).then(({ linkedin: result }) => {
      state.linkedin = result;
      if (result.level === 'bad') { paint(linkedinBox, 'bad', result.problem); return result; }
      linkedin.value = result.url;
      const twin = otherCandidates().find(c => c.profileUrl && c.profileUrl.toLowerCase() === result.url.toLowerCase());
      const confirm = h('label', { class: 'check-confirm' },
        h('input', { type: 'checkbox', checked: state.confirmedUrl === result.url, on: { change: e => { state.confirmedUrl = e.target.checked ? result.url : ''; } } }),
        h('span', { text: 'I opened it: this is the right person' }));
      const open = h('button', { type: 'button', class: 'btn-text btn-sm', on: { click: () => openExternal(result.url) } }, icon('external-link', 'mini-icon'), h('span', { text: 'Open profile' }));
      paint(linkedinBox, twin ? 'warn' : 'ok', twin ? `Already saved for ${twin.name}.` : 'Profile link looks right. LinkedIn does not let apps check a profile, so open it once to be sure.', [open, confirm]);
      return result;
    }).catch(error => { paint(linkedinBox, 'warn', `Could not check it now: ${error.message}`); return null; });
  }

  email.addEventListener('input', () => { clearTimeout(timer); emailRun++; paint(emailBox, ''); timer = setTimeout(checkEmail, 900); });
  email.addEventListener('change', () => { clearTimeout(timer); checkEmail(); });
  linkedin.addEventListener('change', checkLinkedIn);

  return {
    state,
    /** Checks both now. ok is false when either has a real problem, so the form must not go on. */
    async verify() {
      clearTimeout(timer);
      const [e, l] = await Promise.all([state.email && state.email.email === email.value.trim().toLowerCase() ? state.email : checkEmail(), checkLinkedIn()]);
      if (!e || e.level === 'bad') { email.focus(); return { ok: false }; }
      if (!l || l.level === 'bad') { linkedin.focus(); return { ok: false }; }
      return { ok: true, email: e.email, linkedin: l.url, confirmed: state.confirmedUrl === l.url, found: e.found || {} };
    },
    /** Clears the lines when the form is opened again; `confirmedUrl` keeps an earlier "right person". */
    reset(confirmedUrl = '') {
      clearTimeout(timer);
      emailRun++;
      Object.assign(state, { email: null, linkedin: null, confirmedUrl });
      paint(emailBox, '');
      paint(linkedinBox, '');
    }
  };
}

module.exports = { attach };
});
