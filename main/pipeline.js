// Hiring pipeline. `preview` only reads and says what would happen; `execute` builds the same
// plan again and carries it out, so nothing runs that the preview did not list.
const { apiJson, jsonBody, plainError } = require('./api');
const { recordActivity } = require('./db');
const { handle, requirePermission } = require('./ipc');
const { userAccounts, accessToken } = require('./accounts');
const { findSlackUser } = require('./slack');
const { buildMessage, toGmailRaw } = require('../mime');
const { checkEmailText, checkLinkedInText } = require('../identity');

// Slack lets only Enterprise Grid invite people by API. Other plans use a shareable invite link,
// which a Slack admin makes (Slack: Invite people → Copy invite link) and puts in .env.
const slackInviteLink = () => {
  const link = String(process.env.SLACK_INVITE_LINK || '').trim();
  try { return /(^|\.)slack\.com$/i.test(new URL(link).hostname) ? link : ''; } catch { return ''; }
};

const CLICKUP = 'https://api.clickup.com/api/v2';
const SLACK = 'https://slack.com/api';
const clean = (value, max) => String(value || '').trim().slice(0, max);
const enc = value => encodeURIComponent(String(value));

function readRequest(payload) {
  const request = {
    name: clean(payload.candidateName, 100),
    email: clean(payload.candidateEmail, 254).toLowerCase(),
    linkedin: clean(payload.candidateLinkedIn, 300),
    role: clean(payload.candidateRole, 100),
    targetId: clean(payload.clickupTargetId, 100),
    teamId: clean(payload.clickupTeamId, 60),
    channelId: payload.addToSlack ? clean(payload.slackChannelId, 100) : '',
    inviteToClickUp: payload.inviteToClickUp === true,
    announce: payload.announceInSlack !== false,
    welcome: payload.welcomeEmail === true,
    welcomeNote: clean(payload.welcomeNote, 1000),
    checklist: (Array.isArray(payload.checklist) ? payload.checklist : []).map(item => clean(item, 200)).filter(Boolean).slice(0, 50)
  };
  if (!request.name) throw new Error('Candidate name is required.');
  // ClickUp and Slack find people by email, so a hire needs a real one, and a LinkedIn profile.
  const email = checkEmailText(request.email);
  if (!email.email || email.problem) throw new Error(email.problem || 'Candidate email is required.');
  const linkedin = checkLinkedInText(request.linkedin);
  if (linkedin.problem) throw new Error(linkedin.problem);
  request.linkedin = linkedin.url;
  return request;
}

async function planClickUp(request, connected) {
  const plan = { kind: 'skip', steps: [] };
  const say = (kind, text) => plan.steps.push({ app: 'clickup', kind, text });
  if (!connected) { say('skip', 'ClickUp is not connected, so nothing is changed there.'); return plan; }
  if (!request.targetId.startsWith('cu-')) { say('skip', 'The chosen project exists only in OmniDesk, so ClickUp is not changed.'); return plan; }

  const token = await accessToken('clickup');
  const { teams = [] } = await apiJson(`${CLICKUP}/team`, token);
  let teamId = request.teamId;
  if (request.targetId.startsWith('cu-list-')) {
    plan.kind = 'list';
    plan.rawId = request.targetId.slice('cu-list-'.length);
    plan.title = (await apiJson(`${CLICKUP}/list/${enc(plan.rawId)}`, token)).name;
  } else {
    plan.kind = 'task';
    plan.rawId = request.targetId.slice(3);
    const task = await apiJson(`${CLICKUP}/task/${enc(plan.rawId)}`, token);
    plan.title = task.name;
    teamId = task.team_id || teamId;
  }

  // The invite must go to the workspace that owns the project, never simply "the first one".
  const team = teams.find(t => String(t.id) === String(teamId)) || (teams.length === 1 ? teams[0] : null);
  const member = request.email && team?.members?.find(m => m.user?.email?.toLowerCase() === request.email.toLowerCase());
  plan.team = team && { id: team.id, name: team.name };
  plan.userId = member?.user?.id || null;
  plan.canInvite = Boolean(team && request.email && !member);
  plan.invite = plan.canInvite && request.inviteToClickUp;

  if (plan.invite) say('invite', `Invite ${request.email} to the "${team.name}" ClickUp workspace (ClickUp sends them an email and it may use a paid seat).`);
  if (plan.kind === 'list') say('do', `Create the task "Onboard ${request.name} (${request.role})" in "${plan.title}".`);
  if (plan.userId) say('do', `Assign ${member.user.username || request.email} to ${plan.kind === 'list' ? 'that task' : `"${plan.title}"`}.`);
  else if (!plan.invite) say('warn', request.email ? `${request.email} is not in ${team ? `"${team.name}"` : 'the ClickUp workspace'}, so the task stays unassigned.` : 'No email was given, so nobody can be assigned in ClickUp.');
  if (plan.kind === 'task') say('do', `Add a comment about the hire to "${plan.title}".`);
  if (request.checklist.length) say('do', `Add the onboarding checklist (${request.checklist.length} items) to the ClickUp task.`);
  return plan;
}

