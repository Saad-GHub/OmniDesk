# OmniDesk

OmniDesk is a Windows desktop workspace built with **Electron** that brings connected **Gmail**, **Slack**, **LinkedIn**, and **ClickUp** accounts into a single interface. It is designed for viewing workspace activity, managing team/audit logs, and coordinating a lightweight hiring and onboarding workflow.

> **Note:** This repository is a local semester project/demo, not a hosted multi-user service. Provider integrations require configuring your own OAuth developer apps in `.env`, and each user authorizes their own accounts locally.

**Current version: 2.0.0** · [Download the installer](https://github.com/Saad-GHub/OmniDesk/releases/latest) · [Website](https://omnidesk-website.vercel.app) · [Setup manual (PDF)](docs/OmniDesk-Setup-Manual.pdf)

---

## What's New in 2.0

- **Three roles:** Admin, Manager and Employee, checked in the main process on every guarded action. Home changes with the role.
- **Shared team data:** candidates, new hires, jobs and the onboarding checklist live in SQL Server, so every Admin and Manager sees the same data on any PC.
- **LinkedIn for everyone:** each person sees their own LinkedIn chats, notifications and mails (read from LinkedIn's emails in their Gmail), plus a profile card with quick links.
- **Hire someone wizard:** four steps with email and LinkedIn checks before anything runs.
- **Sign-in locks survive a restart** (kept in the database), and old activity logs are cleaned up after `LOG_RETENTION_DAYS`.
- **Search and Ctrl+K:** the top search finds people, candidates, jobs, tasks and channels; Ctrl+K runs commands (new task, new email, theme, sync…) with arrow keys.
- **Interface pass:** equal-height cards, sentence-case labels, one time format ("2h ago"), required fields marked, a list editor for the onboarding checklist, a ClickUp task search, a calmer workload chart, better light-theme contrast and a top bar that fits narrow windows.

---

## Install (for users)

1. Install **Microsoft SQL Server** (Express is enough) and run [`setup-db-user.sql`](setup-db-user.sql) in SSMS, after changing the password in it. It creates the `OmniDeskDB` database and a login for OmniDesk.
2. Download **`OmniDesk-Setup-2.0.0.exe`** (the number is the version) from the [latest release](https://github.com/Saad-GHub/OmniDesk/releases/latest) and run it. Windows SmartScreen may warn because the installer is not code-signed: click **More info → Run anyway**.
3. Put your settings file at `%APPDATA%\OmniDesk\.env` (start from [`.env.example`](.env.example)).
4. Open OmniDesk. The **first account you create becomes the Admin**.

The [setup manual](docs/OmniDesk-Setup-Manual.pdf) walks through every step with screenshots, from installing SQL Server to connecting Gmail, Slack, LinkedIn and ClickUp.

---

## Tech Stack & Dependencies

Declared in [`package.json`](package.json):

- **Electron (`^45.8.2`)** — Desktop application shell (`BrowserWindow`, `ipcMain`/`ipcRenderer`, `safeStorage`, `shell`)
- **mssql (`^12.7.2`)** — Microsoft SQL Server client for local user authentication, team listing, and activity logging
- **Lucide (`^1.84.0`)** — UI icon library
- **bcryptjs, electron-updater, qrcode** — password hashes, updates from GitHub Releases, two-step QR codes
- **Node.js built-ins** — `crypto` (PKCE & OAuth state generation), `http` (temporary local OAuth callback servers), `fs`, `path`
- **HTML / CSS / Vanilla JavaScript** — Frontend UI (`login.html`, `index.html`, `styles.css`, `renderer.js`)

---

## How the Project Works

1. **Startup ([`main.js`](main.js)):** loads `.env`, opens the login window, connects to SQL Server and adds any missing table or column ([`main/migrations.js`](main/migrations.js)).
2. **Sign-in ([`login.html`](login.html) ↔ [`main/auth-ipc.js`](main/auth-ipc.js)):** checks the `Users` table, then asks for a two-step code or a new password if the account needs one.
3. **Workspace ([`index.html`](index.html)):** the pages in [`renderer/`](renderer) and [`views/`](views) draw the tabs. They have no Node access; everything goes through the channels allowed in [`preload.js`](preload.js) to the handlers in [`main/`](main).
4. **Connected accounts ([`main/oauth.js`](main/oauth.js), [`main/accounts.js`](main/accounts.js)):** OAuth with `state` checks (and PKCE where supported). Tokens are encrypted with Windows and saved per OmniDesk user.
5. **Sync ([`renderer/sync.js`](renderer/sync.js)):** saved data appears at once, then each account refreshes in the background every 5, 15 or 30 minutes. The chips on Home show when each one last synced and any problem.

---

## Security Model

- Pages run with `contextIsolation`, `sandbox` and no Node integration. They reach the main process only through the allow-listed channels in `preload.js`.
- Every IPC handler checks that the call comes from OmniDesk's own `login.html` / `index.html` in the main window. Navigation to other sites and new windows are blocked.
- Three roles, set in `roles.js` and enforced in the main process on every guarded action (the page only hides what a role cannot use):

  | | Admin | Manager | Employee |
  |---|:-:|:-:|:-:|
  | Change roles, turn accounts off, reset passwords | ✓ | | |
  | See everyone's activity log | ✓ | own | own |
  | See the whole team list | ✓ | ✓ | own row |
  | Candidates, jobs board, interviews, resumes, Hire someone | ✓ | ✓ | |
  | Edit the onboarding checklist | ✓ | ✓ | |
  | Create ClickUp Spaces | ✓ | | |
  | Create ClickUp lists, delete tasks, create Slack channels | ✓ | ✓ | |
  | Tasks, Slack chat, Gmail, join requests | ✓ | ✓ | ✓ |
  | LinkedIn chats, notifications and mails; company's open jobs (to share) | ✓ | ✓ | ✓ |

  Home changes with the role: Admins and Managers see hiring, new hires and interviews; Employees see their tasks, channels, LinkedIn chats and invitations, and activity.

  Everyone's LinkedIn page shows their own LinkedIn chats, notifications (invitations, mentions and comments, profile views, job alerts, news) and all LinkedIn mails, read from LinkedIn's emails in their own Gmail, plus a profile card with quick links into LinkedIn. LinkedIn does not let other apps read messages or notifications directly, so replies are sent on LinkedIn itself.
- An admin's change of role, a turned-off account or a changed password takes effect within about 30 seconds, also in a session that is already open.
- Two-step verification uses standard authenticator apps (TOTP). Each code works once. The secret is stored in the `Users` table, so protect access to the database.
- Recovery codes are shown once, stored as a hash and replaced after use.
- The hiring pipeline shows every step before it runs, and invites somebody to ClickUp only if you tick that box.
- Sign-in locks a username after 5 failed attempts (30s, doubling up to 15 min). The lock is kept in SQL Server (`LoginLimits`), so a restart does not reset it. Failed attempts are written to the audit log.
- "Keep me signed in" lasts 14 days and stops working as soon as the password changes.
- Disconnecting Gmail, Slack or LinkedIn also revokes the token at the provider. ClickUp has no revoke API, so OmniDesk offers to open ClickUp's settings to remove it there.

---

## Features

- **Accounts:** sign-up, sign-in, "Keep me signed in", recovery code for a forgotten password, two-step verification.
- **Admin panel:** change roles (Admin, Manager, Employee), turn accounts off and on, reset passwords. There is always at least one active admin.
- **Activity log:** search, category, person and date filters, pages, CSV export.
- **Candidates:** Kanban board, rating, dated notes, resume, interviews with reminders. An interview can go straight into your Google Calendar, with the candidate invited by email and an optional Google Meet link; cancelling it cancels the event. Stored in SQL Server.
- **Hiring pipeline:** four steps: the candidate (email and LinkedIn profile required and checked), the ClickUp task they were hired for (searchable), the Slack channel (the one used with that task before is suggested) and an optional welcome email, then a review. Confirming adds them to the task and channel, optional ClickUp invite and checklist, and records the hire on their candidate profile. Each step reports its own result.
- **Email and LinkedIn checks:** the email's spelling (with "did you mean" for common typos), throwaway inboxes, whether its domain takes email, and whether it is already in your Slack, ClickUp or Gmail. A LinkedIn link must be a personal `linkedin.com/in/...` profile; LinkedIn does not let apps look profiles up, so the admin opens it once and ticks "right person". A new hire who is not in Slack yet is emailed your Slack invite link (`SLACK_INVITE_LINK`), and added to their channel by the next Slack sync after they join.
- **Onboarding checklist:** one editable template, and each new hire's own list on Home.
- **Gmail:** inbox with filters, reading (marks as read), mark unread, archive, attachments saved where you choose, replies, new emails and drafts; turn a message into a candidate or a task.
- **ClickUp:** every workspace, space, folder and list; create tasks in a real list (or a new list, and if needed a new Space, made right from the New task dialog) with members, edit or delete a task, subtasks and checklists, add or remove a task's members, change status, comment. **Join task:** paste a task link or ID to become one of its assignees; for a task you cannot open, send a join request.
- **Slack:** channels with their real members, chat with threads, reactions and files, direct messages from the members list, leave a channel, create public or private channels, and join a public channel from its name or a pasted Slack link (needs `channels:write`). For a private channel, send a join request. New requests and answers show as notifications.
- **Join requests:** Slack and ClickUp have no API to ask for access, so OmniDesk keeps these requests in the company database. Anyone in OmniDesk who is in that channel, or can open that task, sees the request on the Slack or ClickUp page and approves or declines it; OmniDesk then adds the person with the approver's own account (Slack invite needs `groups:write` for private channels).
- **LinkedIn:** sign-in profile with quick links, plus chats, notifications, mails and applicants read from LinkedIn's emails in Gmail. LinkedIn offers no public API for applicants or messages.
- **Home:** a card per app, items that need attention, your own tasks and channels, hires per month, tasks created and completed per week, sync status and upcoming interviews.
- **Search and commands:** the top search finds people, candidates, jobs, tasks and channels. **Ctrl+K** opens a command list (pages, new task, new email, new channel, sync, theme, sign out).
- **Updates:** the installed app downloads new versions from GitHub Releases and installs them when it closes.

> **Note on UI data:** Some screens include local workspace/demo state so the UI remains interactive even when providers are not connected. Seeing data on screen does not by itself mean a live API is connected.

---

## Project Structure

| Path | Purpose |
| --- | --- |
| [`main.js`](main.js) | Starts Electron, the window and the database |
| [`main/`](main) | Main process, one file per job: `db`, `migrations`, `session`, `ipc` (guards), `auth-ipc`, `admin`, `audit`, `workspace`, `oauth`, `accounts`, `gmail`, `clickup`, `slack`, `pipeline`, `files`, `updater` |
| [`renderer.js`](renderer.js) | Starts the workspace page: navigation, theme, dialogs |
| [`renderer/`](renderer) | Shared page state (`app`), sync, accounts, home, hiring, team, security and the lists on each tab |
| [`views/`](views) | Candidate window, Kanban boards, charts, chat, Gmail |
| [`index.html`](index.html), [`login.html`](login.html), [`login.js`](login.js), [`styles.css`](styles.css) | Pages and styles |
| [`preload.js`](preload.js), [`module-loader.js`](module-loader.js) | The only bridge between pages and the main process; small module loader for sandboxed pages |
| [`auth.js`](auth.js), [`validation.js`](validation.js), [`security.js`](security.js), [`totp.js`](totp.js) | Passwords, input rules, lockout and sessions, two-step codes |
| [`mime.js`](mime.js), [`csv.js`](csv.js), [`candidate-store.js`](candidate-store.js), [`linkedin-email.js`](linkedin-email.js) | Email building and reading, CSV, candidate rows, LinkedIn alert emails |
| [`motion.js`](motion.js), [`toast.js`](toast.js) | Animations (respect "Reduce motion") and messages |
| [`schema.sql`](schema.sql) | The tables of `OmniDeskDB`, for reference. You do not need to run it: OmniDesk creates its tables itself |
| [`roles.js`](roles.js), [`team-store.js`](team-store.js) | Roles and permissions; shared team data in SQL Server |
| [`docs/`](docs) | Setup manual (PDF) |
| [`setup-db-user.sql`](setup-db-user.sql) | Creates the `OmniDeskDB` database and `omnidesk_app`, a SQL login limited to it |
| [`test/`](test), [`.github/workflows/`](.github/workflows) | Tests; GitHub runs them on every push and builds releases from tags |
| [`website/`](website) | Download page (static, deployed separately) |
| [`.env.example`](.env.example), [`OAUTH_SETUP_GUIDE.md`](OAUTH_SETUP_GUIDE.md) | Settings template and provider setup steps |

---

## Prerequisites

- **Windows** with **Node.js** and **npm** installed
- **Microsoft SQL Server** running locally on `localhost` with **SQL Server Authentication** enabled
- **Internet access** for OAuth sign-in and live provider API calls
- **OAuth developer apps** (Client ID / Client Secret) for whichever providers you want to test

---

## Run Locally

1. Open Command Prompt or PowerShell in the project root directory.
2. Install dependencies:

   ```cmd
   npm install
   ```

3. Set up the database:
   - Open [`setup-db-user.sql`](setup-db-user.sql) in SQL Server Management Studio (SSMS), change the password in it and execute it. It creates `OmniDeskDB` and the `omnidesk_app` login, so OmniDesk does not need `sa`. OmniDesk creates the tables itself when it first connects.
   - Set `DB_SERVER`, `DB_NAME`, `DB_USER` and `DB_PASSWORD` in `.env` (see [`.env.example`](.env.example)) to match your local SQL Server instance.
4. Configure OAuth credentials (optional for local UI exploration, required for live provider sync):
   - Copy `.env.example` to `.env` and fill in credentials for the providers you have configured.
   - Leave unused providers blank. Never put personal Gmail/Slack/LinkedIn/ClickUp account passwords in `.env`.
5. Start the app:

   ```cmd
   npm start
   ```

6. Sign in using an account in `OmniDeskDB.dbo.Users` (or create one from the registration tab on the login screen).
   - No default admin ships with OmniDesk. The **first account registered** on an empty database becomes the `Admin`; later accounts are `Employee`. Promote someone with `UPDATE Users SET Role = 'Admin' WHERE Username = '...'`.
7. Open **Settings → Connected Accounts** to link Gmail, Slack, LinkedIn, or ClickUp, then use the provider tabs or **Sync** buttons.

---

## OAuth Configuration

Add provider app credentials to `.env` and restart OmniDesk after any change. Callback URLs must match your provider developer console settings exactly.

| Provider | Environment Variables | Callback URI & Notes |
| --- | --- | --- |
| **Gmail** | `GOOGLE_CLIENT_ID`, optional `GOOGLE_CLIENT_SECRET` | Google OAuth **Desktop app** client; OmniDesk starts a temporary `127.0.0.1` callback on a free port. Enable Gmail API and add test users if the consent screen is in Testing. Also enable the Google Calendar API. Requests `openid`, `email`, `profile`, `gmail.readonly`, `gmail.compose`, `gmail.modify`, `calendar.events`. |
| **Slack** | `SLACK_CLIENT_ID`, optional `SLACK_CLIENT_SECRET`, optional `SLACK_REDIRECT_URI` | `SLACK_REDIRECT_URI`, default `http://localhost:43821/omnidesk/oauth/callback`. Uses Slack OAuth v2 (`users:read`, `users:read.email`) with PKCE S256. Register the exact redirect URL and enable PKCE in your Slack app settings. List further scopes (channels, chat, creating and joining channels) in `SLACK_EXTRA_USER_SCOPES`; see [`.env.example`](.env.example). |
| **LinkedIn** | `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET` | Default: `https://localhost/omnidesk/oauth/callback`. Enable **Sign In with LinkedIn using OpenID Connect** and register the exact callback URL. |
| **ClickUp** | `CLICKUP_CLIENT_ID`, `CLICKUP_CLIENT_SECRET` | Default: `https://localhost/omnidesk/oauth/callback`. Create an OAuth app and register the exact callback URL. |

Expected `.env` structure:

```env
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
SLACK_CLIENT_ID=
SLACK_CLIENT_SECRET=
SLACK_REDIRECT_URI=http://localhost:43821/omnidesk/oauth/callback
LINKEDIN_CLIENT_ID=
LINKEDIN_CLIENT_SECRET=
CLICKUP_CLIENT_ID=
CLICKUP_CLIENT_SECRET=
OAUTH_REDIRECT_URI=https://localhost/omnidesk/oauth/callback
```

---

## Data & Storage

- **SQL Server (`OmniDeskDB`):** `Users`, `ActivityLogs`, `Candidates`, `TeamItems`, `AccessRequests` (join requests) and `LoginLimits`. Older databases are upgraded at startup; nothing is removed from them.
- **Encrypted OAuth Tokens:** Saved per local user in Electron's app data directory and encrypted with Electron `safeStorage` where supported by Windows. Disconnecting a provider deletes the local token (you can also revoke access from the provider's security settings).
- **Shared team data:** Candidates, new hires and their checklists, jobs, the onboarding checklist and the task-to-channel memory are kept in SQL Server (`Candidates` and `TeamItems`), so every Admin and Manager sees the same data on any PC. Changes from teammates appear within a minute or when the window gets focus. Employees load only the open jobs (title, department, link), never candidates or hires.
- **Personal workspace state:** Notifications, settings and the last synced Gmail/Slack/ClickUp data are saved per user in a local file encrypted with Windows secure storage; only the parts that changed are saved. Resumes are copied into the app data folder; theme preference is stored in browser `localStorage`.
- **Sign-in locks** are kept in SQL Server (`LoginLimits`), so restarting OmniDesk does not reset them. Activity logs older than `LOG_RETENTION_DAYS` (default 365) are removed.

---

## Security & Known Limitations

- **Password Storage:** New and changed passwords are stored as bcrypt hashes. Older plaintext rows (such as the old `saad_admin` seed — change that password if your database still has it) still sign in and are upgraded to a hash automatically on first successful login.
- **DB Config:** SQL Server credentials are read from `.env` (`DB_*` variables), not from source code.
- **Content Security Policy:** `login.html` and `index.html` ship a strict CSP (no inline scripts, no remote content in the renderer).
- **Desktop OAuth Secrets:** Client secrets in a local desktop app are extractable; a production multi-user product should handle secret-bearing token exchanges on a backend server.
- **Tests & Tooling:** `npm test`, `npm run lint` (ESLint), `npm run format` (Prettier).
- **Installer:** `npm run dist` builds a Windows NSIS installer into `dist/`. `.env` is deliberately **not** packaged; for an installed copy, place your `.env` in `%APPDATA%\OmniDesk\.env`. The installer is not code-signed, so Windows SmartScreen shows a warning.
- **Releasing:** raise `version` in `package.json`, commit, then push a matching tag (`git tag v2.0.0`, `git push origin v2.0.0`). GitHub builds the installer and publishes it; installed copies update from there. To upload by hand instead, attach `dist/OmniDesk-Setup-<version>.exe`, its `.blockmap` and `dist/latest.yml` to the release (the updater needs `latest.yml`).

---

## Troubleshooting & Developer Notes

- **Slack OAuth Callback / State Mismatch:**
  - Ensure only one OmniDesk instance is running so port `43821` is not conflicted.
  - Confirm PKCE is enabled in Slack app settings and the redirect URL matches `http://localhost:43821/omnidesk/oauth/callback` exactly (no trailing slash).
  - Requests to the callback path with no `state`, `code`, or `error` are ignored; real OAuth callbacks with missing or mismatched `state` are rejected. Do not bypass `state` validation.
- **Secret Hygiene:** Never commit or share `.env`, SQL credentials, client secrets, access/refresh tokens, or full OAuth callback URLs.
