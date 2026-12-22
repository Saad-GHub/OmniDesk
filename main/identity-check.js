// Checks a candidate's email and LinkedIn link, so the people OmniDesk adds to ClickUp and Slack
// are the right ones. ClickUp and Slack find a person only by email, so the email matters most.
//
// What can be checked honestly:
//   - the address is written correctly, and its domain exists and takes email (DNS MX record);
//   - whether that email is already a member of your Slack workspace or ClickUp Workspace, and
//     whether you have emailed with it in Gmail.
// A mail server never confirms that one mailbox exists, and LinkedIn blocks automatic profile
// checks, so a LinkedIn link is checked for its shape and the admin confirms the person by eye.
const dns = require('dns').promises;
const { apiJson } = require('./api');
const { handle, requireUser } = require('./ipc');
const { userAccounts, accessToken } = require('./accounts');
const { findSlackUser } = require('./slack');
const { checkEmailText, checkLinkedInText } = require('../identity');

const withTimeout = (promise, ms) => Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(Object.assign(new Error('timeout'), { code: 'ETIMEOUT' })), ms))]);

/**
 * Does the domain take email? 'yes', 'no', 'exists' (the domain is real but its mail records could
 * not be read), or 'unknown' when no lookup worked. Direct DNS queries can be blocked by a firewall
 * or VPN, so the Windows resolver is the fallback.
 */
async function domainTakesMail(domain) {
  const answer = await mailRecords(domain);
  if (answer !== 'unknown') return answer;
  try {
    await withTimeout(dns.lookup(domain), 5000);
    return 'exists';
  } catch (error) {
    return error.code === 'ENOTFOUND' ? 'no' : 'unknown';
  }
}

async function mailRecords(domain) {
  try {
    const records = await withTimeout(dns.resolveMx(domain), 5000);
    if (records.some(r => r.exchange && r.exchange !== '.')) return 'yes';
    return 'no'; // a "null MX" says the domain never takes email
  } catch (error) {
    if (error.code === 'ENOTFOUND') return 'no';
    if (error.code === 'ENODATA') {
      // No MX record: mail then goes to the domain's own address, if it has one.
      try { await withTimeout(dns.resolve4(domain), 4000); return 'yes'; } catch (inner) { return inner.code === 'ENOTFOUND' || inner.code === 'ENODATA' ? 'no' : 'unknown'; }
    }
    return 'unknown';
  }
}

async function inSlack(email) {
  const user = await findSlackUser(await accessToken('slack'), { email });
  return user ? user.name : '';
}

async function inClickUp(email) {
  const { teams = [] } = await apiJson('https://api.clickup.com/api/v2/team', await accessToken('clickup'));
  return teams.filter(t => (t.members || []).some(m => String(m.user?.email || '').toLowerCase() === email)).map(t => t.name);
}

async function inGmail(email) {
  const q = encodeURIComponent(`from:${email} OR to:${email}`);
  const data = await apiJson(`https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=1&q=${q}`, await accessToken('gmail'));
  return (data.messages || []).length > 0;
}

async function checkEmail(input) {
  const text = checkEmailText(input);
  if (!text.email || text.suggestion || text.problem) return { level: 'bad', ...text };
  const result = { level: 'ok', email: text.email, notes: [], found: {} };
  const accounts = userAccounts();
  const look = async (key, connected, work) => {
    if (!connected) return;
    try { result.found[key] = await withTimeout(work(), 8000); } catch { /* not checkable now; other checks still count */ }
  };
  const [mail] = await Promise.all([
    domainTakesMail(text.domain),
    look('slack', accounts.slack, () => inSlack(text.email)),
    look('clickup', accounts.clickup, () => inClickUp(text.email)),
    look('gmail', accounts.gmail, () => inGmail(text.email))
  ]);
  if (mail === 'no') return { level: 'bad', email: text.email, problem: `"${text.domain}" does not exist or does not take email. Check the address with the candidate.` };
  if (mail === 'unknown') { result.level = 'warn'; result.notes.push('Could not check the email domain (no internet?).'); } else if (mail === 'exists') result.notes.push(`${text.domain} is a real domain.`); else result.notes.push(`${text.domain} takes email.`);
  if (result.found.slack) result.notes.push(`In your Slack as ${result.found.slack}.`);
  if (result.found.clickup?.length) result.notes.push(`In ClickUp: ${result.found.clickup.join(', ')}.`);
  if (result.found.gmail) result.notes.push('You have emailed with this address before.');
  return result;
}

function checkLinkedIn(input) {
  const text = checkLinkedInText(input);
  return text.problem ? { level: 'bad', problem: text.problem } : { level: 'ok', url: text.url, slug: text.slug };
}

handle('check-candidate', async ({ email, linkedin } = {}) => {
  requireUser();
  const out = {};
  if (email !== undefined) out.email = await checkEmail(email);
  if (linkedin !== undefined) out.linkedin = checkLinkedIn(linkedin);
  return out;
});

module.exports = { checkEmail, checkLinkedIn };
