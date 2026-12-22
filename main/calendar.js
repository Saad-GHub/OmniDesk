// Google Calendar: interview events with the candidate as a guest, so Google emails them the invite.
// Uses the Google account connected for Gmail (needs the calendar.events permission).
const crypto = require('crypto');
const { apiJson, jsonBody } = require('./api');
const { recordActivity } = require('./db');
const { handle, requirePermission } = require('./ipc');
const { accessToken } = require('./accounts');

const API = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';
const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const scopeProblem = error => error.status === 403 && /scope|permission|insufficient/i.test(error.message);

/** Google's own event page, on a host OmniDesk is allowed to open. */
const eventLink = htmlLink => {
  try {
    const eid = new URL(htmlLink).searchParams.get('eid');
    return eid ? `https://calendar.google.com/calendar/event?eid=${encodeURIComponent(eid)}` : '';
  } catch { return ''; }
};

handle('calendar-create-event', async ({ title, start, durationMin, description, location, attendees, meet }) => {
  await requirePermission('candidates.manage');
  const startsAt = new Date(start);
  const minutes = Math.min(Math.max(Number(durationMin) || 30, 5), 480);
  if (Number.isNaN(startsAt.getTime())) throw new Error('Choose a date and time for the event.');
  const guests = [...new Set((Array.isArray(attendees) ? attendees : []).map(e => String(e).trim().toLowerCase()).filter(e => EMAIL.test(e)))].slice(0, 20);
  const token = await accessToken('gmail');
  const body = {
    summary: String(title || 'Interview').slice(0, 200),
    description: String(description || '').slice(0, 4000),
    location: String(location || '').slice(0, 400),
    start: { dateTime: startsAt.toISOString() },
    end: { dateTime: new Date(startsAt.getTime() + minutes * 60000).toISOString() },
    attendees: guests.map(email => ({ email })),
    reminders: { useDefault: true },
    ...(meet ? { conferenceData: { createRequest: { requestId: crypto.randomUUID(), conferenceSolutionKey: { type: 'hangoutsMeet' } } } } : {})
  };
  let event;
  try {
    event = await apiJson(`${API}?sendUpdates=all&conferenceDataVersion=1`, token, jsonBody('POST', body));
  } catch (error) {
    if (scopeProblem(error)) return { missingScope: 'calendar.events' };
    throw error;
  }
  const meetLink = event.hangoutLink || event.conferenceData?.entryPoints?.find(p => p.entryPointType === 'video')?.uri || '';
  await recordActivity('linkedin', 'Added interview to Google Calendar', `${body.summary}${guests.length ? ` · invite sent to ${guests.join(', ')}` : ''}`);
  return { eventId: event.id, link: eventLink(event.htmlLink), meetLink, invited: guests };
});

handle('calendar-cancel-event', async ({ eventId }) => {
  await requirePermission('candidates.manage');
  if (!/^[a-z0-9_-]{5,1024}$/i.test(String(eventId || ''))) throw new Error('This calendar event is not valid.');
  const token = await accessToken('gmail');
  try {
    await apiJson(`${API}/${encodeURIComponent(eventId)}?sendUpdates=all`, token, { method: 'DELETE' });
  } catch (error) {
    if (scopeProblem(error)) return { missingScope: 'calendar.events' };
    if (error.status !== 410 && error.status !== 404) throw error; // already gone
  }
  await recordActivity('linkedin', 'Cancelled Google Calendar event', eventId);
  return { cancelled: true };
});
