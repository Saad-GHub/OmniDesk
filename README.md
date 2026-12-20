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

## How the Project Works (Architecture & Flow)

1. **Startup & Database Connection (`main.js`):**
   - Loads environment variables from `.env` (if present).
   - Connects to local Microsoft SQL Server (`OmniDeskDB` on `localhost` with `encrypt: false` and `trustServerCertificate: true`, as configured in `main.js`) and ensures the `ActivityLogs` table exists.
   - Opens a `1440×900` `BrowserWindow` loading `login.html`.
2. **Local Authentication (`login.html` → `main.js`):**
   - Users sign in or register via Electron IPC (`attempt-login`, `attempt-signup`) against the `Users` table in `OmniDeskDB`.
   - On successful login, the window loads `index.html`.
3. **Main Workspace & IPC (`index.html` + `renderer.js` ↔ `main.js`):**
   - `renderer.js` manages the UI across six navigation tabs: **Home**, **LinkedIn**, **ClickUp**, **Slack**, **Audit Log & Team**, and **Profile** (plus light/dark theme switching and a command palette).
   - `renderer.js` invokes `ipcMain` handlers in `main.js` for:
     - **OAuth & Account Management:** `connect-account`, `get-connected-accounts`, `disconnect-account`
     - **Provider Sync & Actions:** `sync-gmail`, `sync-slack`, `sync-clickup`, `update-clickup-task`, `execute-hiring-pipeline`
     - **Team, Logs & State:** `get-team-users`, `get-activity-logs`, `log-activity`, `get-workspace-state`, `save-workspace-state`, `change-password`, `logout-user`
4. **OAuth & Encrypted Token Storage (`main.js`):**
   - Connecting a provider opens its OAuth authorization flow and listens on a local loopback callback URL (`127.0.0.1` / `localhost`) with `state` validation (and PKCE S256 where used).
   - Access/refresh tokens are encrypted using Electron `safeStorage` (when supported by Windows) and saved per local user in Electron's app data directory.

---

## Security Model

- Pages run with `contextIsolation`, `sandbox` and no Node integration. They reach the main process only through the allow-listed channels in `preload.js`.
- Every IPC handler checks that the call comes from OmniDesk's own `login.html` / `index.html` in the main window. Navigation to other sites and new windows are blocked.
- Roles are enforced in the main process: only an `Admin` can run the hiring pipeline or see every user's team row and audit log. Employees see only their own.
- Sign-in locks a username after 5 failed attempts (30s, doubling up to 15 min, in memory until restart). Failed attempts are written to the audit log.
- "Keep me signed in" lasts 14 days and stops working as soon as the password changes.
- Disconnecting Gmail or Slack also revokes the token at the provider (LinkedIn/ClickUp: remove the app in their security settings).

---

## Features

- **Local Sign-In & Registration:** SQL Server-backed user accounts (`Users` table) with bcrypt-hashed passwords, signup validation with a strength meter, optional "Keep me signed in" (encrypted session), password change support, and role-based records.
- **Profile & Workspace Customization:** Connected-account status management, light/dark theme toggle, avatar/name preferences, notifications, and command palette.
- **Gmail Integration:** Read-only Gmail OAuth (`gmail.readonly`) that loads up to 10 recent inbox messages (sender, subject, date, snippet, unread status) and flags hiring/candidate-related emails by keywords.
- **Slack Integration:** OAuth v2 user identity connection (`oauth/v2/authorize`, `oauth.v2.access` with PKCE S256). Supports syncing workspace members and channels when the required scopes are granted, and optional channel/member actions in the hiring flow.
- **LinkedIn Integration:** OpenID Connect sign-in for basic member profile identity (does not provide candidate search, jobs, or recruiter APIs).
- **ClickUp Integration:** OAuth connection to sync workspaces/teams, spaces/lists, and tasks, as well as creating or updating ClickUp tasks/comments.
- **Hiring / Onboarding Pipeline:** Coordinates a candidate across a ClickUp task/project and an optional Slack channel. Provider actions fail or skip gracefully if an integration is not connected or lacks permissions.
- **Audit Log & Team View:** Records user and system actions in SQL Server `ActivityLogs` and displays registered team members.

> **Note on UI data:** Some screens include local workspace/demo state so the UI remains interactive even when providers are not connected. Seeing data on screen does not by itself mean a live API is connected.

---

## Project Structure (File Map)

