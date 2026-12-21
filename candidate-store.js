// Converts candidates between the workspace object and rows of the Candidates table.
// Pure functions only (no Electron / SQL) so this is unit-testable.

const STAGES = new Set(['new', 'shortlisted', 'interview', 'offer', 'hired', 'rejected']);
const MAX_CANDIDATES = 5000;
const cut = (value, max) => String(value ?? '').slice(0, max);

function nextInterview(candidate, now = Date.now()) {
  const times = (Array.isArray(candidate.interviews) ? candidate.interviews : [])
    .filter(i => i?.status === 'scheduled').map(i => new Date(i.startsAt).getTime()).filter(t => t >= now);
  return times.length ? new Date(Math.min(...times)) : null;
}

function toRow(candidate, now = Date.now()) {
  const rating = Number(candidate.rating);
  return {
    id: cut(candidate.id, 100),
    name: cut(candidate.name, 150) || 'Candidate',
    email: cut(candidate.email, 254) || null,
    jobTitle: cut(candidate.jobTitle, 200) || null,
    stage: STAGES.has(candidate.stage) ? candidate.stage : 'new',
    rating: Number.isInteger(rating) && rating >= 1 && rating <= 5 ? rating : null,
    nextInterviewAt: nextInterview(candidate, now),
    hiredFor: cut(candidate.hiredFor, 200) || null,
    details: JSON.stringify(candidate)
  };
}

/** The columns win over the JSON, so a change made directly in SQL Server shows up. */
function fromRow(row) {
  let details = {};
  try { details = JSON.parse(row.Details) || {}; } catch { /* columns still hold the basics */ }
  return {
    ...details,
    id: row.CandidateID,
    name: row.Name,
    email: row.Email || '',
    jobTitle: row.JobTitle || '',
    stage: STAGES.has(row.Stage) ? row.Stage : 'new',
    rating: row.Rating || 0
  };
}

const isUsable = candidate => candidate && typeof candidate === 'object' && typeof candidate.id === 'string' && candidate.id.length > 0 && candidate.id.length <= 100;

/** Compares what the page has with what SQL Server holds (Map of id -> details JSON). */
function diffCandidates(known, candidates) {
  const usable = candidates.filter(isUsable);
  const ids = new Set(usable.map(c => c.id));
  return {
    upserts: usable.filter(c => known.get(c.id) !== JSON.stringify(c)),
    deletes: [...known.keys()].filter(id => !ids.has(id))
  };
}

/** Merges SQL rows with candidates kept in the local file; the most recently edited copy wins. */
function mergeCandidates(fromSql, fromFile) {
  const editedAt = c => new Date(c.updatedAt || c.createdAt || 0).getTime() || 0;
  const merged = new Map(fromSql.map(c => [c.id, c]));
  for (const candidate of (Array.isArray(fromFile) ? fromFile : []).filter(isUsable)) {
    const existing = merged.get(candidate.id);
    if (!existing || editedAt(candidate) > editedAt(existing)) merged.set(candidate.id, candidate);
  }
  const addedAt = c => new Date(c.receivedAt || c.createdAt || 0).getTime() || 0;
  return [...merged.values()].sort((a, b) => addedAt(b) - addedAt(a));
}

module.exports = { MAX_CANDIDATES, toRow, fromRow, diffCandidates, mergeCandidates };
