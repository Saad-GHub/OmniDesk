// The three roles and what each may do. The main process checks these on every guarded action
// (main/ipc.js requirePermission), and the page uses the same list to show or hide controls.
// Pure data and functions only, so this is unit-testable.

const ROLES = ['Admin', 'Manager', 'Employee'];

const ROLE_INFO = {
  Admin: 'Runs OmniDesk: manages the team and roles, sees everyone\'s activity, and can do everything else.',
  Manager: 'Hires and runs projects: candidates, interviews, the hire steps, ClickUp lists, Slack channels.',
  Employee: 'Does the work: their tasks, Slack, Gmail and join requests. No hiring and no team settings.'
};

// permission → roles that have it
const PERMISSIONS = {
  'team.manage': ['Admin'], // roles, turn accounts on/off, reset passwords
  'team.view': ['Admin', 'Manager'], // see the whole team list
  'audit.all': ['Admin'], // everyone's activity, not only your own
  'hiring.run': ['Admin', 'Manager'], // the Hire someone steps
  'candidates.manage': ['Admin', 'Manager'], // candidates, jobs board, interviews, resumes
  'onboarding.edit': ['Admin', 'Manager'], // the new hires checklist template
  'clickup.space.create': ['Admin'],
  'clickup.list.create': ['Admin', 'Manager'],
  'clickup.task.delete': ['Admin', 'Manager'],
  'slack.channel.create': ['Admin', 'Manager']
};

const normalRole = role => (ROLES.includes(role) ? role : 'Employee');
const can = (role, permission) => Boolean(PERMISSIONS[permission]?.includes(normalRole(role)));
const permissionsOf = role => Object.keys(PERMISSIONS).filter(p => can(role, p));

module.exports = { ROLES, ROLE_INFO, PERMISSIONS, normalRole, can, permissionsOf };
