omniDefine('candidate', function (module, require) {
// Candidate window: details, rating, notes, resume and interviews.
const { h, icon, toast, openExternal, gmailUrl, empty, openDialog, timeAgo } = require('./shared');

const STAGES = [
  { id: 'new', label: 'New', icon: 'inbox' },
  { id: 'shortlisted', label: 'Shortlisted', icon: 'star' },
  { id: 'interview', label: 'Interview', icon: 'calendar-clock' },
  { id: 'offer', label: 'Offer', icon: 'file-signature' },
  { id: 'hired', label: 'Hired', icon: 'party-popper' },
  { id: 'rejected', label: 'Rejected', icon: 'circle-x' }
];
const REMIND_MINUTES = 15;

const el = id => document.getElementById(id);
const omni = () => window.omni;
const ws = () => window.omni.workspace;
let editingId = null;
let rating = 0;

const findJob = id => ws().linkedinJobs.find(j => j.id === id);
const current = () => ws().candidates.find(c => c.id === editingId);

function fmtTime(value) {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/** Saves a change to the open candidate and redraws the pages behind the window. */
function touch(candidate) {
  candidate.updatedAt = new Date().toISOString();
  omni().saveWorkspace();
  omni().renderAll();
}

function hire(candidate) {
  if (omni().role !== 'Admin') {
    toast('Only admins can run the hiring pipeline.', 'error');
    return;
  }
  const job = findJob(candidate.jobId);
  el('candidate-modal').hidden = true;
  omni().openPipelineModal({
    name: candidate.name,
    email: candidate.email,
    role: candidate.jobTitle || job?.title || '',
    taskId: job?.defaultProjectId || '',
    source: { type: 'candidate', candidateId: candidate.id }
  });
}

// ---------------------------------------------------------------- rating
function renderRating() {
  el('cand-rating').replaceChildren(...[1, 2, 3, 4, 5].map(value => h('button', {
    type: 'button', class: `star${value <= rating ? ' on' : ''}`, 'aria-label': `${value} out of 5`, 'aria-pressed': String(value === rating),
    on: { click: () => { rating = value === rating ? 0 : value; renderRating(); } }
  }, icon('star'))));
}

// ---------------------------------------------------------------- notes
/** Older candidates have one free-text note; it is shown as the first entry. */
function notesOf(candidate) {
  const log = candidate.noteLog || [];
  return candidate.notes ? [{ text: candidate.notes, at: candidate.createdAt, by: '' }, ...log] : log;
}

function renderNotes(candidate) {
  const notes = notesOf(candidate);
  el('cand-notes-list').replaceChildren(...(notes.length ? notes.slice().reverse().map(note => h('div', { class: 'note-row' },
    h('p', { text: note.text }),
    h('small', { text: [note.by, note.at && timeAgo(note.at)].filter(Boolean).join(' · ') }),
    h('button', {
      type: 'button', class: 'check-remove', title: 'Delete note', 'aria-label': 'Delete note', on: {
        click: () => {
          if (note.text === candidate.notes && !note.by) candidate.notes = '';
          else candidate.noteLog = candidate.noteLog.filter(n => n !== note);
          touch(candidate);
          renderNotes(candidate);
        }
      }
    }, icon('x', 'mini-icon')))) : [empty('No notes yet.')]));
}

const newNote = () => ({ text: el('cand-notes').value.trim(), at: new Date().toISOString(), by: el('profile-display-name').textContent });

function addNote() {
  const candidate = current();
  const note = newNote();
  if (!candidate || !note.text) return;
  candidate.noteLog = [...(candidate.noteLog || []), note];
  el('cand-notes').value = '';
  touch(candidate);
  renderNotes(candidate);
}

// ---------------------------------------------------------------- resume
function renderResume(candidate) {
  const { resume } = candidate;
  el('cand-resume').replaceChildren(resume
    ? h('div', { class: 'sub-row' },
      h('div', { class: 'sub-row-info' }, h('strong', { text: resume.name }), h('small', { text: `${(resume.size / 1024 / 1024).toFixed(1)} MB · added ${timeAgo(resume.addedAt)}` })),
      h('div', { class: 'sub-row-actions' },
        h('button', { type: 'button', class: 'btn-secondary btn-sm', text: 'Open', on: { click: () => omni().invoke('resume-open', { file: resume.file }).catch(error => omni().reportError(error, 'Resume')) } }),
        h('button', { type: 'button', class: 'btn-text btn-sm', text: 'Remove', on: { click: () => removeResume(candidate) } })))
    : h('button', { type: 'button', class: 'btn-secondary btn-sm', on: { click: () => attachResume(candidate) } }, icon('paperclip', 'mini-icon'), ' Attach PDF or Word file'));
}

async function attachResume(candidate) {
  try {
    const result = await omni().invoke('resume-attach');
    if (!result.attached) return;
    candidate.resume = result.resume;
    touch(candidate);
    renderResume(candidate);
  } catch (error) { omni().reportError(error, 'Resume'); }
}

async function removeResume(candidate) {
  try {
    await omni().invoke('resume-remove', { file: candidate.resume.file });
    delete candidate.resume;
    touch(candidate);
    renderResume(candidate);
  } catch (error) { omni().reportError(error, 'Resume'); }
}

// ---------------------------------------------------------------- interviews
const endsAt = i => new Date(new Date(i.startsAt).getTime() + i.duration * 60000);

/** Every scheduled interview that has not ended yet, soonest first. */
function upcomingInterviews() {
  return (ws().candidates || [])
    .flatMap(candidate => (candidate.interviews || []).map(interview => ({ candidate, interview })))
    .filter(({ interview }) => interview.status === 'scheduled' && endsAt(interview) > new Date())
    .sort((a, b) => new Date(a.interview.startsAt) - new Date(b.interview.startsAt));
}

/** Opens Google Calendar with the event filled in; the user saves it there. */
function addToCalendar(candidate, interview) {
  const stamp = date => new Date(date).toISOString().replace(/[-:]|\.\d{3}/g, '');
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: `${interview.kind} interview: ${candidate.name}`,
    dates: `${stamp(interview.startsAt)}/${stamp(endsAt(interview))}`,
    details: [candidate.jobTitle && `Role: ${candidate.jobTitle}`, interview.interviewer && `Interviewer: ${interview.interviewer}`].filter(Boolean).join('\n'),
    location: interview.location || ''
  });
  openExternal(`https://calendar.google.com/calendar/render?${params}`);
}

function setInterviewStatus(candidate, interview, status) {
  interview.status = status;
  touch(candidate);
  renderInterviews(candidate);
}

function interviewRow(candidate, interview) {
  const scheduled = interview.status === 'scheduled';
  const button = (text, run) => h('button', { type: 'button', class: 'btn-text btn-sm', text, on: { click: run } });
  return h('div', { class: `sub-row${interview.status === 'cancelled' ? ' is-off' : ''}` },
    h('div', { class: 'sub-row-info' },
      h('strong', { text: `${fmtTime(interview.startsAt)} · ${interview.kind}` }),
      h('small', { text: [`${interview.duration} min`, interview.interviewer, interview.location].filter(Boolean).join(' · ') })),
    h('div', { class: 'sub-row-actions' }, scheduled
      ? [button('Calendar', () => addToCalendar(candidate, interview)), button('Done', () => setInterviewStatus(candidate, interview, 'done')), button('Cancel', () => setInterviewStatus(candidate, interview, 'cancelled'))]
      : [omni().makePill(interview.status === 'done' ? 'Done' : 'Cancelled', interview.status === 'done' ? 'pill-hired' : 'pill-pending')]));
}

function renderInterviews(candidate) {
  const list = (candidate.interviews || []).slice().sort((a, b) => new Date(b.startsAt) - new Date(a.startsAt));
  el('cand-interviews').replaceChildren(...(list.length ? list.map(i => interviewRow(candidate, i)) : [empty('No interviews yet.')]));
}

function scheduleInterview(candidate) {
  const soon = new Date(Date.now() + 24 * 3600 * 1000);
  soon.setMinutes(0, 0, 0);
  const local = new Date(soon.getTime() - soon.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  const when = h('input', { type: 'datetime-local', value: local, required: true });
  const duration = h('select', {}, [15, 30, 45, 60, 90].map(m => h('option', { value: String(m), text: `${m} minutes` })));
  const kind = h('select', {}, ['Video', 'Phone', 'On-site', 'Technical'].map(k => h('option', { value: k, text: k })));
  const interviewer = h('input', { type: 'text', maxlength: '150', placeholder: 'Who is taking it?' });
  const location = h('input', { type: 'text', maxlength: '400', placeholder: 'Meeting link or room' });
  duration.value = '45';
  const field = (label, control) => h('label', {}, h('span', { text: label }), control);
  const dialog = openDialog(`Interview with ${candidate.name}`, [
    h('div', { class: 'form-grid-2' }, field('Date and time', when), field('Length', duration)),
    h('div', { class: 'form-grid-2' }, field('Type', kind), field('Interviewer', interviewer)),
    field('Link or place', location)
  ], [{
    label: 'Schedule', primary: true, run: () => {
      const startsAt = new Date(when.value);
      if (Number.isNaN(startsAt.getTime())) { toast('Choose a date and time.', 'error'); return; }
      const interview = { id: `int-${Date.now().toString(36)}`, startsAt: startsAt.toISOString(), duration: Number(duration.value), kind: kind.value, interviewer: interviewer.value.trim(), location: location.value.trim(), status: 'scheduled' };
      candidate.interviews = [...(candidate.interviews || []), interview];
      if (['new', 'shortlisted'].includes(candidate.stage)) {
        candidate.stage = 'interview';
        if (editingId === candidate.id) el('cand-stage').value = 'interview';
      }
      omni().addNotification('linkedin', `Interview scheduled: ${candidate.name}`, fmtTime(interview.startsAt));
      touch(candidate);
      renderInterviews(candidate);
      dialog.close();
    }
  }]);
}

/** Reminds once, shortly before each interview. */
function remind() {
  for (const { candidate, interview } of upcomingInterviews()) {
    const minutes = Math.round((new Date(interview.startsAt) - Date.now()) / 60000);
    if (interview.reminded || minutes > REMIND_MINUTES || minutes < 0) continue;
    interview.reminded = true;
    const text = `Interview with ${candidate.name} ${minutes ? `in ${minutes} minute${minutes === 1 ? '' : 's'}` : 'is starting now'}`;
    toast(text, 'info');
    omni().addNotification('linkedin', text, [interview.kind, interview.location].filter(Boolean).join(' · '));
    touch(candidate);
  }
}

function renderUpcoming() {
  const list = upcomingInterviews();
  el('home-interviews').replaceChildren(...(list.length ? list.slice(0, 5).map(({ candidate, interview }) => h('div', { class: 'sub-row clickable-row', role: 'button', tabindex: '0', on: { click: () => openCandidate(candidate.id) } },
    h('div', { class: 'sub-row-info' }, h('strong', { text: candidate.name }), h('small', { text: [fmtTime(interview.startsAt), interview.kind, interview.interviewer].filter(Boolean).join(' · ') })))) : [empty('No interviews scheduled. Open a candidate to plan one.')]));
}

// ---------------------------------------------------------------- open & save
function openCandidate(id, prefill = {}) {
  const c = id ? ws().candidates.find(x => x.id === id) : null;
  editingId = c?.id || null;
  rating = c?.rating || 0;
  el('cand-modal-title').textContent = c ? c.name : 'Add candidate';
  el('cand-name').value = c?.name || prefill.name || '';
  el('cand-email').value = c?.email || prefill.email || '';
  el('cand-profile').value = c?.profileUrl || '';
  el('cand-notes').value = prefill.notes || '';
  const job = el('cand-job');
  job.replaceChildren(h('option', { value: '', text: 'No job' }), ...ws().linkedinJobs.map(j => h('option', { value: j.id, text: j.title })));
  job.value = c?.jobId || prefill.jobId || '';
  const stage = el('cand-stage');
  stage.replaceChildren(...STAGES.filter(s => s.id !== 'hired' || c?.stage === 'hired').map(s => h('option', { value: s.id, text: s.label })));
  stage.value = c?.stage || 'new';
  renderRating();

  const source = c || prefill;
  el('cand-source').hidden = !source.snippet;
  if (source.snippet) {
    el('cand-source-subject').textContent = source.subject || 'LinkedIn email';
    el('cand-source-snippet').textContent = source.snippet;
    el('cand-source-date').textContent = fmtTime(source.receivedAt);
    el('cand-open-email').onclick = () => source.threadId && openExternal(gmailUrl(source.threadId));
  }

  // Notes, resume and interviews belong to a saved candidate.
  el('cand-saved-only').hidden = !c;
  el('cand-add-note').hidden = !c;
  el('cand-notes-list').hidden = !c;
  if (c) {
    renderNotes(c);
    renderResume(c);
    renderInterviews(c);
  }
  el('cand-delete').hidden = !c;
  el('cand-write').hidden = !c?.email || !omni().accounts.gmail?.connected;
  el('cand-hire').hidden = !c || c.stage === 'hired' || omni().role !== 'Admin';
  el('candidate-modal').hidden = false;
  el('cand-name').focus();
}

function saveCandidate(e) {
  e.preventDefault();
  const name = el('cand-name').value.trim();
  if (!name) return;
  const job = findJob(el('cand-job').value);
  const data = {
    name, rating,
    email: el('cand-email').value.trim(),
    profileUrl: el('cand-profile').value.trim(),
    jobId: job?.id || '',
    jobTitle: job?.title || '',
    stage: el('cand-stage').value || 'new',
    updatedAt: new Date().toISOString()
  };
  const note = newNote();
  const existing = current();
  if (existing) Object.assign(existing, data);
  else {
    ws().candidates.unshift({ id: `cand-${Date.now().toString(36)}`, source: 'manual', createdAt: new Date().toISOString(), ...data });
    omni().addNotification('linkedin', `Candidate added: ${name}`, data.jobTitle || 'No job');
  }
  const saved = existing || ws().candidates[0];
  if (note.text) saved.noteLog = [...(saved.noteLog || []), note];
  el('candidate-modal').hidden = true;
  omni().saveWorkspace();
  omni().renderAll();
}

function deleteCandidate() {
  const c = current();
  if (!c) return;
  const dialog = openDialog(`Delete ${c.name}?`, [
    h('p', { class: 'modal-sub', text: 'Their notes, interviews and resume are deleted too. This cannot be undone.' })
  ], [{
    label: 'Delete candidate', primary: true, run: async () => {
      dialog.close();
      el('candidate-modal').hidden = true;
      if (c.resume) await omni().invoke('resume-remove', { file: c.resume.file }).catch(error => omni().reportError(error, 'Resume'));
      // Fold the card away first, then let the column close the gap on re-render.
      await window.omniMotion?.collapseOut(document.querySelector(`.kanban-card[data-drag-id="${CSS.escape(c.id)}"]`));
      ws().candidates = ws().candidates.filter(x => x.id !== c.id);
      omni().saveWorkspace();
      omni().renderAll();
    }
  }]);
}

function bind() {
  el('candidate-form').addEventListener('submit', saveCandidate);
  el('cand-delete').addEventListener('click', deleteCandidate);
  el('cand-add-note').addEventListener('click', addNote);
  el('cand-add-interview').addEventListener('click', () => { if (current()) scheduleInterview(current()); });
  el('cand-hire').addEventListener('click', () => { if (current()) hire(current()); });
  el('cand-write').addEventListener('click', () => {
    const c = current();
    if (c) window.omniViews.composeEmail({ to: c.email, subject: c.jobTitle ? `Your application for ${c.jobTitle}` : '', body: `Hi ${c.name},\n\n` });
  });
}

function onReady() {
  remind();
  setInterval(remind, 30000);
}

module.exports = { bind, render: renderUpcoming, onReady, openCandidate, hire, findJob, fmtTime, upcomingInterviews, STAGES };
});
