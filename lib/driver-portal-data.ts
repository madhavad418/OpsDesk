import mongoose, { Schema, model, models, type Types } from "mongoose";
import { Attendance, Employee, LeaveCategory, LeaveRequest, RosterDay, TeamShift, type IEmployee } from "./models";
import { ShiftConfirmation } from "./daily-items";
import { addDays } from "./compliance";
import { holidaysBetween } from "./holidays-es";

/* Data for the driver portal (/checkin) — the same views the Google Daily
 * check showed drivers: a 6-week schedule, a month calendar with what was
 * worked, the shift team, and vacation days taken. Everything is read from
 * OpsDesk's own roster, leave and attendance records. */

export type DayKind = "work" | "off" | "holiday" | "vacation" | "sick" | "leave";
export type PortalDay = {
  date: string;
  kind: DayKind;
  shift?: string; // "11:00-20:00" when working
  base?: string; // the shift this day would normally be (for "Vacation instead of …")
  ot: boolean;
  holiday?: string; // public holiday name
  confirmed?: boolean;
  /** What the day would have been without leave (vacation over a day off isn't a vacation day). */
  under?: DayKind;
};
export type MonthDay = PortalDay & { status?: string; checkIn?: string; checkOut?: string; approval?: string };

type Leave = { startDate: string; endDate: string; categoryName?: string; type?: string };
const leaveKind = (l: Leave): DayKind =>
  /vacation|vacaci/i.test(l.categoryName ?? "") || l.type === "annual" ? "vacation"
  : /sick|medical|incapacity/i.test(l.categoryName ?? "") || l.type === "sick" ? "sick" : "leave";

export const mondayOf = (date: string) => addDays(date, -((new Date(date + "T00:00:00Z").getUTCDay() + 6) % 7));

function weeklyBase(e: IEmployee, date: string) {
  const w = e.weeklyPattern?.[(new Date(date + "T00:00:00Z").getUTCDay() + 6) % 7];
  return { off: w === "WO", shift: w && w !== "WO" ? w : e.shiftTiming || undefined };
}

async function daysFor(e: IEmployee, projectId: Types.ObjectId, from: string, to: string): Promise<PortalDay[]> {
  const [plans, leaves] = await Promise.all([
    RosterDay.find({ projectId, employeeId: e._id, date: { $gte: from, $lte: to } }).lean(),
    LeaveRequest.find({ projectId, employeeId: e._id, status: "approved", startDate: { $lte: to }, endDate: { $gte: from } })
      .select("startDate endDate categoryName type").lean(),
  ]);
  const holidays = holidaysBetween(from, to);
  const byDate = new Map(plans.map((p) => [p.date, p]));
  const out: PortalDay[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const plan = byDate.get(d);
    const weekly = weeklyBase(e, d);
    const leave = leaves.find((l) => l.startDate <= d && l.endDate >= d) as Leave | undefined;
    const base = plan?.kind === "work" ? plan.shift || weekly.shift : weekly.shift;
    let under: DayKind = plan ? plan.kind : weekly.off ? "off" : "work";
    if (under === "work" && !plan && !base) under = "off";
    const kind: DayKind = leave ? leaveKind(leave) : under;
    out.push({
      date: d, kind, base, under,
      shift: kind === "work" ? (plan?.shift || weekly.shift) : undefined,
      ot: kind === "work" && !!plan?.ot,
      holiday: holidays[d],
    });
  }
  return out;
}

/** Monday of this week + 6 weeks, with each day's shift confirmation. */
export async function portalWeeks(e: IEmployee, projectId: Types.ObjectId, today: string) {
  const from = mondayOf(today), to = addDays(from, 41);
  const [days, confirmations] = await Promise.all([
    daysFor(e, projectId, from, to),
    ShiftConfirmation.find({ projectId, employeeId: e._id, date: { $gte: today, $lte: to } }).select("date shift ot").lean(),
  ]);
  for (const day of days) {
    const c = confirmations.find((x) => x.date === day.date);
    day.confirmed = !!c && day.kind === "work" && c.shift === day.shift && !!c.ot === day.ot;
  }
  return days;
}

