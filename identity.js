// Checks a candidate's email address and LinkedIn profile link before they are saved or hired.
// Pure functions only (no Electron / network) so this is unit-testable; main/identity-check.js
// adds the network checks (mail domain, Slack, ClickUp, Gmail).

const EMAIL = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+)$/i;

// Common misspellings of big mail providers, so "ali@gmial.com" gets a "did you mean" hint.
const TYPOS = {
  'gmial.com': 'gmail.com', 'gmai.com': 'gmail.com', 'gamil.com': 'gmail.com', 'gmail.co': 'gmail.com', 'gmail.con': 'gmail.com',
  'gmal.com': 'gmail.com', 'gnail.com': 'gmail.com', 'gmaill.com': 'gmail.com', 'gmail.cm': 'gmail.com',
  'hotmial.com': 'hotmail.com', 'hotmai.com': 'hotmail.com', 'hotmail.co': 'hotmail.com', 'hotmal.com': 'hotmail.com',
  'outlok.com': 'outlook.com', 'outloo.com': 'outlook.com', 'outlook.co': 'outlook.com',
  'yahooo.com': 'yahoo.com', 'yaho.com': 'yahoo.com', 'yahoo.co': 'yahoo.com', 'yhoo.com': 'yahoo.com',
  'iclod.com': 'icloud.com', 'icloud.co': 'icloud.com'
};

// Throwaway inboxes: fine for sign-ups, not for someone you are hiring.
const DISPOSABLE = new Set([
  'mailinator.com', 'guerrillamail.com', '10minutemail.com', 'tempmail.com', 'temp-mail.org', 'yopmail.com',
  'trashmail.com', 'getnada.com', 'sharklasers.com', 'dispostable.com', 'maildrop.cc', 'fakeinbox.com', 'throwawaymail.com'
]);

/**
 * Looks at the address alone. Returns { email, domain } for a usable address, or { problem }.
 * `suggestion` is a likely correct address when the domain looks misspelled.
 */
function checkEmailText(input) {
  const email = String(input || '').trim().toLowerCase();
  if (!email) return { problem: 'Email is required.' };
  if (email.length > 254) return { problem: 'This email is too long.' };
  const match = EMAIL.exec(email);
  if (!match) return { problem: 'This is not a valid email address.' };
  const [local] = email.split('@');
  if (local.length > 64 || local.startsWith('.') || local.endsWith('.') || local.includes('..')) return { problem: 'This is not a valid email address.' };
  const domain = match[1];
  if (TYPOS[domain]) return { email, domain, suggestion: `${local}@${TYPOS[domain]}`, problem: `"${domain}" looks misspelled. Did you mean ${local}@${TYPOS[domain]}?` };
  if (DISPOSABLE.has(domain)) return { email, domain, problem: 'This is a throwaway email service. Ask the candidate for their real email.' };
  return { email, domain };
}

/**
 * Reads a LinkedIn personal profile link: linkedin.com/in/<name>. Returns { url, slug } with a clean
 * https://www.linkedin.com/in/<name> link, or { problem }. Company pages, jobs and posts are not profiles.
 */
function checkLinkedInText(input) {
  let text = String(input || '').trim();
  if (!text) return { problem: 'LinkedIn profile link is required.' };
  if (!/^https?:\/\//i.test(text)) text = `https://${text.replace(/^\/+/, '')}`;
  let url;
  try { url = new URL(text); } catch { return { problem: 'This is not a valid link.' }; }
  const host = url.hostname.toLowerCase();
  if (!/^([a-z]{2,3}\.)?linkedin\.com$/.test(host) && host !== 'www.linkedin.com') return { problem: 'This is not a LinkedIn link. It should look like linkedin.com/in/their-name.' };
  const parts = url.pathname.split('/').filter(Boolean);
  if (parts[0] !== 'in' || !parts[1]) {
    const kind = { company: 'a company page', jobs: 'a job post', posts: 'a post', feed: 'a feed link', school: 'a school page', pub: 'an old profile link' }[parts[0]];
    return { problem: kind ? `This is ${kind}, not a person's profile. Use the link that looks like linkedin.com/in/their-name.` : 'Use the profile link that looks like linkedin.com/in/their-name.' };
  }
  let slug;
  try { slug = decodeURIComponent(parts[1]); } catch { return { problem: 'This LinkedIn link is broken.' }; }
  if (slug.length < 3 || slug.length > 100 || !/^[\p{L}\p{N}-]+$/u.test(slug) || /^-|-$/.test(slug)) return { problem: 'This LinkedIn profile name is not valid.' };
  return { url: `https://www.linkedin.com/in/${encodeURIComponent(slug)}`, slug: slug.toLowerCase() };
}

module.exports = { checkEmailText, checkLinkedInText };
