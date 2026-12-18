import type { Types } from "mongoose";
import { Project, ReportSchedule, type IProject, type IReportSchedule } from "./models";
import { computeAnalytics } from "./analytics";
import { buildReportPayload } from "./report-payload";
import { buildReportEmail } from "./report-email";
import { sendMail, getMailSettings } from "./mailer";
import { addDays, todayStr } from "./compliance";

/** Runs the scheduled analytics reports.
 *
 *  Sweeps run from the daily cron and from the in-app tick; each schedule decides for itself whether its moment
 *  has arrived. `lastRunOn` (a YYYY-MM-DD stamp) is the idempotency key, so a
 *  retried or double-fired cron can never send the same report twice. */

/** Local wall-clock date and hour in the project's timezone — a 07:00 report
 *  for a Madrid project must not fire at 07:00 UTC. */
export function localNow(timezone: string, at = new Date()): { date: string; hour: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone || "UTC",
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hour12: false,
  }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return { date: `${get("year")}-${get("month")}-${get("day")}`, hour: Number(get("hour")) };
}

/** Monday=0, to match the weekday stored on the schedule. */
function weekdayOf(date: string): number {
  return (new Date(date + "T00:00:00Z").getUTCDay() + 6) % 7;
}

/** Is this schedule due right now? Pure, so the rules are testable without a
 *  database or a clock. */