/** One calendar month: plan plus what attendance recorded. */
export async function portalMonth(e: IEmployee, projectId: Types.ObjectId, month: string): Promise<MonthDay[]> {
  const from = `${month}-01`;
  const next = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1));
  const to = addDays(next.toISOString().slice(0, 10), -1);
  const [days, marks] = await Promise.all([
    daysFor(e, projectId, from, to),
    Attendance.find({ projectId, employeeId: e._id, date: { $gte: from, $lte: to } })
      .select("date status checkIn checkOut approvalStatus").lean(),
  ]);
  return days.map((d) => {
    const m = marks.find((x) => x.date === d.date);
    return m ? { ...d, status: m.status, checkIn: m.checkIn ?? undefined, checkOut: m.checkOut ?? undefined, approval: m.approvalStatus } : d;
  });
}

const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
/** Do two "HH:MM-HH:MM" shifts overlap (overnight shifts wrap past midnight)? */
function overlaps(a?: string, b?: string) {
  if (!a || !b || a.length < 11 || b.length < 11) return true;
  const span = (s: string): [number, number] => {
    const start = mins(s.slice(0, 5)); let end = mins(s.slice(6, 11));
    if (end <= start) end += 1440;
    return [start, end];
  };
  const [s1, e1] = span(a), [s2, e2] = span(b);
  return [0, 1440, -1440].some((k) => s1 < e2 + k && s2 + k < e1);
}

/** Who else is on shift that day: crew-mates from the planned team, and
 *  depot specialists whose hours overlap the driver's shift. */
export async function portalTeam(e: IEmployee, projectId: Types.ObjectId, date: string) {
  const own = (await RosterDay.findOne({ projectId, employeeId: e._id, date, kind: "work" }).select("shift").lean())?.shift
    || weeklyBase(e, date).shift;
  const [crewShift, depot] = await Promise.all([
    TeamShift.findOne({ projectId, date, planned: true, completionStatus: { $ne: "cancelled" }, "crew.employeeId": e._id })
      .select("crew code shift").lean(),
    Employee.find({ projectId, status: "active", jobRole: /depot/i }).select("name").lean(),
  ]);
  const depotDays = depot.length
    ? await RosterDay.find({ projectId, date, kind: "work", employeeId: { $in: depot.map((d) => d._id) } }).select("employeeId shift").lean()
    : [];
  const mates = crewShift
    ? await Employee.find({ _id: { $in: crewShift.crew.map((c) => c.employeeId).filter((id) => !id.equals(e._id)) } }).select("name").lean()
    : [];
  const short = (s?: string) => (s ? s.replace(/:00/g, "").replace("-", "–") : "");
  return {
    code: crewShift?.code,
    crew: mates.map((m) => ({ name: m.name, role: crewShift?.crew.find((c) => c.employeeId.equals(m._id))?.role || "Driver" })),
    depot: depotDays.filter((d) => overlaps(own, d.shift)).map((d) => ({
      name: depot.find((x) => x._id.equals(d.employeeId))?.name ?? "",
      shift: short(d.shift),
    })).filter((d) => d.name),
  };
}

/** Vacation days taken this year: approved vacation and roster vacation days,
 *  not counting days off or public holidays. */
export async function vacationSummary(e: IEmployee, projectId: Types.ObjectId, year: number) {
  const from = `${year}-01-01`, to = `${year}-12-31`;
  const days = await daysFor(e, projectId, from, to);
  // Only days that would otherwise have been worked count as vacation days.
  const vac = days.filter((d) => d.kind === "vacation" && !d.holiday && d.under !== "off" && d.under !== "holiday").map((d) => d.date);
  const ranges: { from: string; to: string; days: number }[] = [];
  for (const d of vac) {
    const last = ranges[ranges.length - 1];
    if (last && addDays(last.to, 1) === d) { last.to = d; last.days++; }
    else ranges.push({ from: d, to: d, days: 1 });
  }
  return { year, days: vac.length, ranges };
}

