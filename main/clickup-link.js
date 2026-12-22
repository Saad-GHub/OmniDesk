// Reads what someone pastes to join a ClickUp task: a task link, a task ID or a custom ID such as DEV-123.
// Pure function (no network), so it can be unit-tested.

const TASK_ID = /^(?=.*\d)[a-z0-9]{5,20}$/i; // ClickUp task IDs, e.g. 86b0x1y2z
const CUSTOM_ID = /^[a-z][a-z0-9]*-\d+$/i; // a Workspace's own IDs, e.g. DEV-123
const TEAM_ID = /^\d{4,15}$/;

const asRef = (value, team) => {
  if (CUSTOM_ID.test(value)) return { customId: value.toUpperCase(), ...(team ? { team } : {}) };
  if (TASK_ID.test(value)) return { id: value, ...(team ? { team } : {}) };
  return null;
};

/**
 * Returns { id, team? } or { customId, team? }, or null when the text is neither.
 * Links: https://app.clickup.com/t/86b0x1y2z, https://app.clickup.com/t/9012345/DEV-123
 */
function parseTaskRef(input) {
  const text = String(input || '').trim().replace(/^#/, '');
  if (!text) return null;
  let url = null;
  try { url = new URL(text); } catch { /* not a link */ }
  if (!url) return asRef(text);
  if (!/^https?:$/.test(url.protocol) || !/(^|\.)clickup\.com$/i.test(url.hostname)) return null;
  const parts = url.pathname.split('/').filter(Boolean);
  const at = parts.indexOf('t');
  if (at < 0) return null;
  const [first, second] = parts.slice(at + 1);
  if (second && TEAM_ID.test(first)) return asRef(second, first);
  return first ? asRef(first) : null;
}

module.exports = { parseTaskRef };
