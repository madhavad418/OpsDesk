# JSAN OpsDesk

Multi-project operations platform for JSAN Consulting — roster, attendance,
leave, compliance (Drug Test / MVR / BGV + custom controls), private document
verification, audit trail and a self-service driver portal.

First deployed project: **Waymo Spain** (5 cars, 2 shifts, drivers & mappers,
seeded from `Team Details (1).xlsx`).

## Stack

- **Next.js 16** (App Router) + React 19 + TypeScript
- **MongoDB** on Railway (project `jsan-waymo-spain-ops`, JSAN Projects workspace) — mongoose + GridFS for private files
- **Auth.js v5** — email/password credentials, JWT sessions, forced password change, DB-backed re-authorization on every request
- **shadcn/ui + MagicUI + Tailwind v4** — JSAN brand theme (`#03548B`)
- **PWA** — installable on mobile/desktop, service worker, offline shell

## Roles

| Role | Scope |
|---|---|
| **Admin** (global) | Everything, all projects, user & project management (`/admin`) |
| Program Head | Full management of their project incl. members, controls, audit |
| Project Lead | Roster, attendance, leave approval, project settings |
| Operations Lead | Roster, attendance, leave approval |
| Fleet Manager | Attendance, Leave and Shift Roster Plan (view and edit) |
| HR / Compliance | Record checks, verify documents, manage controls, audit |
| Viewer | Read-only dashboards |
| Driver | `/me` only — strictly their own record, linked by login email |

## Local development

```bash
npm install
cp .env.example .env.local   # fill MONGODB_URI, AUTH_SECRET, CRON_SECRET
npm run dev
```

### Seed (Waymo Spain from the xlsx)

```bash
npx tsx scripts/seed.ts                      # target from .env.local
npx tsx scripts/seed.ts --uri "mongodb://…"  # explicit target
```

### Deep smoke suite (57 checks: auth, RBAC, IDOR, all modules)

```bash
npm run build && npx next start -p 3100
npx tsx scripts/smoke.ts --base http://localhost:3100
```

## Environment variables

| Name | Purpose |
|---|---|
| `MONGODB_URI` | Railway Mongo public URL incl. `/waymo-ops?authSource=admin&directConnection=true` |
| `AUTH_SECRET` | JWT signing secret (`openssl rand -base64 32`) |
| `CRON_SECRET` | Protects `/api/cron/reminders` (Vercel Cron sends it automatically) |
| `AUTH_TRUST_HOST` | `true` |

## Reminders

Compliance status (valid / due soon / overdue / missing) is computed live from
each control's frequency. A daily Vercel Cron (`vercel.json`, 06:00 UTC) writes
a digest to the audit trail; wire an email/Slack sender into
`app/api/cron/reminders/route.ts` when SMTP is available.

## Security notes

- Every API route re-checks the user and their project role against the DB — disabling an account cuts access immediately.
- Drivers are linked to employee records **only** by verified login email; all `/api/me/*` queries are scoped server-side (IDOR-tested).
- Documents live in GridFS, never public; every download is audited.
- See `gap-review-scoring.md` for the full self-assessment and known limitations.
