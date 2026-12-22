# OmniDesk

OmniDesk is a Windows desktop workspace built with **Electron** that brings connected **Gmail**, **Slack**, **LinkedIn**, and **ClickUp** accounts into a single interface. It is designed for viewing workspace activity, managing team/audit logs, and coordinating a lightweight hiring and onboarding workflow.

> **Note:** This repository is a local semester project/demo, not a hosted multi-user service. Provider integrations require configuring your own OAuth developer apps in `.env`, and each user authorizes their own accounts locally.

---

## Tech Stack & Dependencies

Declared in [`package.json`](package.json):

- **Electron (`^45.4.1`)** — Desktop application shell (`BrowserWindow`, `ipcMain`/`ipcRenderer`, `safeStorage`, `shell`)
- **mssql (`^12.7.2`)** — Microsoft SQL Server client for local user authentication, team listing, and activity logging
- **Lucide (`^1.84.0`)** — UI icon library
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
- Roles are enforced in the main process: only an `Admin` can run the hiring pipeline or see every user's team row and audit log. Employees see only their own.
- An admin's change of role, a turned-off account or a changed password takes effect within about 30 seconds, also in a session that is already open.
- Two-step verification uses standard authenticator apps (TOTP). Each code works once. The secret is stored in the `Users` table, so protect access to the database.
- Recovery codes are shown once, stored as a hash and replaced after use.
- The hiring pipeline shows every step before it runs, and invites somebody to ClickUp only if you tick that box.
- Sign-in locks a username after 5 failed attempts (30s, doubling up to 15 min, in memory until restart). Failed attempts are written to the audit log.
- "Keep me signed in" lasts 14 days and stops working as soon as the password changes.
- Disconnecting Gmail, Slack or LinkedIn also revokes the token at the provider. ClickUp has no revoke API, so OmniDesk offers to open ClickUp's settings to remove it there.

---

## Features

- **Accounts:** sign-up, sign-in, "Keep me signed in", recovery code for a forgotten password, two-step verification.
- **Admin panel:** change roles, turn accounts off and on, reset passwords. There is always at least one active admin.
- **Activity log:** search, category, person and date filters, pages, CSV export.
- **Candidates:** Kanban board, rating, dated notes, resume, interviews with reminders. An interview can go straight into your Google Calendar, with the candidate invited by email and an optional Google Meet link; cancelling it cancels the event. Stored in SQL Server.
- **Hiring pipeline:** preview, confirm, then ClickUp task, optional ClickUp invite, checklist and Slack channel. Each step reports its own result. A new hire who is not in Slack yet is emailed your Slack invite link (`SLACK_INVITE_LINK`), and added to their channel by the next Slack sync after they join.
- **Onboarding checklist:** one editable template, and each new hire's own list on Home.
- **Gmail:** inbox with filters, reading (marks as read), mark unread, archive, attachments saved where you choose, replies, new emails and drafts; turn a message into a candidate or a task.
- **ClickUp:** every workspace, space, folder and list; create tasks in a real list (or a new list, and if needed a new Space, made right from the New task dialog) with members, edit or delete a task, subtasks and checklists, add or remove a task's members, change status, comment. **Join task:** paste a task link or ID to become one of its assignees; for a task you cannot open, send a join request.
- **Slack:** channels with their real members, chat with threads, reactions and files, direct messages from the members list, leave a channel, create public or private channels, and join a public channel from its name or a pasted Slack link (needs `channels:write`). For a private channel, send a join request. New requests and answers show as notifications.
- **Join requests:** Slack and ClickUp have no API to ask for access, so OmniDesk keeps these requests in the company database. Anyone in OmniDesk who is in that channel, or can open that task, sees the request on the Slack or ClickUp page and approves or declines it; OmniDesk then adds the person with the approver's own account (Slack invite needs `groups:write` for private channels).
- **LinkedIn:** sign-in profile, plus job and message alerts read from LinkedIn emails in Gmail. LinkedIn offers no public API for applicants or messages.
- **Home:** hires per month, tasks created and completed per week, sync status, upcoming interviews, items that need attention.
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
| [`schema.sql`](schema.sql) | Creates `OmniDeskDB` |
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
   - Open [`schema.sql`](schema.sql) in SQL Server Management Studio (SSMS) and execute it to create `OmniDeskDB` and its tables.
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

- **SQL Server (`OmniDeskDB`):** `Users`, `ActivityLogs` and `Candidates`. Older databases are upgraded at startup; nothing is removed from them.
- **Encrypted OAuth Tokens:** Saved per local user in Electron's app data directory and encrypted with Electron `safeStorage` where supported by Windows. Disconnecting a provider deletes the local token (you can also revoke access from the provider's security settings).
- **UI & Workspace State:** Jobs, notifications, checklists and the last synced data are saved per user in a local file; resumes are copied into the app data folder; theme preference is stored in browser `localStorage`.

---

## Security & Known Limitations

- **Password Storage:** New and changed passwords are stored as bcrypt hashes. Older plaintext rows (such as the old `saad_admin` seed — change that password if your database still has it) still sign in and are upgraded to a hash automatically on first successful login.
- **DB Config:** SQL Server credentials are read from `.env` (`DB_*` variables), not from source code.
- **Content Security Policy:** `login.html` and `index.html` ship a strict CSP (no inline scripts, no remote content in the renderer).
- **Desktop OAuth Secrets:** Client secrets in a local desktop app are extractable; a production multi-user product should handle secret-bearing token exchanges on a backend server.
- **Tests & Tooling:** `npm test`, `npm run lint` (ESLint), `npm run format` (Prettier).
- **Installer:** `npm run dist` builds a Windows NSIS installer into `dist/`. `.env` is deliberately **not** packaged; for an installed copy, place your `.env` in `%APPDATA%\OmniDesk\.env`. The installer is not code-signed, so Windows SmartScreen shows a warning.
- **Releasing:** raise `version` in `package.json`, commit, then push a matching tag (`git tag v1.1.0`, `git push origin v1.1.0`). GitHub builds the installer and publishes it; installed copies update from there.

---

## Troubleshooting & Developer Notes

- **Slack OAuth Callback / State Mismatch:**
  - Ensure only one OmniDesk instance is running so port `43821` is not conflicted.
  - Confirm PKCE is enabled in Slack app settings and the redirect URL matches `http://localhost:43821/omnidesk/oauth/callback` exactly (no trailing slash).
  - Requests to the callback path with no `state`, `code`, or `error` are ignored; real OAuth callbacks with missing or mismatched `state` are rejected. Do not bypass `state` validation.
- **Secret Hygiene:** Never commit or share `.env`, SQL credentials, client secrets, access/refresh tokens, or full OAuth callback URLs.