function minusDays(date: string, n: number): string {
  const d = new Date(date + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

/** The most recent date on or before `date` on which this schedule was due. */
export function lastDueOn(
  s: Pick<IReportSchedule, "cadence" | "weekday" | "dayOfMonth">,
  date: string
): string | null {
  if (s.cadence === "daily") return date;
  if (s.cadence === "weekly") {
    for (let i = 0; i < 7; i++) {
      const d = minusDays(date, i);
      if (weekdayOf(d) === s.weekday) return d;
    }
    return null;
  }
  const day = Number(date.slice(8, 10));
  if (day >= s.dayOfMonth) return `${date.slice(0, 8)}${String(s.dayOfMonth).padStart(2, "0")}`;
  // Walk back into the previous month rather than doing calendar arithmetic.
  for (let i = 1; i <= 31; i++) {
    const d = minusDays(date, i);
    if (Number(d.slice(8, 10)) === s.dayOfMonth) return d;
  }
  return null;
}

/** Is this schedule due right now? Pure, so the rules are testable without a
 *  database or a clock.
 *
 *  Deliberately catch-up rather than strict: if a due moment has passed and
 *  the report never went out, it fires at the next sweep. That matters because
 *  the cron may only run once a day — a strict "is it exactly now" test would
 *  silently drop every schedule whose hour the sweep does not happen to land
 *  on, and would lose a report to any single missed run. */
export function isDue(
  s: Pick<IReportSchedule, "cadence" | "weekday" | "dayOfMonth" | "sendAt" | "active" | "lastRunOn">,
  now: { date: string; hour: number }
): boolean {
  if (!s.active) return false;
  if (s.lastRunOn === now.date) return false; // already sent today

  const due = lastDueOn(s, now.date);
  if (!due) return false;

  // Due today: wait for the hour. Due earlier and never sent: send now.
  if (due === now.date) return now.hour >= Number(s.sendAt.slice(0, 2));
  return !s.lastRunOn || s.lastRunOn < due;
}

export interface RunResult {
  scheduleId: string;
  name: string;
  project: string;
  sent: boolean;
  skipped?: string;
  error?: string;
  recipients?: number;
}

/** Builds and sends one schedule's report. Exported so "Send now" in the UI
 *  runs exactly the same path the cron does — a preview that differs from the
 *  real thing is worse than no preview. */
export async function runSchedule(
  schedule: IReportSchedule,
  project: IProject,
  opts: { force?: boolean; baseUrl?: string } = {}
): Promise<RunResult> {
  const base: RunResult = {
    scheduleId: schedule._id.toString(), name: schedule.name, project: project.slug, sent: false,
  };

  const to = todayStr();
  const from = addDays(to, -(schedule.rangeDays - 1));
  const analytics = await computeAnalytics(project, from, to);

  const issues = analytics.summary.complianceIssues;
  if (!opts.force && schedule.onlyIfIssues && issues < schedule.issueThreshold) {
    // Still stamp the run so it doesn't re-evaluate every hour for the rest
    // of the day.
    await ReportSchedule.updateOne(
      { _id: schedule._id },
      { $set: { lastRunOn: localNow(project.timezone).date, lastRunAt: new Date(), lastRunOk: true,
                lastRunNote: `Nothing to report (${issues} issues, threshold ${schedule.issueThreshold})` } }
    );
    return { ...base, skipped: `below threshold (${issues} < ${schedule.issueThreshold})` };
  }

  const payload = buildReportPayload(analytics, { projectName: project.name, client: project.client });
  const { subject, html } = buildReportEmail(payload, {
    dashboardUrl: opts.baseUrl ? `${opts.baseUrl}/p/${project.slug}/analytics` : undefined,
    intro: `${schedule.name} — covering the last ${schedule.rangeDays} days.`,
    alertBanner: schedule.onlyIfIssues
      ? `${issues} compliance checks are overdue or have never been done.`
      : undefined,
  });

  try {
    await sendMail({ to: schedule.recipients, subject, html });
    await ReportSchedule.updateOne(
      { _id: schedule._id },
      { $set: { lastRunOn: localNow(project.timezone).date, lastRunAt: new Date(), lastRunOk: true,
                lastRunNote: `Sent to ${schedule.recipients.length} recipient(s)` } }
    );
    return { ...base, sent: true, recipients: schedule.recipients.length };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await ReportSchedule.updateOne(
      { _id: schedule._id },
      { $set: { lastRunAt: new Date(), lastRunOk: false, lastRunNote: message } }
    );
    return { ...base, error: message };
  }
}

/** A claim older than this is a sweep that died mid-send; it may be retried. */
const CLAIM_MS = 10 * 60_000;

/** One sweep: every project, or just `projectId`. Runs from the daily cron
 *  (vercel.json — the Hobby plan allows one run a day) and from the in-app
 *  tick (POST /report-schedules/tick) whenever someone uses the project, so a
 *  07:00 report goes out at 07:00 if anyone is in the app, and at the next
 *  cron at the latest. Each due schedule is claimed atomically first, so two
 *  sweeps at once never send the same report twice. */
export async function runDueSchedules(baseUrl?: string, projectId?: Types.ObjectId): Promise<RunResult[]> {
  const mail = await getMailSettings();
  if (!mail?.enabled) return [];

  const schedules = await ReportSchedule.find({ active: true, ...(projectId ? { projectId } : {}) });
  if (!schedules.length) return [];

  const projects = new Map(
    (await Project.find({ _id: { $in: schedules.map((s) => s.projectId) }, status: "active" }))
      .map((p) => [p._id.toString(), p])
  );

  const out: RunResult[] = [];
  for (const s of schedules) {
    const project = projects.get(s.projectId.toString());
    if (!project) continue;
    const now = localNow(project.timezone);
    if (!isDue(s, now)) continue;
    const claimed = await ReportSchedule.findOneAndUpdate(
      {
        _id: s._id, lastRunOn: { $ne: now.date },
        $or: [{ sendingAt: null }, { sendingAt: { $lt: new Date(Date.now() - CLAIM_MS) } }],
      },
      { $set: { sendingAt: new Date() } },
      { returnDocument: "after" }
    );
    if (!claimed) continue; // another sweep has it
    try {
      out.push(await runSchedule(claimed, project, { baseUrl }));
    } finally {
      await ReportSchedule.updateOne({ _id: s._id }, { $unset: { sendingAt: "" } });
    }
  }
  return out;
}