export async function leaveCategoriesFor(projectId: Types.ObjectId) {
  return (await LeaveCategory.find({ projectId, active: true }).sort({ order: 1 }).select("name").lean())
    .map((c) => ({ id: c._id.toString(), name: c.name }));
}

/** The driver's own leave requests from the last year, newest first. */
export async function myLeaves(e: IEmployee, projectId: Types.ObjectId, today: string) {
  const rows = await LeaveRequest.find({ projectId, employeeId: e._id, endDate: { $gte: addDays(today, -365) } })
    .sort({ createdAt: -1 }).limit(30)
    .select("categoryName type startDate endDate days status hrBy decisionNote reason createdAt").lean();
  return rows.map((l) => ({
    id: l._id.toString(), category: l.categoryName ?? l.type ?? "Leave", from: l.startDate, to: l.endDate,
    days: l.days, status: l.status, hrCleared: !!l.hrBy, note: l.decisionNote, reason: l.reason,
    createdAt: (l as unknown as { createdAt?: Date }).createdAt,
  }));
}

/* ------------------------- "Your schedule changed" ------------------------ */
/** The upcoming schedule as the driver last saw it, one entry per date
 *  ("work|11:00-20:00|ot", "off", "vacation"…). New dates join the baseline
 *  silently; a date whose entry differs is a change until the driver
 *  acknowledges it. */
const ScheduleSeenSchema = new Schema(
  {
    employeeId: { type: Schema.Types.ObjectId, required: true, unique: true },
    days: { type: Map, of: String, default: {} },
  },
  { timestamps: true },
);
export const ScheduleSeen =
  (models.ScheduleSeen as mongoose.Model<{ employeeId: Types.ObjectId; days: Map<string, string> }>) ??
  model("ScheduleSeen", ScheduleSeenSchema);

const sig = (d: Pick<PortalDay, "kind" | "shift" | "ot">) =>
  d.kind === "work" ? `work|${d.shift ?? ""}${d.ot ? "|ot" : ""}` : d.kind;
const unsig = (s: string) => {
  const [kind, shift, ot] = s.split("|");
  return { kind: kind as DayKind, shift: shift || undefined, ot: ot === "ot" };
};
export type ScheduleChange = {
  date: string;
  before: { kind: DayKind; shift?: string; ot: boolean };
  after: { kind: DayKind; shift?: string; ot: boolean };
};

export async function scheduleChanges(e: IEmployee, weeks: PortalDay[], today: string): Promise<ScheduleChange[]> {
  const seen = await ScheduleSeen.findOne({ employeeId: e._id }).lean();
  const old = new Map(Object.entries((seen?.days as unknown as Record<string, string>) ?? {}));
  const upcoming = weeks.filter((d) => d.date >= today);
  const changes: ScheduleChange[] = [];
  const next: Record<string, string> = {};
  for (const d of upcoming) {
    const now = sig(d), was = old.get(d.date);
    if (was && was !== now) {
      changes.push({ date: d.date, before: unsig(was), after: { kind: d.kind, shift: d.shift, ot: d.ot } });
      next[d.date] = was; // keep the old value until acknowledged
    } else next[d.date] = now;
  }
  // Save the baseline: past dates drop off, new dates are added as seen.
  const same = old.size === Object.keys(next).length && Object.entries(next).every(([k, v]) => old.get(k) === v);
  if (!same) await ScheduleSeen.updateOne({ employeeId: e._id }, { $set: { days: next } }, { upsert: true });
  return changes;
}

/** "Got it": the current schedule becomes the seen one. */
export async function acknowledgeSchedule(e: IEmployee, weeks: PortalDay[], today: string) {
  const days = Object.fromEntries(weeks.filter((d) => d.date >= today).map((d) => [d.date, sig(d)]));
  await ScheduleSeen.updateOne({ employeeId: e._id }, { $set: { days } }, { upsert: true });
}
