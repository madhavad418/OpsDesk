import { Types } from "mongoose";
import {
  Employee, ComplianceRecord, SurpriseDraw,
  type IComplianceControl, type ISurpriseDraw, type SurpriseConfig,
} from "./models";
import { controlApplies, todayStr, addDays, diffDays, type DrawLookup } from "./compliance";

export const SURPRISE_DEFAULTS: SurpriseConfig = {
  enabled: false,
  intervalDays: 30, // monthly
  anchorDay: 1, // ...on the 1st
  percent: 10,
  cooldownDays: 90, // "picked last month can't be picked for the next 3 months"
  requireBaseline: true, // a first-time test comes before any surprise one
};

export function surpriseConfig(control: Pick<IComplianceControl, "surprise">): SurpriseConfig {
  const s = control.surprise;
  return {
    enabled: !!s?.enabled,
    intervalDays: s?.intervalDays ?? SURPRISE_DEFAULTS.intervalDays,
    anchorDay: s?.anchorDay ?? SURPRISE_DEFAULTS.anchorDay,
    percent: s?.percent ?? SURPRISE_DEFAULTS.percent,
    cooldownDays: s?.cooldownDays ?? SURPRISE_DEFAULTS.cooldownDays,
    requireBaseline: s?.requireBaseline ?? SURPRISE_DEFAULTS.requireBaseline,
  };
}

/** Fisher-Yates on a copy. Math.random is the right tool here: this decides
 *  who gets asked for a drug test, not anything an attacker gains from
 *  predicting, and an unbiased shuffle is what fairness actually needs.
 *  Shared with lib/compliance-audit.ts, which draws the same way. */
export function shuffle<T>(items: T[]): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

/** Weekly/fortnightly anchor on a weekday; monthly/quarterly on a day-of-month. */
function onAnchor(date: string, cfg: SurpriseConfig): boolean {
  const d = new Date(date + "T00:00:00Z");
  return cfg.intervalDays <= 14 ? d.getUTCDay() === cfg.anchorDay : d.getUTCDate() === cfg.anchorDay;
}

/** First anchor date strictly after `after` that is also at least
 *  (intervalDays - 6) days later. The gap is what makes fortnightly skip a
 *  week and monthly skip to next month even after an off-schedule manual
 *  draw — otherwise "draw now" on the 3rd plus an anchor on the 15th would
 *  test two rounds inside a fortnight. */
export function nextRunAfter(after: string, cfg: SurpriseConfig): string {
  let d = addDays(after, Math.max(1, cfg.intervalDays - 6));
  for (let i = 0; i < 400 && !onAnchor(d, cfg); i++) d = addDays(d, 1);
  return d;
}

/** When the next automatic round fires. Never drawn → the first anchor on or
 *  after today, so switching the mode on never tests anyone the same minute. */
export function nextRunOn(last: Pick<ISurpriseDraw, "drawnOn"> | null, cfg: SurpriseConfig, today = todayStr()): string {
  if (last) return nextRunAfter(last.drawnOn, cfg);
  let d = today;
  for (let i = 0; i < 400 && !onAnchor(d, cfg); i++) d = addDays(d, 1);
  return d;
}

/** Latest round per control in a project, keyed by controlId. This is what
 *  every status computation needs in order to know who is currently on the
 *  hook — load it once per request and hand it to buildMatrix/computeCellStatus. */
export async function latestDraws(projectId: Types.ObjectId): Promise<DrawLookup> {
  const rows = await SurpriseDraw.aggregate<{ _id: Types.ObjectId; doc: ISurpriseDraw }>([
    { $match: { projectId } },
    { $sort: { drawnAt: -1 } },
    { $group: { _id: "$controlId", doc: { $first: "$$ROOT" } } },
  ]);
  return new Map(rows.map((r) => [r._id.toString(), r.doc]));
}

export class SurpriseError extends Error {}

/** Runs one round for one control.
 *
 *  The cooldown is a HARD constraint: anyone drawn inside it is removed from
 *  the pool before the shuffle, which is the same as "re-run until nobody in
 *  cooldown is chosen" — just without the re-running. If that leaves nobody,
 *  the round is recorded empty; it never bends the rule to fill the quota.
 *
 *  Returns null when nothing should happen (mode off, not due yet, nobody in
 *  scope). Throws SurpriseError only for a forced draw the caller cannot have
 *  — e.g. one already drawn today. */
