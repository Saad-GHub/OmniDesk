// Activity log: search, filters, paging and CSV export.
// Admins see everyone's activity; Managers and Employees only see their own.
const { can } = require('../roles');
const { dialog } = require('electron');
const fs = require('fs');
const { toCsv } = require('../csv');
const state = require('./state');
const { sql, query, recordActivity } = require('./db');
const { handle, requireUser } = require('./ipc');

const PAGE_SIZE = 25;
const MAX_EXPORT_ROWS = 20000;
const COLUMNS = 'LogID, Username, Category, ActionTitle, Details, CreatedAt';

const localDay = value => (/^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) ? new Date(`${value}T00:00:00`) : null);

function buildFilter(user, { search, username, category, from, to }) {
  const where = [];
  const params = {};
  const add = (condition, name, type, value) => { where.push(condition); params[name] = [type, value]; };
  if (!can(user.role, 'audit.all')) add('UserID = @userId', 'userId', sql.Int, user.id);
  else if (username) add('Username = @username', 'username', sql.VarChar, String(username).slice(0, 50));
  if (category) add('Category = @category', 'category', sql.VarChar, String(category).slice(0, 30));
  if (String(search || '').trim()) {
    const pattern = `%${String(search).trim().slice(0, 100).replace(/[\\%_[]/g, '\\$&')}%`;
    add("(ActionTitle LIKE @search ESCAPE '\\' OR Details LIKE @search ESCAPE '\\' OR Username LIKE @search ESCAPE '\\')", 'search', sql.NVarChar, pattern);
  }
  const start = localDay(from);
  const end = localDay(to);
  if (start) add('CreatedAt >= @start', 'start', sql.DateTime, start);
  if (end) {
    end.setDate(end.getDate() + 1); // include the whole last day
    add('CreatedAt < @end', 'end', sql.DateTime, end);
  }
  return { where: where.length ? `WHERE ${where.join(' AND ')}` : '', params };
}

handle('get-activity-logs', async filters => {
  const { where, params } = buildFilter(requireUser(), filters);
  const page = Math.max(0, Math.min(100000, Math.trunc(Number(filters.page)) || 0));
  const total = (await query(`SELECT COUNT(*) AS n FROM ActivityLogs ${where}`, params)).recordset[0].n;
  const { recordset } = await query(`SELECT ${COLUMNS} FROM ActivityLogs ${where}
    ORDER BY CreatedAt DESC, LogID DESC OFFSET @skip ROWS FETCH NEXT @take ROWS ONLY`, {
    ...params, skip: [sql.Int, page * PAGE_SIZE], take: [sql.Int, PAGE_SIZE]
  });
  return { rows: recordset, total, page, pageSize: PAGE_SIZE };
});

handle('export-activity-csv', async filters => {
  const { where, params } = buildFilter(requireUser(), filters);
  const { recordset } = await query(`SELECT TOP (${MAX_EXPORT_ROWS}) ${COLUMNS} FROM ActivityLogs ${where} ORDER BY CreatedAt DESC, LogID DESC`, params);
  if (!recordset.length) throw new Error('No events match these filters.');
  const { canceled, filePath } = await dialog.showSaveDialog(state.mainWindow, {
    title: 'Export activity log',
    defaultPath: `omnidesk-activity-${new Date().toISOString().slice(0, 10)}.csv`,
    filters: [{ name: 'CSV file', extensions: ['csv'] }]
  });
  if (canceled || !filePath) return { saved: false };
  fs.writeFileSync(filePath, toCsv(recordset, [
    ['Date', r => new Date(r.CreatedAt).toLocaleString('sv-SE')],
    ['User', r => r.Username],
    ['Category', r => r.Category],
    ['Action', r => r.ActionTitle],
    ['Details', r => r.Details]
  ]));
  await recordActivity('workspace', 'Exported activity log', `${recordset.length} events`);
  return { saved: true, count: recordset.length, limited: recordset.length === MAX_EXPORT_ROWS };
});

// Pages may only write their own action types; auth/oauth entries come from the main process.
const PAGE_LOG_CATEGORIES = new Set(['pipeline', 'clickup', 'slack', 'gmail', 'linkedin', 'workspace']);
handle('log-activity', async ({ category, title, details }) => {
  requireUser();
  if (!PAGE_LOG_CATEGORIES.has(category)) throw new Error('Unsupported activity category.');
  await recordActivity(category, String(title || '').trim() || 'Activity', details);
  return { logged: true };
});