function planWelcome(request, gmailConnected, slack) {
  const steps = [];
  if (!request.welcome) return { send: false, steps };
  if (!gmailConnected) return { send: false, steps: [{ app: 'gmail', kind: 'warn', text: 'Gmail is not connected, so no welcome email is sent.' }] };
  const extra = slack.emailInvite ? ', with your Slack invite link' : '';
  steps.push({ app: 'gmail', kind: 'do', text: `Email ${request.email} a welcome note about their task${slack.channelName ? ` and ${slack.channelName}` : ''}${extra}.` });
  return { send: true, steps };
}

async function planSlack(request, connected, gmailConnected) {
  const plan = { active: false, steps: [] };
  const say = (kind, text) => plan.steps.push({ app: 'slack', kind, text });
  if (!request.channelId) { say('skip', 'Slack is not part of this hire.'); return plan; }
  if (!connected) { say('skip', 'Slack is not connected, so nothing is changed there.'); return plan; }
  if (!request.channelId.startsWith('sl-')) { say('skip', 'The chosen channel exists only in OmniDesk, so Slack is not changed.'); return plan; }

  const token = await accessToken('slack');
  plan.active = true;
  plan.rawId = request.channelId.slice(3);
  const { channel } = await apiJson(`${SLACK}/conversations.info?channel=${enc(plan.rawId)}`, token);
  plan.channelName = `#${channel.name}`;
  plan.user = await findSlackUser(token, request);
  if (plan.user) say('do', `Add ${plan.user.name} to ${plan.channelName}${plan.user.matchedBy === 'name' ? ' (matched by name, please check it is the right person)' : ''}.`);
  else {
    // Not in Slack yet: OmniDesk can email the invite link, and adds them to the channel on a later sync.
    plan.waiting = { channelId: request.channelId, channelName: plan.channelName };
    if (request.email && gmailConnected && slackInviteLink()) {
      plan.emailInvite = true;
      say('do', request.welcome
        ? `${request.email} is not in your Slack yet: the welcome email carries your Slack invite link. When they join Slack, OmniDesk adds them to ${plan.channelName} by itself.`
        : `Email ${request.email} your Slack invite link from Gmail. When they join Slack, OmniDesk adds them to ${plan.channelName} by itself.`);
    } else {
      const why = !request.email ? 'there is no email for them' : !gmailConnected ? 'Gmail is not connected' : 'SLACK_INVITE_LINK is not set in .env';
      say('warn', `${request.email || request.name} is not in your Slack workspace yet, and OmniDesk cannot email the invite because ${why}. Invite them in Slack; once they join, OmniDesk adds them to ${plan.channelName} by itself.`);
    }
  }
  if (request.announce) say('do', `Post a message about the hire in ${plan.channelName}.`);
  return plan;
}

