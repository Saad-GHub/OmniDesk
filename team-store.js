// Team data that everyone who hires (Admins and Managers) shares through SQL Server instead of a
// file on one PC: new hires, jobs, the onboarding checklist, which Slack channel goes with which
// ClickUp task, hires waiting to join Slack, and the last hire. Candidates have their own table.
// Each piece is stored as one row (Kind, ItemID, JSON), so two people editing different hires do
// not overwrite each other. Pure functions only (no Electron / SQL) so this is unit-testable.

const FIELDS = {
  hiredWorkers: { kind: 'hire', type: 'list', idOf: item => item?.id },
  linkedinJobs: { kind: 'job', type: 'list', idOf: item => item?.id },
  slackWaiting: { kind: 'waiting', type: 'list', idOf: item => item?.hireId },
  taskChannels: { kind: 'taskChannel', type: 'map' },
  onboardingTemplate: { kind: 'setting', type: 'single', id: 'onboardingTemplate' },
  lastPipelineRun: { kind: 'setting', type: 'single', id: 'lastPipelineRun' }
};
const TEAM_FIELDS = Object.keys(FIELDS);
const MAX_ITEMS = 20000;
const okId = id => typeof id === 'string' && id.length > 0 && id.length <= 100;

/** The team fields of a workspace as a Map of "kind|id" -> { kind, id, json }. */
function toItems(state) {
  const items = new Map();
  const put = (kind, id, value) => { if (okId(id)) items.set(`${kind}|${id}`, { kind, id, json: JSON.stringify(value) }); };
  for (const [field, spec] of Object.entries(FIELDS)) {
    const value = state?.[field];
    if (value === undefined) continue;
    if (spec.type === 'list') (Array.isArray(value) ? value : []).forEach((item, order) => put(spec.kind, String(spec.idOf(item) ?? ''), { ...item, _order: order }));
    else if (spec.type === 'map') Object.entries(value && typeof value === 'object' ? value : {}).forEach(([id, v]) => put(spec.kind, id, v));
    else if (value !== null) put(spec.kind, spec.id, value);
  }
  return items;
}

/** Rows (Kind, ItemID, Data) back into workspace fields. Only kinds that have rows are returned. */
function fromItems(rows) {
  const out = {};
  const byKind = new Map();
  for (const row of rows) {
    let value;
    try { value = JSON.parse(row.Data); } catch { continue; }
    if (!byKind.has(row.Kind)) byKind.set(row.Kind, []);
    byKind.get(row.Kind).push({ id: row.ItemID, value });
  }
  for (const [field, spec] of Object.entries(FIELDS)) {
    const list = byKind.get(spec.kind);
    if (!list) continue;
    if (spec.type === 'list') {
      out[field] = list.map(x => x.value).sort((a, b) => (a._order ?? 0) - (b._order ?? 0)).map(({ _order, ...item }) => item);
    } else if (spec.type === 'map') {
      out[field] = Object.fromEntries(list.map(x => [x.id, x.value]));
    } else {
      const hit = list.find(x => x.id === spec.id);
      if (hit) out[field] = hit.value;
    }
  }
  return out;
}

/** What changed between what SQL Server holds (Map key -> json) and the page's team fields. */
function diffItems(known, state) {
  const current = toItems(state);
  if (current.size > MAX_ITEMS) throw new Error('Too much team data to save.');
  // Only fields the page sent are compared, so a field it left out is never read as "deleted".
  const sentKinds = new Set(TEAM_FIELDS.filter(f => state?.[f] !== undefined).flatMap(f => {
    const spec = FIELDS[f];
    return spec.type === 'single' ? [`${spec.kind}|${spec.id}`] : [spec.kind];
  }));
  const covers = key => sentKinds.has(key) || sentKinds.has(key.split('|')[0]);
  return {
    upserts: [...current.values()].filter(item => known.get(`${item.kind}|${item.id}`) !== item.json),
    deletes: [...known.keys()].filter(key => covers(key) && !current.has(key)).map(key => {
      const [kind, ...rest] = key.split('|');
      return { kind, id: rest.join('|') };
    })
  };
}

module.exports = { TEAM_FIELDS, toItems, fromItems, diffItems };