| File | Purpose |
| --- | --- |
| [`main.js`](main.js) | Electron main process: SQL Server connection, IPC handlers, OAuth/PKCE flows, encrypted token storage, provider API calls, and hiring pipeline logic |
| [`renderer.js`](renderer.js) | Frontend controller: tab switching, local workspace state, provider sync triggers, notifications, profile settings, and hiring/onboarding UI |
| [`index.html`](index.html) | Main workspace markup (sidebar navigation for Home, LinkedIn, ClickUp, Slack, Audit Log & Team, Profile) |
| [`login.html`](login.html) | Local login and registration screen |
| [`styles.css`](styles.css) | Dark/light themes and layout styling (palette includes `#0A0A0A`, `#007BA7`, `#FF2D95` with a dotted background) |
| [`schema.sql`](schema.sql) | SQL Server script to create `OmniDeskDB`, `Users`, and `ActivityLogs`, (no default admin account) |
| [`preload.js`](preload.js) | Sandbox bridge: exposes only the allow-listed IPC channels to the pages (`window.omniIpc`) |
| [`module-loader.js`](module-loader.js) | Tiny module registry for the sandboxed pages (`omniDefine` / `omniRequire`) |
| [`security.js`](security.js) | Login lockout and remembered-session checks (expiry + password-change invalidation) |
| [`validation.js`](validation.js) | Username/password rules shared by the main process and the login page |
| [`auth.js`](auth.js) | Password hashing (bcrypt), legacy-password upgrade, and username/password validation |
| [`login.js`](login.js) | Login & registration screen controller |
| [`toast.js`](toast.js) | Toast notifications for status messages (stacked pile that fans out on hover, drawn success tick) |
| [`motion.js`](motion.js) | Interface motion: theme wipe, number odometer, hold-to-confirm, button→progress, Kanban drag lift, skeleton reveal, collapse-out. Respects “Reduce motion” (Windows setting or Profile → Notifications) |
| [`test/`](test) | Unit tests (`npm test`, Node's built-in test runner) |
| [`package.json`](package.json) | Dependencies plus `start`, `test`, `lint`, `format`, `dist` scripts and the `electron-builder` installer config |
| [`.env.example`](.env.example) | Template listing all supported OAuth environment variables |
| `.env` | Local OAuth secrets/config (Git-ignored — never share or commit this file) |
| [`.gitignore`](.gitignore) | Excludes `node_modules/`, `dist/`, `.env`, `*.log`, and `.vscode/` from Git |
| [`OAUTH_SETUP_GUIDE.md`](OAUTH_SETUP_GUIDE.md) | Step-by-step developer console setup notes (verify Slack steps against `main.js`, as the guide's Slack OpenID notes are older than the current OAuth v2 PKCE implementation) |
| `omnidesk-logo.png`, `omnidesk.ico` | App logo and Windows icon assets |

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
   - Open [`schema.sql`](schema.sql) in SQL Server Management Studio (SSMS) and execute it to create `OmniDeskDB`, `Users`, and `ActivityLogs`.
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
7. Open **Profile → Connected Accounts** to link Gmail, Slack, LinkedIn, or ClickUp, then use the provider tabs or **Sync** buttons.

---

## OAuth Configuration

Add provider app credentials to `.env` and restart OmniDesk after any change. Callback URLs must match your provider developer console settings exactly.

| Provider | Environment Variables | Callback URI & Notes |
| --- | --- | --- |
| **Gmail** | `GOOGLE_CLIENT_ID`, optional `GOOGLE_CLIENT_SECRET` | Google OAuth **Desktop app** client; OmniDesk starts a temporary `127.0.0.1` callback on a free port. Enable Gmail API and add test users if the consent screen is in Testing. Requests `openid`, `email`, `profile`, `gmail.readonly`. |
| **Slack** | `SLACK_CLIENT_ID`, optional `SLACK_CLIENT_SECRET`, optional `SLACK_REDIRECT_URI` | Default: `http://localhost:43821/omnidesk/oauth/callback`. Uses Slack OAuth v2 (`users:read`, `users:read.email`) with PKCE S256. Register the exact redirect URL and enable PKCE in your Slack app settings. Add `channels:read` if live channel listing is needed. |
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

- **SQL Server (`OmniDeskDB`):** Stores local users (`Users`) and audit events (`ActivityLogs`). `Users` also contains legacy provider-token columns, while active OAuth tokens are stored separately.
- **Encrypted OAuth Tokens:** Saved per local user in Electron's app data directory and encrypted with Electron `safeStorage` where supported by Windows. Disconnecting a provider deletes the local token (you can also revoke access from the provider's security settings).
- **UI & Workspace State:** Per-user workspace state is persisted locally by Electron; theme preference is stored in browser `localStorage`.

---

## Security & Known Limitations

- **Password Storage:** New and changed passwords are stored as bcrypt hashes. Older plaintext rows (such as the old `saad_admin` seed — change that password if your database still has it) still sign in and are upgraded to a hash automatically on first successful login.
- **DB Config:** SQL Server credentials are read from `.env` (`DB_*` variables), not from source code.
- **Content Security Policy:** `login.html` and `index.html` ship a strict CSP (no inline scripts, no remote content in the renderer).
- **Electron Renderer Settings:** `nodeIntegration: true` and `contextIsolation: false` are enabled in `main.js` for simplicity in a student demo; production Electron apps should use `contextIsolation: true` with a `preload` script.
- **Desktop OAuth Secrets:** Client secrets in a local desktop app are extractable; a production multi-user product should handle secret-bearing token exchanges on a backend server.
- **Scope & Guide Differences:** `OAUTH_SETUP_GUIDE.md` contains older Slack OpenID Connect notes—treat `main.js` (OAuth v2 + PKCE) as authoritative.
- **Tests & Tooling:** `npm test` (auth unit tests), `npm run lint` (ESLint), `npm run format` (Prettier).
- **Installer:** `npm run dist` builds a Windows NSIS installer into `dist/`. `.env` is deliberately **not** packaged; for an installed copy, place your `.env` in `%APPDATA%\OmniDesk\.env`.

---

## Troubleshooting & Developer Notes

- **Slack OAuth Callback / State Mismatch:**
  - Ensure only one OmniDesk instance is running so port `43821` is not conflicted.
  - Confirm PKCE is enabled in Slack app settings and the redirect URL matches `http://localhost:43821/omnidesk/oauth/callback` exactly (no trailing slash).
  - Requests to the callback path with no `state`, `code`, or `error` are ignored; real OAuth callbacks with missing or mismatched `state` are rejected. Do not bypass `state` validation.
- **Secret Hygiene:** Never commit or share `.env`, SQL credentials, client secrets, access/refresh tokens, or full OAuth callback URLs.