async function buildPlan(payload) {
  const request = readRequest(payload);
  const accounts = userAccounts();
  const attempt = async (app, work) => {
    try { return await work(); } catch (error) {
      return { failed: true, steps: [{ app, kind: 'error', text: `Could not check ${app === 'clickup' ? 'ClickUp' : 'Slack'}: ${plainError(error.message)}` }] };
    }
  };
  const [clickup, slack] = await Promise.all([
    attempt('clickup', () => planClickUp(request, Boolean(accounts.clickup))),
    attempt('slack', () => planSlack(request, Boolean(accounts.slack), Boolean(accounts.gmail)))
  ]);
  const welcome = planWelcome(request, Boolean(accounts.gmail), slack);
  return { request, clickup, slack, welcome };
}

handle('preview-hiring-pipeline', async payload => {
  await requirePermission('hiring.run');
  const { clickup, slack, welcome } = await buildPlan(payload);
  return { steps: [...clickup.steps, ...slack.steps, ...welcome.steps], canInvite: Boolean(clickup.canInvite), clickupTeam: clickup.team?.name || '' };
});

async function runClickUp(request, plan, step) {
  const token = await accessToken('clickup');
  const result = { assigned: false, taskId: null };
  let userId = plan.userId;
  if (plan.invite) {
    await step('clickup', `Invited ${request.email} to "${plan.team.name}"`, async () => {
      const invited = await apiJson(`${CLICKUP}/team/${enc(plan.team.id)}/user`, token, jsonBody('POST', { email: request.email, admin: false }));
      userId = invited?.user?.id || invited?.team?.members?.find(m => m.user?.email?.toLowerCase() === request.email.toLowerCase())?.user?.id || null;
    });
  }

  if (plan.kind === 'list') {
    await step('clickup', `Created the onboarding task in "${plan.title}"`, async () => {
      const created = await apiJson(`${CLICKUP}/list/${enc(plan.rawId)}/task`, token, jsonBody('POST', {
        name: `Onboard ${request.name} (${request.role})`,
        description: `Hired via OmniDesk Pipeline. Candidate Email: ${request.email || 'N/A'}`,
        assignees: userId ? [userId] : []
      }));
      result.taskId = created.id;
      result.assigned = Boolean(userId);
    });
  } else {
    result.taskId = plan.rawId;
    if (userId) {
      result.assigned = await step('clickup', `Assigned ${request.name} to "${plan.title}"`, () =>
        apiJson(`${CLICKUP}/task/${enc(plan.rawId)}`, token, jsonBody('PUT', { assignees: { add: [userId] } })));
    }
    await step('clickup', `Commented on "${plan.title}"`, () =>
      apiJson(`${CLICKUP}/task/${enc(plan.rawId)}/comment`, token, jsonBody('POST', {
        comment_text: `OmniDesk Pipeline: Hired ${request.name} (${request.role})${request.email ? ` <${request.email}>` : ''}.`
      })));
  }

  if (result.taskId && request.checklist.length) {
    await step('clickup', `Added the onboarding checklist (${request.checklist.length} items)`, async () => {
      const { checklist } = await apiJson(`${CLICKUP}/task/${enc(result.taskId)}/checklist`, token, jsonBody('POST', { name: `Onboarding: ${request.name}` }));
      for (const name of request.checklist) await apiJson(`${CLICKUP}/checklist/${enc(checklist.id)}/checklist_item`, token, jsonBody('POST', { name }));
    });
  }
  return result;
}

async function runSlack(request, plan, step) {
  const token = await accessToken('slack');
  let added = false;
  if (plan.user) {
    added = await step('slack', `Added ${plan.user.name} to ${plan.channelName}`, async () => {
      try {
        await apiJson(`${SLACK}/conversations.invite`, token, jsonBody('POST', { channel: plan.rawId, users: plan.user.id }));
      } catch (error) {
        if (error.message !== 'already_in_channel') throw error;
      }
    });
  }
  if (plan.emailInvite && !request.welcome) {
    await step('gmail', `Emailed the Slack invite link to ${request.email}`, async () => {
      const gmailToken = await accessToken('gmail');
      const body = [
        `Hello ${request.name},`,
        '',
        `Welcome to the team! We use Slack to work together. Please join our Slack workspace with this link:`,
        slackInviteLink(),
        '',
        `Once you have joined, you will be added to ${plan.channelName} for your work as ${request.role || 'part of the team'}.`
      ].join('\n');
      await apiJson('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', gmailToken, jsonBody('POST', {
        raw: toGmailRaw(buildMessage({ to: request.email, subject: 'Join our team on Slack', body }))
      }));
    });
  }
  if (request.announce) {
    await step('slack', `Posted the news in ${plan.channelName}`, () => apiJson(`${SLACK}/chat.postMessage`, token, jsonBody('POST', {
      channel: plan.rawId,
      text: `OmniDesk Pipeline: *${request.name}* (${request.role}) was hired and linked to this project.`
    })));
  }
  return { added };
}

