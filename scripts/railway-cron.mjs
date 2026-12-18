#!/usr/bin/env node
// Railway cron runner. Vercel's vercel.json crons don't run on Railway, so
// each job is a small Railway cron service that runs this once and exits:
//
//   node scripts/railway-cron.mjs reports          (hourly:  0 * * * *)
//   node scripts/railway-cron.mjs reminders        (daily:   0 6 * * *)
//   node scripts/railway-cron.mjs attendance-sync  (daily:  30 22 * * *)
//
// Needs APP_URL (the web service's public URL) and CRON_SECRET (same value as
// the web service). See docs/deploy-railway.md.
const job = process.argv[2];
const allowed = new Set(["reports", "reminders", "attendance-sync"]);
if (!allowed.has(job)) {
  console.error(`Usage: node scripts/railway-cron.mjs <${[...allowed].join("|")}>`);
  process.exit(2);
}
const base = (process.env.APP_URL || "").replace(/\/+$/, "");
const secret = process.env.CRON_SECRET;
if (!base || !secret) {
  console.error("APP_URL and CRON_SECRET must be set on the cron service");
  process.exit(2);
}
const started = Date.now();
try {
  const res = await fetch(`${base}/api/cron/${job}`, {
    headers: { authorization: `Bearer ${secret}` },
    signal: AbortSignal.timeout(290_000),
  });
  const text = await res.text();
  console.log(`[cron] ${job} -> ${res.status} in ${Date.now() - started} ms`);
  console.log(text.slice(0, 2000));
  process.exit(res.ok ? 0 : 1);
} catch (err) {
  console.error(`[cron] ${job} failed:`, err instanceof Error ? err.message : err);
  process.exit(1);
}
