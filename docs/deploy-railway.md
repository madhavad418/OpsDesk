# Deploying OpsDesk on Railway

OpsDesk is a standard Next.js 16 app. Railway builds it with Railpack using
`railway.json`: `npm ci` → `npm run build` → `npm start` (Next listens on
Railway's `PORT`). Health check: `GET /api/health`.

## 1. Web service

1. In Railway: **New project → Deploy from GitHub repo →** this repository.
2. **Variables** (Settings → Variables). Copy names from `.env.example`:

   | Variable | Value |
   |---|---|
   | `MONGODB_URI` | Railway MongoDB connection string (use the *private* URL if Mongo is in the same Railway project) |
   | `AUTH_SECRET` | long random string (`openssl rand -base64 32`) |
   | `AUTH_TRUST_HOST` | `true` (Railway sits behind a proxy) |
   | `APP_URL` | the public URL, e.g. `https://opsdesk-production.up.railway.app` |
   | `CRON_SECRET` | long random string; the cron services use the same value |
   | `APP_ENCRYPTION_KEY` | same value on every server that shares the database |
   | `DRIVER_DEFAULT_PIN` | 6-digit starting PIN for `/checkin` |
   | `NEXT_PUBLIC_RECAPTCHA_SITE_KEY`, `RECAPTCHA_SECRET_KEY` | reCAPTCHA keys; add the Railway domain to the reCAPTCHA site |
   | `LEGACY_DAILY_CHECK_PROJECTS` | optional, e.g. `waymo-spain` to keep the Google Daily check sync |

   `NEXT_PUBLIC_*` values are baked in at build time: redeploy after changing them.
3. **Settings → Networking → Generate domain** (or add your own), then set
   `APP_URL` to it and redeploy.
4. Node 22.12+ is required (`engines` in package.json).

## 2. Scheduled jobs (replace vercel.json crons)

`vercel.json` crons only run on Vercel. On Railway create one **cron service**
per job from the same repo. For each: New → GitHub repo → this repo, then
Settings → **Cron Schedule**, and set **Custom Start Command**. It needs only
`APP_URL` and `CRON_SECRET` as variables. A cron service must exit when done,
which the script does.

| Job | Start command | Schedule (UTC) |
|---|---|---|
| Scheduled reports | `node scripts/railway-cron.mjs reports` | `0 * * * *` (hourly: sends each report at its hour) |
| Reminders digest | `node scripts/railway-cron.mjs reminders` | `0 6 * * *` |
| Daily check sync | `node scripts/railway-cron.mjs attendance-sync` | `30 22 * * *` |

The cron services don't need a build: set their build command to
`echo skip` if you want faster deploys.

## 3. After the first deploy

- Sign in at `/login` with an admin account (users live in the database).
- If the Daily check sync shows "Unsupported state or unable to authenticate
  data", the encryption key differs from the server that saved the PIN: set
  the same `APP_ENCRYPTION_KEY` everywhere and re-save the PIN in
  Settings → Auto attendance.
- The database is a standalone MongoDB (no transactions); OpsDesk handles
  this (`lib/atomic.ts`). A replica set is used automatically if available.

## Local development

```sh
cp .env.example .env   # fill in values
npm ci
npm run dev            # http://localhost:3000
npm test               # node --test tests/*.mjs
```
