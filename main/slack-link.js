// Reads what someone pastes to join a Slack channel: a channel link, a channel ID or a #name.
// Pure function (no network), so it can be unit-tested.

const CHANNEL_ID = /^[CG][A-Z0-9]{6,}$/;
const TEAM_ID = /^[TE][A-Z0-9]{6,}$/;

/**
 * Returns { id, team? } for a link or ID, { name } for a channel name, or null when it is neither.
 * Links: https://app.slack.com/client/T…/C…, https://x.slack.com/archives/C…, slack://channel?team=T…&id=C…
 */
function parseChannelRef(input) {
  const text = String(input || '').trim();
  if (!text) return null;
  if (CHANNEL_ID.test(text)) return { id: text };
  let url = null;
  try { url = new URL(text); } catch { /* not a link */ }
  if (url) {
    if (url.protocol === 'slack:') {
      const id = url.searchParams.get('id');
      const team = url.searchParams.get('team');
      return id && CHANNEL_ID.test(id) ? { id, ...(team && TEAM_ID.test(team) ? { team } : {}) } : null;
    }
    if (!/(^|\.)slack\.com$/i.test(url.hostname)) return null;
    const parts = url.pathname.split('/').filter(Boolean);
    const id = parts.find(p => CHANNEL_ID.test(p));
    const team = parts.find(p => TEAM_ID.test(p));
    return id ? { id, ...(team ? { team } : {}) } : null;
  }
  // Slack names: lowercase letters, numbers, hyphens and underscores, up to 80 characters.
  const name = text.replace(/^#/, '').trim().toLowerCase();
  return /^[a-z0-9][a-z0-9_-]{0,79}$/.test(name) ? { name } : null;
}

module.exports = { parseChannelRef };
