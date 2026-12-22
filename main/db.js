// SQL Server connection, table upgrades and the activity log.
const sql = require('mssql');
const state = require('./state');
const migrations = require('./migrations');

// Values come from .env (see .env.example).
const dbConfig = {
  user: process.env.DB_USER || 'sa',
  password: process.env.DB_PASSWORD || '',
  server: process.env.DB_SERVER || 'localhost',
  database: process.env.DB_NAME || 'OmniDeskDB',
  options: {
    encrypt: process.env.DB_ENCRYPT === 'true',
    trustServerCertificate: process.env.DB_TRUST_SERVER_CERTIFICATE !== 'false',
    // Dates are written with GETDATE() (local time), so read them back as local too.
    useUTC: false
  }
};
if (process.env.DB_PORT) dbConfig.port = Number(process.env.DB_PORT);
if (!process.env.DB_PASSWORD) console.warn('DB_PASSWORD is not set in .env: SQL Server login will likely fail.');

const DB_DOWN = 'Cannot reach the OmniDesk database. Check that SQL Server is running and .env is correct.';
let ready = null;

// Activity logs older than this are removed when OmniDesk connects (LOG_RETENTION_DAYS, 0 = keep all).
const LOG_RETENTION_DAYS = Math.max(0, Number.parseInt(process.env.LOG_RETENTION_DAYS ?? '365', 10) || 0);
if (process.env.DB_USER === 'sa') console.warn('DB_USER is "sa". Use a login with access to the OmniDesk database only (see setup-db-user.sql).');

/** Old logs and finished sign-in locks go; a failure here never stops the app. */
async function cleanUp() {
  try {
    if (LOG_RETENTION_DAYS) {
      await new sql.Request().input('days', sql.Int, LOG_RETENTION_DAYS)
        .query('DELETE FROM ActivityLogs WHERE CreatedAt < DATEADD(day, -@days, GETDATE())');
    }
    await sql.query('DELETE FROM LoginLimits WHERE UpdatedAt < DATEADD(day, -1, GETDATE())');
  } catch (error) {
    console.error('Database clean-up skipped:', error.message);
  }
}

/** Connects once and upgrades the tables. A failed attempt is retried on the next call. */
function connectDB() {
  ready = ready || (async () => {
    try {
      await sql.connect(dbConfig);
      for (const statement of migrations) await sql.query(statement);
      await cleanUp();
      console.log('Microsoft SQL Server connected');
      return true;
    } catch (error) {
      console.error('Database connection failed:', error.message);
      return false;
    }
  })().then(ok => {
    if (!ok) ready = null;
    return ok;
  });
  return ready;
}

function bind(request, params) {
  for (const [name, [type, value]] of Object.entries(params)) request.input(name, type, value);
  return request;
}

/** query('SELECT ... WHERE UserID = @id', { id: [sql.Int, 5] }) */
async function query(text, params = {}) {
  if (!(await connectDB())) throw new Error(DB_DOWN);
  return bind(new sql.Request(), params).query(text);
}

async function transaction(work) {
  if (!(await connectDB())) throw new Error(DB_DOWN);
  const tx = new sql.Transaction();
  await tx.begin();
  try {
    const result = await work((text, params = {}) => bind(new sql.Request(tx), params).query(text));
    await tx.commit();
    return result;
  } catch (error) {
    await tx.rollback().catch(() => {});
    throw error;
  }
}

async function recordActivity(category, title, details = '', user = state.currentUser) {
  try {
    await query('INSERT INTO ActivityLogs (UserID, Username, Category, ActionTitle, Details) VALUES (@userId, @username, @category, @title, @details)', {
      userId: [sql.Int, user?.id || null],
      username: [sql.VarChar, user?.username || 'system'],
      category: [sql.VarChar, String(category).slice(0, 30)],
      title: [sql.NVarChar, String(title).slice(0, 150)],
      details: [sql.NVarChar, String(details || '').slice(0, 500)]
    });
  } catch (error) {
    // Logging must not break the action itself.
    console.error('Activity log write failed:', error.message);
  }
}

module.exports = { sql, DB_DOWN, connectDB, query, transaction, recordActivity };
