import type { Types } from "mongoose";
import { Attendance, Employee, LeaveRequest, RosterDay, type IEmployee } from "./models";
import { driverDay } from "./driver-day";
import { addDays } from "./compliance";
import { parseShiftRange } from "./shift";
import { canonicalJobRole } from "./constants";

/* Depot tasks in the driver portal: what a Depot Ops specialist sees for one
 * shift (a project shift template on a date). Drivers do Chronomaster and
 * Alertmeter themselves; the depot specialist does the breathalyzer, gives
 * out and takes back car keys. */

export const isDepotOps = (e: Pick<IEmployee, "jobRole">) => canonicalJobRole(e.jobRole ?? "") === "Depot Ops";
const isDriver = (e: Pick<IEmployee, "jobRole">) => canonicalJobRole(e.jobRole ?? "") === "Driver";

const startMin = (s?: string | null) => {
  const r = parseShiftRange(s ?? "");
  return r ? Math.round((r.startHour % 24) * 60) : null;
};
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/** "Shift 2" for the project's second template. */
export const shiftLabel = (templates: string[], t: string) => {
  const i = templates.indexOf(t);
  return i >= 0 ? `Shift ${i + 1}` : t;
};

/** The template a worked shift belongs to: same start time, else the nearest
 *  start (so 23:00-07:30 sits with 23:00-08:00 and 07:00-16:00 with 08:00-17:00). */
export function templateOf(templates: string[], shift?: string | null): string | null {
  const s = startMin(shift);
  if (s == null || !templates.length) return null;
  let best: string | null = null, gap = Infinity;
  for (const t of templates) {
    const ts = startMin(t);
    if (ts == null) continue;
    const d = Math.min(Math.abs(ts - s), 1440 - Math.abs(ts - s));
    if (d < gap) { gap = d; best = t; }
  }
  return best;
}

/** Date a template's shift belongs to right now: an overnight shift that is
 *  still running after midnight belongs to yesterday. */
export function autoDate(template: string, today: string, time: string) {
  const r = parseShiftRange(template);
  if (!r) return today;
  const end = Math.round((r.endHour % 24) * 60), start = Math.round(r.startHour * 60) % 1440;
  return end <= start && toMin(time) < end ? addDays(today, -1) : today;
}

/** The shift running now (the most recently started one), else the next to start. */
export function currentTemplate(templates: string[], time: string): string | undefined {
  const now = toMin(time);
  let best: string | undefined, since = Infinity;
  for (const t of templates) {
    const r = parseShiftRange(t);
    if (!r) continue;
    const start = Math.round(r.startHour * 60) % 1440;
    const len = Math.round((r.endHour - r.startHour) * 60);
    const ago = (now - start + 1440) % 1440;
    if (ago < len && ago < since) { since = ago; best = t; }
  }
  if (best) return best;
  // Between shifts: the next one to start.
  return [...templates].sort((a, b) => ((startMin(a)! - now + 1440) % 1440) - ((startMin(b)! - now + 1440) % 1440))[0];
}

export type BreathRow = {
  employeeId: string; name: string; ldap: string; cohort: string;
  /** leave = on leave that day; chrono = not clocked in; alert = no Alertmeter photo; ready = waiting for the test; done. */
  state: "leave" | "chrono" | "alert" | "ready" | "done";
  leave?: string;
  markId?: string; checkIn?: string; markedBy?: string;
  proofAt?: string; proofOffset?: number; driverAlertMeter?: string; hasPhoto: boolean;
  breathResult?: "negative" | "positive"; breathAt?: string; breathBy?: string;
  /** Recorded outside the depot flow (old Daily check / staff screen): shown, not changeable here. */
  locked: boolean;
};

const cohortShort = (c?: string) => {
  const m = /(\d+)/.exec(c ?? "");
  return m ? `C${m[1]}` : "";
};

