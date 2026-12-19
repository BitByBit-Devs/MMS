# Setting up FFIM MMS

The app is one Vite + React site with a single serverless function for the API, and a Postgres database. It runs on Vercel's free plan with a free Neon database.

## 1. Database (Neon)

1. Create a project at [neon.tech](https://neon.tech) (or use the existing one).
2. Copy the connection string (Dashboard → Connect). It looks like `postgres://user:password@ep-….neon.tech/neondb?sslmode=require`.

The tables are created automatically the first time the app runs. To do it by hand: `npm run db:migrate`.

> The old MMS used Prisma tables in the same kind of database. The new app uses its own tables and doesn't read or change the old ones, so you can point it at a fresh database (recommended) or the same one.

## 2. Settings (environment variables)

| Name | What it is |
|---|---|
| `DATABASE_URL` | The Neon connection string |
| `MMS_SECRET` | A long random secret (32+ characters). Encrypts two-step sign-in. Make one with `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`. Don't change it later or everyone has to set up two-step sign-in again. |
| `APP_URL` | The address people open, e.g. `https://mms.ffim.org` |
| `MMS_SETUP_CODE` | Optional. If set, creating the first administrator needs this code |
| `GROQ_API_KEY` | Optional, free at [console.groq.com](https://console.groq.com). Turns on the assistant and voice |
| `GEMINI_API_KEY` | Optional, free at [aistudio.google.com](https://aistudio.google.com/apikey). Used if Groq is busy |
| `OPENROUTER_API_KEY` | Optional, free models at [openrouter.ai](https://openrouter.ai). Last fallback |

For local development put them in `frontend/mmsfrontend/.env` (copy `.env.example` in the same folder). Never commit `.env`.

## 3. Deploy on Vercel

1. In the Vercel project for this repository, open **Settings → Build and Deployment** and set:
   - **Root Directory**: `frontend/mmsfrontend`
   - **Framework Preset**: Vite
   - **Build Command**: `npm run build` (the default)
   - **Output Directory**: `dist` (the default)

   Leave the override switches off; `frontend/mmsfrontend/vercel.json` already says the same. There must be no `vercel.json` at the top of the repository, or Vercel may read the wrong one.
2. Add the environment variables above under **Settings → Environment Variables**.
3. Deploy. `vercel.json` already sends every `/api/...` request to the one function (`api/index.ts`) and adds the security headers.

## 4. First run

1. Open the site. It asks you to create the first administrator.
2. Settings → Church: check the name, short name (used in member numbers) and service times.
3. Settings → My account: turn on two-step sign-in.
4. Import old records: choose the members and records workbooks.
5. Settings → Staff accounts: add the secretary, treasurer and leaders, link each to their person record, and give them roles.

If you can't use the first-run screen, create an administrator from a terminal: `npm run create-admin -- username "Full Name"`.

## Local development

```
cd frontend/mmsfrontend
npm install
cp .env.example .env    # then fill it in
npm run dev             # http://localhost:5173, the API runs inside the dev server
npm run build           # type-check and build
```

## Where things are

Everything below is inside `frontend/mmsfrontend/`.

| Folder | |
|---|---|
| `src/` | The app (React). `pages/` has one file per screen |
| `server/` | The API. `app.ts` routes every request; `modules/` has one file per area; `migrations.ts` is the database schema |
| `shared/` | Code used by both: lists, phone tidying, the category rules, and the spreadsheet reader (`legacy.ts`) |
| `api/index.ts` | The Vercel function |

The old Express server in `backend/` and the old React app (moved to `frontend/_old-mmsfrontend/`) are the previous version. Nothing uses them any more, and they can be deleted once you're happy.

## Demo mode

Open the site, press F12 to open the browser console, and type `demomode()`. The page reloads into a demo with made-up members, services and money, and a list of demo accounts to sign in as (all use the password `demo-password`). Each account sees only what its role allows, so you can show how the secretary, treasurer or a group leader would use it.

The whole demo runs inside that browser: its database is kept on the device, nothing is sent to the server, and real records are never touched. `demoreset()` starts the demo over with fresh data, and `demomode(false)` (or **Leave** on the demo bar) goes back to the real app.

## Installing on phones and computers

The app can be installed like a phone app. On Android and in Chrome or Edge, use **Install the app** in the menu (or the browser's install icon). On iPhone, open the site in Safari, tap Share, then **Add to Home Screen**.

The installed app keeps only its own files on the device so it opens quickly. Member details, giving and money are never stored on the phone: they're fetched from the server each time, and nothing can be saved while offline. When a new version is deployed, the app shows **A new version is ready** with an Update button.

## Security notes

- Sign-in: scrypt password hashes, 10+ character passwords, lockout after repeated failures, optional TOTP two-step sign-in with recovery codes.
- Sessions: random tokens in `HttpOnly`, `Secure`, `SameSite=Lax` cookies (`__Host-` prefixed in production); only a SHA-256 hash is stored; 14-day sliding and 60-day absolute expiry.
- Requests that change data need the `x-mms-request` header and a matching `Origin`, which other sites can't send.
- Permissions are checked on the server for every request; leaders' roles can be limited to their own groups.
- The activity log and money entries are protected by database triggers against editing or deleting.
- Server errors never reveal details to the browser in production.
- API keys are stored as hashes, have scopes and per-minute limits, and are logged.
