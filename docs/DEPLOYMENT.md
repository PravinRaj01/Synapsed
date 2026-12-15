# Deploying the API to Vercel

The API ships as a **Vercel container function**: Vercel builds `backend/Dockerfile.vercel` and runs it in `sin1` (Singapore, next to the Neon database). The Python runtime is not used because it caps a function at 500 MB and this backend is about 1.1 GB (torch for the Malay name model, spaCy, Presidio).

## Project settings

| Setting | Value |
| :--- | :--- |
| Repository | this one, branch `main` |
| Root directory | `backend` |
| Framework preset | Container |
| Function region | `sin1` |
| Max duration | 300 s (an analysis run is one request) |

The first build installs about 1.1 GB of packages and downloads the Malay model into the image (about 2 minutes). Later builds reuse cached layers when `requirements.txt` has not changed.

## Environment variables

Set these in the Vercel project (Production). Values live in your own `.env`; never commit them.

| Variable | Purpose |
| :--- | :--- |
| `DATABASE_URL` | Neon connection string for the **non-owner** role `synapsed_app` (row-level security applies to it) |
| `NEON_AUTH_BASE_URL` | Neon Auth base URL (used to verify sign-in tokens) |
| `NEON_STORAGE_ENDPOINT`, `NEON_STORAGE_REGION`, `NEON_STORAGE_ACCESS_KEY`, `NEON_STORAGE_SECRET_KEY`, `NEON_STORAGE_BUCKET` | Neon Object Storage |
| `GROQ_API_KEY`, `GOOGLE_API_KEY`, `SEALION_API_KEY` | Model providers |
| `FRONTEND_ORIGIN` | The deployed frontend's origin(s), for CORS: no trailing slash, several separated by commas (the project's short and long Vercel addresses both work) |
| `ATLASSIAN_CLIENT_ID`, `ATLASSIAN_CLIENT_SECRET`, `ATLASSIAN_REDIRECT_URI`, `INTEGRATIONS_SECRET_KEY` | Optional; Jira per workspace (see below). Settings says Jira is not set up while any is blank. `INTEGRATIONS_SECRET_KEY` is also needed for workspaces' own AI models |

**Do not set `DATABASE_URL_ADMIN`.** It is the database owner's connection string, used only for migrations and tests. The server never needs it, and a leaked owner credential bypasses row-level security.

Model names, provider order, upload size and rate limits have working defaults (see `backend/.env.example`); set them only to change them.

## Jira (each workspace connects its own)

Synapsed registers one Atlassian app; each workspace's owner or PM then signs in with Atlassian from **Settings** and picks a site, project and issue type. Nobody pastes an API token.