/** Drivers on one shift: everyone working it that day, plus those on leave
 *  from it, plus anyone who clocked in on it. */
export async function shiftDrivers(projectId: Types.ObjectId, templates: string[], template: string, date: string, tz: string) {
  const [emps, plans, leaves, marks] = await Promise.all([
    Employee.find({ projectId, status: "active" }).select("name ldap cohort jobRole shiftTiming weeklyPattern").lean(),
    RosterDay.find({ projectId, date }).select("employeeId kind shift ot").lean(),
    LeaveRequest.find({ projectId, status: "approved", startDate: { $lte: date }, endDate: { $gte: date } })
      .select("employeeId categoryName").lean(),
    Attendance.find({ projectId, date })
      .select("employeeId status checkIn shift source markedBy driverProof driverProofAt driverAlertMeter breathalyzerValue breathResult breathAt breathBy")
      .lean(),
  ]);
  const planOf = new Map(plans.map((p) => [String(p.employeeId), p]));
  const leaveOf = new Map(leaves.map((l) => [String(l.employeeId), l]));
  const markOf = new Map(marks.map((m) => [String(m.employeeId), m]));
  const time = (d?: Date | null) =>
    d ? new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d) : undefined;
  const tStart = startMin(template)!;

  const rows: BreathRow[] = [];
  for (const e of emps) {
    const id = String(e._id);
    const mark = markOf.get(id);
    if (!isDriver(e) && !mark?.checkIn) continue;
    if (isDepotOps(e)) continue;
    const plan = planOf.get(id);
    const leave = leaveOf.get(id);
    const day = driverDay(date, e, plan, !!leave);
    const weekly = e.weeklyPattern?.[(new Date(date + "T00:00:00Z").getUTCDay() + 6) % 7];
    const base = (plan?.kind === "work" ? plan.shift : undefined) || (weekly && weekly !== "WO" ? weekly : e.shiftTiming);
    const onLeave = !!leave || (plan && ["vacation", "sick"].includes(plan.kind));
    const worked = mark?.shift || (day.working ? day.shift : onLeave ? base : null);
    if (!worked || templateOf(templates, worked) !== template) continue;
    if (!day.working && !onLeave && !mark?.checkIn) continue;

    const portal = mark?.source === "portal";
    const proofAt = time(mark?.driverProofAt);
    let proofOffset: number | undefined;
    if (proofAt) {
      let off = toMin(proofAt) - tStart;
      if (off > 720) off -= 1440; else if (off < -720) off += 1440;
      proofOffset = off;
    }
    const breathResult = (mark?.breathResult as "negative" | "positive" | undefined)
      ?? (mark?.breathalyzerValue != null ? (mark.breathalyzerValue > 0 ? "positive" : "negative") : undefined);
    const state: BreathRow["state"] = onLeave && !mark?.checkIn ? "leave"
      : breathResult ? "done"
      : !mark?.checkIn ? "chrono"
      : !mark.driverProof ? "alert" : "ready";
    rows.push({
      employeeId: id, name: e.name, ldap: e.ldap ?? "", cohort: cohortShort(e.cohort),
      state,
      leave: state === "leave" ? (leave?.categoryName || (plan?.kind === "sick" ? "Sick leave" : "Vacation")) : undefined,
      markId: mark ? String(mark._id) : undefined,
      checkIn: mark?.checkIn ?? undefined,
      proofAt, proofOffset,
      driverAlertMeter: mark?.driverAlertMeter ?? undefined,
      hasPhoto: !!mark?.driverProof,
      breathResult,
      breathAt: time(mark?.breathAt),
      breathBy: mark?.breathBy ?? undefined,
      locked: !portal || (!!breathResult && !mark?.breathResult),
    });
  }
  const order = { ready: 0, alert: 1, chrono: 2, done: 3, leave: 4 } as const;
  rows.sort((a, b) => order[a.state] - order[b.state] || a.name.localeCompare(b.name));
  return rows;
}