/** The welcome email: their task, their channel, and the Slack invite link when they are not in Slack yet. */
async function sendWelcome(request, clickup, slack, clickupResult) {
  const taskId = clickupResult.taskId || (clickup.kind === 'task' ? clickup.rawId : null);
  const lines = [
    `Hello ${request.name},`,
    '',
    `Welcome to the team! You have joined us as ${request.role || 'a new team member'}.`,
    ''
  ];
  if (clickup.title) {
    lines.push(`Your first work is "${clickup.title}" in ClickUp${clickup.team ? ` (${clickup.team.name})` : ''}.`);
    if (taskId) lines.push(`Open it here: https://app.clickup.com/t/${encodeURIComponent(taskId)}`);
    if (clickup.invite) lines.push('You will also get an email from ClickUp: accept it to see the task.');
    lines.push('');
  }
  if (slack.channelName) {
    if (slack.emailInvite) lines.push(`We talk on Slack. Join our workspace with this link, and you will be added to ${slack.channelName}:`, slackInviteLink(), '');
    else if (slack.user) lines.push(`You have been added to ${slack.channelName} on Slack.`, '');
  }
  if (request.welcomeNote) lines.push(request.welcomeNote, '');
  lines.push('See you soon!');
  const token = await accessToken('gmail');
  await apiJson('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', token, jsonBody('POST', {
    raw: toGmailRaw(buildMessage({ to: request.email, subject: `Welcome to the team, ${request.name}`, body: lines.join('\n') }))
  }));
}

handle('execute-hiring-pipeline', async payload => {
  await requirePermission('hiring.run');
  const { request, clickup, slack, welcome } = await buildPlan(payload);
  const results = [];
  /** Runs one step, records how it went, and lets the remaining steps continue. */
  const step = async (app, text, work) => {
    try {
      await work();
      results.push({ app, ok: true, text });
      return true;
    } catch (error) {
      results.push({ app, ok: false, text: `Not done: ${text}. ${plainError(error.message)}` });
      return false;
    }
  };

  let clickupResult = { assigned: false, taskId: null };
  let slackResult = { added: false };
  if (clickup.failed) results.push({ app: 'clickup', ok: false, text: clickup.steps[0].text });
  else if (clickup.kind !== 'skip') clickupResult = await runClickUp(request, clickup, step);
  if (slack.failed) results.push({ app: 'slack', ok: false, text: slack.steps[0].text });
  else if (slack.active) slackResult = await runSlack(request, slack, step);

  let welcomeSent = false;
  if (welcome.send) {
    welcomeSent = await step('gmail', `Emailed a welcome note to ${request.email}`, () => sendWelcome(request, clickup, slack, clickupResult));
  }

  const failed = results.filter(r => !r.ok).length;
  await recordActivity('pipeline', `Hired ${request.name}`, `${request.role} · ${results.length - failed} steps done${failed ? `, ${failed} failed` : ''}`);
  return {
    steps: results,
    notDone: [...(clickup.steps || []), ...(slack.steps || []), ...welcome.steps].filter(s => s.kind === 'warn').map(s => s.text),
    welcomeSent,
    clickupAssigned: clickupResult.assigned,
    clickupTaskId: clickupResult.taskId ? `cu-${clickupResult.taskId}` : null,
    slackAdded: slackResult.added,
    // Not in Slack yet: the page keeps this and adds them to the channel once they have joined.
    slackWaiting: !slackResult.added && slack.waiting ? { ...slack.waiting, email: request.email, name: request.name } : null
  };
});
