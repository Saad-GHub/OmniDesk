# OmniDesk OAuth setup guide (local semester demo)

## What you are setting up

You do **not** need to publish or host OmniDesk to try provider sign-in. You do need an internet connection while the app signs in and reads provider data.

There are two different kinds of credentials:

- **OmniDesk app credentials** identify your app to Google, Slack, LinkedIn, or ClickUp. You create these once as the app developer and put them in the local `.env` file.
- **Your personal account password** is entered only on the provider's own sign-in page. Do not put your Gmail, Slack, LinkedIn, or ClickUp password in `.env` or in OmniDesk.

Each team member can then press **Connect** and sign in to their own provider account. In this local build, linked tokens are encrypted on that Windows device and are not shared with teammates.

## Recommended order

Start with Google/Gmail. The desktop OAuth flow uses the system browser and a temporary localhost callback, so it is the best fit for an app that is not hosted. Then configure Slack, LinkedIn, and ClickUp if you have time and their provider consoles accept the local callback.

## A. Set up Google / Gmail

1. Open the [Google Cloud Console](https://console.cloud.google.com/) and create a project for OmniDesk (or select one you own).
2. In **APIs & Services → Library**, find **Gmail API** and enable it.
3. Open **Google Auth Platform** (or **APIs & Services → OAuth consent screen**) and configure the app name, support email, and contact email.
4. Set the audience to **External** if you will sign in with a personal Gmail account. Keep the publishing status in **Testing** for a class demo.
5. Add the exact Google account you will use as a **Test user**.
6. Under **Data Access / Scopes**, include:
   - `openid`
   - `email`
   - `profile`
   - `https://www.googleapis.com/auth/gmail.readonly`
   - `https://www.googleapis.com/auth/gmail.compose` (replies and drafts)
7. Under **Clients**, create an OAuth client with application type **Desktop app**. Copy its **Client ID**. The Google client secret is optional for this desktop flow.
8. In OmniDesk's project folder, copy `.env.example` to `.env` and set:

   ```env
   GOOGLE_CLIENT_ID=paste-your-desktop-client-id-here
   GOOGLE_CLIENT_SECRET=
   ```

   Leave the other provider entries blank until you configure those providers. Keep `.env` private; it is ignored by Git.
9. Close and reopen OmniDesk so it loads the updated configuration.
10. Sign in to your local OmniDesk account, open **Profile → Connected Accounts**, click **Connect** beside Gmail, choose the Google account, and approve the requested Gmail access. Tick every box: without the second one, reading works but sending does not.
11. Return to OmniDesk. It should show the Gmail account and recent inbox items. It then refreshes by itself; set how often in **Profile → Connected Accounts → Automatic sync**.

If Gmail was connected before replies were added, disconnect it and connect it again so Google asks for the new permission.

Google classifies both Gmail scopes as restricted. A testing app can show an unverified-app warning, and Google says test-user authorizations for apps requesting scopes beyond basic profile/email can expire after seven days. Add yourself as a test user and reconnect if the test authorization expires. Public use requires Google's applicable verification. See [Gmail scope classifications](https://developers.google.com/workspace/gmail/api/auth/scopes) and [test audience behavior](https://support.google.com/cloud/answer/15549945?hl=en).

## B. Set up Slack (OAuth v2 + PKCE)

OmniDesk uses Slack's standard **OAuth v2** flow (`https://slack.com/oauth/v2/authorize` → `oauth.v2.access`) with **PKCE (S256)** and a *user* token. It does **not** use the older "Sign in with Slack" OpenID Connect endpoints.

1. Open [Slack API: Your Apps](https://api.slack.com/apps) and create an app in a development workspace you control.
2. In **OAuth & Permissions**, enable **PKCE**. Slack treats this as a one-way setting; it cannot be disabled without contacting Slack Support. This lets a desktop app complete the token exchange without embedding the app secret.
3. In **OAuth & Permissions → Redirect URLs**, add this exact desktop callback (no trailing slash) and save it:

   ```text
   http://localhost:43821/omnidesk/oauth/callback
   ```

4. Under **User Token Scopes**, add:
   - `users:read` and `users:read.email` — required; OmniDesk requests these and reads your profile with `users.info`.
   - `channels:read`, `groups:read` — list public and private channels and who is in them.
   - `channels:history`, `groups:history` — read messages in the Slack tab.
   - `chat:write` — send messages and post hiring news.
   - `channels:write`, `groups:write` — create channels and add people to them.

   Only the first line is required. For the others you use, list the same names in `.env`:

   ```env
   SLACK_EXTRA_USER_SCOPES=channels:read,groups:read,channels:history,groups:history,chat:write,channels:write,groups:write
   ```

   Leave **Bot Token Scopes** empty. OmniDesk sends the scopes as a comma-separated `user_scope` parameter.
5. Copy the app's **Client ID** from **Basic Information** into `SLACK_CLIENT_ID` in `.env`. `SLACK_CLIENT_SECRET` is optional for this PKCE flow.
6. Restart OmniDesk, click **Connect** beside Slack, approve in your normal browser, then return to OmniDesk.

If you add scopes later, disconnect and reconnect Slack in OmniDesk so the new token carries them. A `state` mismatch usually means two OmniDesk windows are running and fighting over port `43821`; close the extra one.

`SLACK_REDIRECT_URI` in `.env` must be exactly the address registered in step 3. An `http://localhost:<port>/…` address signs in through your normal browser; an `https://…` address (some Slack apps refuse plain http) signs in through a window inside OmniDesk instead.

## C. Set up LinkedIn sign-in

1. Open the [LinkedIn Developer Portal](https://www.linkedin.com/developers/) and create/select an app.
2. Enable the product **Sign In with LinkedIn using OpenID Connect**.
3. In the app's **Auth** settings, try adding this authorized redirect URL:

   ```text
   https://localhost/omnidesk/oauth/callback
   ```

4. Copy the **Client ID** and **Client Secret** into `LINKEDIN_CLIENT_ID` and `LINKEDIN_CLIENT_SECRET` in `.env`.
5. Restart OmniDesk, click **Connect** beside LinkedIn, and approve the sign-in.

This returns a LinkedIn member's basic OpenID profile and email when the product grants those scopes. It does not provide Recruiter or candidate-search access. LinkedIn may reject localhost as an authorized callback; if so, that integration needs a reachable HTTPS callback service, or should stay mocked for the local demo.

## D. Set up ClickUp (optional)

1. In ClickUp, open **Settings → Apps** and create a new OAuth app (a Workspace owner/admin may be required).
2. Register this redirect URL:

   ```text
   https://localhost/omnidesk/oauth/callback
   ```

3. Copy the app's **Client ID** and **Client Secret** into `CLICKUP_CLIENT_ID` and `CLICKUP_CLIENT_SECRET` in `.env`.
4. Restart OmniDesk, click **Connect** beside ClickUp, and authorize the relevant workspace.

If ClickUp refuses the local callback, use a reachable HTTPS callback service or leave it mocked for the demo.

## `.env` example

```env
GOOGLE_CLIENT_ID=your-google-desktop-client-id
GOOGLE_CLIENT_SECRET=
SLACK_CLIENT_ID=
SLACK_CLIENT_SECRET=
SLACK_REDIRECT_URI=http://localhost:43821/omnidesk/oauth/callback
LINKEDIN_CLIENT_ID=
LINKEDIN_CLIENT_SECRET=
CLICKUP_CLIENT_ID=
CLICKUP_CLIENT_SECRET=
OAUTH_REDIRECT_URI=https://localhost/omnidesk/oauth/callback
DB_SERVER=localhost
DB_NAME=OmniDeskDB
DB_USER=sa
DB_PASSWORD=
```

Use real app IDs/secrets from your provider developer consoles. Never commit `.env`, paste app secrets into source control, or enter a personal account password into this file. `.env.example` is only a blank template.

## Where `.env` goes

When you run OmniDesk with `npm start`, `.env` is in the project folder. For the installed app, put it at `%APPDATA%\OmniDesk\.env`. Restart OmniDesk after changing it.

## If sign-in fails

- **“App sign-in is not configured”**: put the missing *OmniDesk app* ID (and for LinkedIn/ClickUp, secret) in `.env`, save it, then restart the app. Slack uses PKCE and needs only its client ID.
- **SQL Server login fails at startup**: set `DB_SERVER`, `DB_NAME`, `DB_USER` and `DB_PASSWORD` in `.env` (see `.env.example`).
- **`redirect_uri_mismatch` / invalid redirect**: make the provider console's redirect URI exactly match `SLACK_REDIRECT_URI` for Slack and `https://localhost/omnidesk/oauth/callback` for LinkedIn and ClickUp. Google uses a Desktop client and the app's dynamic `127.0.0.1` callback instead.
- **Google “access blocked” or unverified warning**: confirm your Google account is listed as a test user and that Gmail API is enabled. `gmail.readonly` is a restricted scope, so a test warning is expected before app verification.
- **Google permission expires**: in Testing, reconnect the test account when the authorization expires (Google documents a seven-day expiration for test-user authorizations using non-basic scopes).
- **No internet**: provider sign-in and live account data cannot work offline. Use mock data for an offline presentation.

## Security and demo limits

- OmniDesk reads recent Gmail messages and sends an email or saves a draft only when you press the button. It never deletes email.
- LinkedIn shows account identity only. Slack shows your identity and, with the optional scopes above, workspace members and channels. ClickUp syncs workspaces, lists and tasks.
- Do not ship an Electron installer with provider client secrets embedded in it. Slack's PKCE desktop flow does not use its client secret. For a public/team production release, put secret-bearing OAuth exchanges behind a backend. For a private class demo, keep any required app credentials in your local ignored `.env` file.
- Removing an integration from OmniDesk clears its saved local token. Also revoke OmniDesk from the provider's account/app security page if you want to cancel the provider-side grant.