1. Open [developer.atlassian.com/console/myapps](https://developer.atlassian.com/console/myapps), **Create** an **OAuth 2.0 integration**.
2. **Authorization**: add the callback URL `https://<your-api>/api/v1/integrations/jira/callback` (a second one for `http://localhost:8000/...` if you develop locally).
3. **Permissions**: add the **Jira API** and grant `read:jira-work` and `write:jira-work` (the `offline_access` scope is requested at sign-in and needs no setting).
4. **Distribution**: set the status to **Sharing** so accounts other than yours can sign in. Until Atlassian approves the app, users see an "unapproved app" notice on the consent screen.
5. Put the **Client ID** and **Secret** in the API project as `ATLASSIAN_CLIENT_ID` and `ATLASSIAN_CLIENT_SECRET`, the callback URL as `ATLASSIAN_REDIRECT_URI`, and a new Fernet key as `INTEGRATIONS_SECRET_KEY` (command in `backend/.env.example`). Changing that key makes stored connections unreadable, and workspaces must connect again.
6. Run the `jira_connections` section of `schema.sql` on the database (section 17).

Tokens are stored encrypted. Atlassian refresh tokens rotate on every use, so a refresh holds a row lock; a connection unused for 90 days expires and shows "Reconnect Jira".

## Own AI models (per workspace)

Nothing to register. An owner sets the endpoint in Settings, AI models; the API key is encrypted with `INTEGRATIONS_SECRET_KEY`, so that variable must be set (without it, saving returns 503). Changing the key makes stored model keys unreadable: those workspaces' model calls fail until an owner saves the key again or goes back to the shared models.

The table is `workspace_models` (section 33 of `backend/schema.sql`). Re-reading sources after a switch runs in steps of about 40 seconds, each one request, so it fits the 300-second function limit.

## Saved canvases (workflows and dashboards)

The Laboratory builder and the Insights dashboard keep what a team builds in the `canvases` table, one row per workflow or dashboard, per campaign. Run **section 18** of `schema.sql` on the database with the owner role (`DATABASE_URL_ADMIN`) **before** deploying the API that serves it; it is safe to run twice. Members of a workspace can open canvases; owners and PMs can change them. Each save carries a version number, so two people editing at once are told rather than overwriting each other. Deleting a campaign deletes its canvases.

## Publishing Google sign-in

Google sign-in works for everyone once the OAuth consent screen is **published**. Until then only the listed test users can use it. The app uses only the basic `openid`, `email` and `profile` permissions, so no sensitive-scope review is needed.

1. **Search Console.** Add the property `https://synapsed-web.vercel.app/` (URL prefix), choose the *HTML tag* method, and put the `content` value of the tag in `frontend/index.html` as `<meta name="google-site-verification" content="...">`. Deploy, then click Verify. Google requires ownership of the domain you list as authorized.
2. **Google Cloud, Branding** (APIs and Services, OAuth consent screen). App name `Synapsed`, a user support email, developer contact email. **Do not upload a logo** (a logo or app name on a published app triggers brand verification). Home page `https://synapsed-web.vercel.app/`, privacy policy `https://synapsed-web.vercel.app/privacy`, terms `https://synapsed-web.vercel.app/terms`. Authorized domain `synapsed-web.vercel.app`. Save.
3. **Audience.** Choose **Publish app** (In production). Basic scopes do not need verification.
4. Check with a Google account that is not on the test-user list.

The home page must be public, describe the app and link the privacy policy, and the policy must be on the same domain; the landing page (`/`), `/privacy` and `/terms` are built for that. Google's consent screen may show a Neon address (`...neonauth...neon.tech`) because the sign-in runs on Neon Auth and its redirect address is Neon's; that address cannot be replaced.

## Human check on sign-in (Cloudflare Turnstile)

The sign-in, sign-up and email-code routes go through the `/neon-auth` proxy, and the proxy refuses them without a valid Turnstile token. It only runs when the secret exists, so previews and local development are untouched.

1. Cloudflare, Application security, Turnstile: a widget named `Synapsed`, hostname `synapsed-web.vercel.app` only (not localhost), mode Managed.
2. Vercel project `synapsed-web`, Production environment only: `VITE_TURNSTILE_SITE_KEY` (the public site key; read at build time) and `TURNSTILE_SECRET_KEY` (the secret, marked Sensitive). Redeploy after adding them.
3. Previews have neither, so they show no widget and sign in as before. Test the check on production.

If sign-in is ever locked out by it, remove `TURNSTILE_SECRET_KEY` and redeploy: the proxy stops checking.

## After the first deploy

1. `GET /health` should answer `{"status": "healthy", "database": true}`. A `503` with `"database": false` means `DATABASE_URL` is missing or wrong.
2. Add the frontend's URL to the Neon Auth trusted domains, and turn off "Allow Localhost" there.
3. Narrow the storage bucket's CORS rule from `*` to the frontend origin (browsers upload files straight to storage with presigned URLs).
4. Delete any throwaway test project.

## Testing without using Vercel's CPU

Vercel Hobby includes 4 hours of Active CPU a month for the whole team, and development and browser tests against the deployed API used it up twice. Both now use an API on your own machine by default: `frontend/.env.example` sets `VITE_API_URL=http://localhost:8000`, and Playwright starts its dev server with that address unless `E2E_API_URL` names another.

```
cd backend
.venv\Scripts\python -m uvicorn app.main:app --port 8000        # needs backend/.env
cd ../frontend
npx playwright test e2e/vault.spec.ts --project=desktop
```
Playwright reuses a dev server that is already running on port 5173, with whatever API that server was started with; stop it first if your `.env.local` still points at the deployed API. The tests still sign in through Neon Auth and use the Neon database, so nothing differs but where the API's code runs. Keep runs against the deployed site (`E2E_BASE_URL=https://synapsed-web.vercel.app`) to one short check after a merge. The API itself is trimmed for the allowance: the name models are not loaded at startup, PyTorch runs on one thread and the Malay model is compressed to int8 (`PII_MALAY_INT8=false` turns that off).

## Limits to know about (Vercel Hobby)

- 2 GB memory and 1 vCPU per function; this API uses about 0.65 GB with both name models loaded.
- 300 s per request, which is why analysis runs in batches (`ANALYZE_BATCH_SIZE`, four sources by default) and streams its progress. If a request is cut off anyway, the browser follows the run through `GET /api/v1/runs/{run_id}` until it ends.
- 4.5 MB request bodies, which is why uploads go straight to storage.
- 10 GB of Functions Storage and 10 GB of Images Storage. Every API deployment stores its ~580 MB container image in both, and over 10 GB Vercel can block deploys. `.github/workflows/prune-api-deployments.yml` runs daily and deletes all but the newest two ready production deployments and their images, never the one `synapsed-api.vercel.app` points at. It needs the repository secret `VERCEL_TOKEN` (a token for the team that owns the project) and the repository variable `VERCEL_TEAM_ID`. Run it by hand with "dry run" ticked to see what it would delete.
- Instances scale to zero when idle. The first request after a pause starts a new instance (about 10 s); the name models load in the background so `/health` answers immediately.
- Hobby is for personal, non-commercial use.