export async function runSurpriseDraw(
  control: IComplianceControl,
  opts: { force?: boolean; drawnBy?: string } = {}
): Promise<ISurpriseDraw | null> {
  const cfg = surpriseConfig(control);
  if (!cfg.enabled) return null;

  const today = todayStr();
  const last = await SurpriseDraw.findOne({ controlId: control._id }).sort({ drawnAt: -1 });
  if (last?.drawnOn === today) {
    if (opts.force) throw new SurpriseError("A round was already drawn today for this control");
    return null;
  }
  if (!opts.force && today < nextRunOn(last, cfg, today)) return null;

  const employees = await Employee.find({ projectId: control.projectId, status: "active" });
  const covered = employees.filter((e) => controlApplies(control, e));
  if (!covered.length) {
    if (opts.force) throw new SurpriseError("Nobody active is covered by this control");
    return null;
  }

  // The rotation is everyone covered — minus, with requireBaseline, anyone
  // who still owes a first-time test. They get asked for that instead.
  let pool = covered;
  if (cfg.requireBaseline) {
    const withBaseline = new Set(
      (await ComplianceRecord.find({
        controlId: control._id,
        approvalStatus: "approved",
        employeeId: { $in: covered.map((e) => e._id) },
      }).distinct("employeeId")).map((id) => id.toString())
    );
    pool = covered.filter((e) => withBaseline.has(e._id.toString()));
  }

  const recent = await SurpriseDraw.find({
    controlId: control._id,
    drawnOn: { $gte: addDays(today, -cfg.cooldownDays) },
  }).select("employeeIds");
  const cooling = new Set(recent.flatMap((d) => d.employeeIds.map((id) => id.toString())));
  const eligible = pool.filter((e) => !cooling.has(e._id.toString()));

  const target = pool.length ? Math.max(1, Math.ceil((pool.length * cfg.percent) / 100)) : 0;
  const picked = shuffle(eligible).slice(0, target);

  // An empty round is still a round: it records that the interval ran and
  // nobody was eligible, so the tab can say so and the sweep won't retry daily.
  return SurpriseDraw.create({
    projectId: control.projectId,
    controlId: control._id,
    drawnAt: new Date(),
    drawnOn: today,
    // Results are owed before the next scheduled round.
    dueBy: nextRunAfter(today, cfg),
    employeeIds: picked.map((e) => e._id),
    poolSize: pool.length,
    eligibleCount: eligible.length,
    drawnBy: opts.drawnBy ? new Types.ObjectId(opts.drawnBy) : undefined,
  });
}

export type SurpriseRowStatus = "pending" | "submitted" | "cleared" | "failed";

export interface SurpriseRow {
  employeeId: string;
  name: string;
  jobRole: string;
  email?: string;
  phone?: string;
  status: SurpriseRowStatus;
  completedAt?: string;
  result?: string;
  daysLeft: number; // negative = past the due date
}

/** Who in a draw has actually produced a result. Derived from live records —
 *  a check counts if it is dated on or after the draw, so an old test can't be
 *  passed off as the surprise one. */
export async function drawRows(draw: ISurpriseDraw): Promise<SurpriseRow[]> {
  const [employees, records] = await Promise.all([
    Employee.find({ _id: { $in: draw.employeeIds } }),
    ComplianceRecord.find({
      controlId: draw.controlId,
      employeeId: { $in: draw.employeeIds },
      completedAt: { $gte: draw.drawnOn },
    }).sort({ completedAt: 1 }),
  ]);
  const byEmployee = new Map(records.map((r) => [r.employeeId.toString(), r]));
  const daysLeft = diffDays(draw.dueBy, todayStr());

  // Preserve the drawn order so the CSV matches what was shared with the lab.
  const byId = new Map(employees.map((e) => [e._id.toString(), e]));
  return draw.employeeIds.flatMap((id) => {
    const e = byId.get(id.toString());
    if (!e) return []; // employee deleted since the draw
    const rec = byEmployee.get(id.toString());
    const status: SurpriseRowStatus = !rec
      ? "pending"
      : rec.result === "fail"
        ? "failed"
        : rec.approvalStatus === "approved"
          ? "cleared"
          : "submitted";
    return [{
      employeeId: e._id.toString(),
      name: e.name,
      jobRole: e.jobRole,
      email: e.email,
      phone: e.phone,
      status,
      completedAt: rec?.completedAt,
      result: rec?.result,
      daysLeft,
    }];
  });
}
