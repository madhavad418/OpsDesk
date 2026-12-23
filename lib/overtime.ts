import ExcelJS from "exceljs";
import { Attendance, Employee, type IProject } from "./models";
import { ATTENDANCE_LABELS, type AttendanceStatus } from "./constants";
import { normalizeShift, overtimeOf, workedHours } from "./shift";
import { plannedDays } from "./roster-attendance";
import { driverDay } from "./driver-day";

/* Overtime report — who did overtime, which day, which shift, how long.
 *
 * Two kinds, both per person-day:
 *  • Overtime shift — a day the Shift Roster Plan marks OT (an extra shift).
 *    All of it is overtime, but only the working hours: check-in → check-out
 *    minus the meal break, or the planned shift length minus the meal break
 *    when there is no check-out (9 h shift = 8 h work + 1 h meal → 8 h).
 *    Counted once the person is marked present / late / half day.
 *  • Day-off work — worked on a day that wasn't a scheduled work day (a day
 *    off or holiday in the roster, or the weekly pattern's day off) and not
 *    marked OT. All of it is overtime, counted the same way as an OT shift.
 *  • Extra time — a normal shift that ran ≥ 15 min longer than planned
 *    (check-in → check-out against the shift's length), or the overtime the
 *    manager entered as productive hours over 8 h — whichever is larger. */

export const OT_GROUP_OTHER = "__other__";
const WORKED = new Set(["present", "late", "half_day"]);
const EXTRA_MIN_THRESHOLD = 15;
/** Every full shift has a 1-hour unpaid meal break; only working hours count. */
const MEAL_BREAK_MINUTES = 60;
/** Shorter stretches than this (e.g. a 4 h half shift) have no meal break. */
const MEAL_BREAK_AFTER_HOURS = 6;
/** Working hours in a span: the recorded break, else the standard meal break. */
const lessMeal = (spanH: number | null, breakMinutes?: number | null) =>
  spanH == null ? null
  : Math.max(0, spanH - (breakMinutes ? breakMinutes : spanH > MEAL_BREAK_AFTER_HOURS ? MEAL_BREAK_MINUTES : 0) / 60);

export type OvertimeRow = {
  date: string;
  employeeId: string;
  name: string;
  ldap: string;
  jobRole: string;
  shift: string; // "11:00-20:00"
  group: string; // shift-filter key (normalized shift, or OT_GROUP_OTHER)
  type: "Overtime shift" | "Day-off work" | "Extra time";
  status: string; // Worked, Absent, Planned, Not marked, On leave…
  checkIn?: string;
  checkOut?: string;
  plannedMinutes?: number;
  actualMinutes?: number;
  overtimeMinutes: number; // counted overtime (0 when not worked)
  basis: string; // how overtimeMinutes was worked out
  approval?: string;
};

export type OvertimePerson = {
  employeeId: string; name: string; ldap: string; jobRole: string;
  otShiftsWorked: number; otShiftsPlanned: number; otShiftsMissed: number;
  dayOffDays: number; extraDays: number; overtimeMinutes: number; shifts: string[];
};

export type OvertimeReport = {
  from: string; to: string; today: string;
  rows: OvertimeRow[];
  people: OvertimePerson[];
  byShift: { shift: string; people: number; otShifts: number; dayOffDays: number; extraDays: number; overtimeMinutes: number }[];
  byDay: { date: string; people: number; overtimeMinutes: number }[];
  totals: { people: number; otShiftsWorked: number; otShiftsPlanned: number; dayOffDays: number; extraDays: number; overtimeMinutes: number };
};

const mins = (h: number | null | undefined) => (h == null ? undefined : Math.round(h * 60));
/** Length of a "HH:MM-HH:MM" shift in hours (overnight wraps). */
function shiftLength(shift: string) {
  const s = normalizeShift(shift);
  return /^\d{2}:\d{2}-\d{2}:\d{2}$/.test(s) ? workedHours(s.slice(0, 5), s.slice(6, 11), 0) : null;
}
export const hhmm = (m: number) => `${Math.floor(m / 60)}:${String(Math.round(m % 60)).padStart(2, "0")}`;

export async function overtimeReport(project: IProject, from: string, to: string, today: string): Promise<OvertimeReport> {
  const templates = [...new Set((project.shiftTemplates ?? []).map((t) => normalizeShift(t)).filter(Boolean))];
  const groupOf = (s: string) => {
    const k = normalizeShift(s);
    return templates.length && !templates.includes(k) ? OT_GROUP_OTHER : k || OT_GROUP_OTHER;
  };
  const [plan, marks] = await Promise.all([
    plannedDays(project._id, from, to),
    Attendance.find({ projectId: project._id, date: { $gte: from, $lte: to } })
      .select("employeeId date status shift checkIn checkOut breakMinutes productiveHours shiftHours trainingMinutes fullDayTraining approvalStatus")
      .lean(),
  ]);
  const markOf = new Map(marks.map((a) => [`${a.employeeId}|${a.date}`, a]));

  type Draft = Omit<OvertimeRow, "name" | "ldap" | "jobRole">;
  const drafts: Draft[] = [];

  // 1. Overtime shifts from the roster plan.
  for (const [emp, days] of plan) {
    for (const [date, p] of days) {
      if (!p.ot || p.kind !== "work") continue;
      const a = markOf.get(`${emp}|${date}`);
      const shift = normalizeShift(a?.shift || p.shift || "");
      const planned = shiftLength(shift);
      const actual = a?.checkIn && a?.checkOut ? lessMeal(workedHours(a.checkIn, a.checkOut, 0), a.breakMinutes) : null;
      const work = lessMeal(planned);
      const worked = !!a && WORKED.has(a.status);
      const status = worked ? "Worked"
        : a ? ATTENDANCE_LABELS[a.status as AttendanceStatus] ?? a.status
        : date > today ? "Planned" : date === today ? "Today" : "Not marked";
      drafts.push({
        date, employeeId: emp, shift, group: groupOf(shift), type: "Overtime shift", status,
        checkIn: a?.checkIn ?? undefined, checkOut: a?.checkOut ?? undefined,
        plannedMinutes: mins(planned), actualMinutes: mins(actual),
        overtimeMinutes: worked ? (mins(actual) ?? mins(work) ?? 0) : 0,
        basis: !worked ? "Not worked (not counted)" : actual != null ? "Check-in → check-out, less meal break" : "Planned shift, less meal break",
        approval: a?.approvalStatus,
      });
    }
  }

  // 2. Worked on a day off (not marked OT) → the whole shift;
  // 3. otherwise extra time on a normal shift.
  const otKeys = new Set(drafts.map((d) => `${d.employeeId}|${d.date}`));
  const patterns = new Map((await Employee.find({ _id: { $in: [...new Set(marks.map((a) => String(a.employeeId)))] } })
    .select("weeklyPattern shiftTiming").lean()).map((e) => [String(e._id), e]));
  for (const a of marks) {
    const key = `${a.employeeId}|${a.date}`;
    if (otKeys.has(key) || !WORKED.has(a.status)) continue;
    const p = plan.get(String(a.employeeId))?.get(a.date);
    const shift = normalizeShift(a.shift || p?.shift || "");
    const planned = shiftLength(shift);
    const emp = patterns.get(String(a.employeeId));
    const scheduledOff = p ? p.kind === "off" || p.kind === "holiday" : !!emp && !driverDay(a.date, emp, null).working;
    if (scheduledOff) {
      const actual = a.checkIn && a.checkOut ? lessMeal(workedHours(a.checkIn, a.checkOut, 0), a.breakMinutes) : null;
      drafts.push({
        date: a.date, employeeId: String(a.employeeId), shift, group: groupOf(shift), type: "Day-off work", status: "Worked",
        checkIn: a.checkIn ?? undefined, checkOut: a.checkOut ?? undefined,
        plannedMinutes: mins(planned), actualMinutes: mins(actual),
        overtimeMinutes: mins(actual) ?? mins(lessMeal(planned)) ?? 0,
        basis: `${p?.kind === "holiday" ? "Holiday" : "Day off"} worked · ${actual != null ? "check-in → check-out" : "planned shift"}, less meal break`,
        approval: a.approvalStatus,
      });
      continue;
    }
    const gross = a.checkIn && a.checkOut ? workedHours(a.checkIn, a.checkOut, 0) : null;
    const fromClock = gross != null && planned != null ? Math.round((gross - planned) * 60) : 0;
    const fromHours = mins(overtimeOf(a)) ?? 0;
    const extra = Math.max(fromClock, fromHours);
    if (extra < EXTRA_MIN_THRESHOLD) continue;
    drafts.push({
      date: a.date, employeeId: String(a.employeeId), shift, group: groupOf(shift), type: "Extra time", status: "Worked",
      checkIn: a.checkIn ?? undefined, checkOut: a.checkOut ?? undefined,
      plannedMinutes: mins(planned), actualMinutes: mins(gross),
      overtimeMinutes: extra,
      basis: fromHours >= fromClock ? "Productive hours over 8 h" : "Stayed past the planned shift",
      approval: a.approvalStatus,
    });
  }

  const emps = await Employee.find({ _id: { $in: [...new Set(drafts.map((d) => d.employeeId))] } })
    .select("name ldap jobRole").lean();
  const who = new Map(emps.map((e) => [String(e._id), e]));
  const rows: OvertimeRow[] = drafts
    .map((d) => {
      const e = who.get(d.employeeId);
      return { ...d, name: e?.name ?? "(removed)", ldap: e?.ldap ?? "", jobRole: e?.jobRole ?? "" };
    })
    .sort((a, b) => b.date.localeCompare(a.date) || a.shift.localeCompare(b.shift) || a.name.localeCompare(b.name));

  const people = new Map<string, OvertimePerson>();
  for (const r of rows) {
    const p = people.get(r.employeeId) ?? {
      employeeId: r.employeeId, name: r.name, ldap: r.ldap, jobRole: r.jobRole,
      otShiftsWorked: 0, otShiftsPlanned: 0, otShiftsMissed: 0, dayOffDays: 0, extraDays: 0, overtimeMinutes: 0, shifts: [],
    };
    if (r.type === "Extra time") p.extraDays++;
    else if (r.type === "Day-off work") p.dayOffDays++;
    else if (r.status === "Worked") p.otShiftsWorked++;
    else if (r.status === "Planned" || r.status === "Today") p.otShiftsPlanned++;
    else p.otShiftsMissed++;
    p.overtimeMinutes += r.overtimeMinutes;
    if (r.shift && !p.shifts.includes(r.shift)) p.shifts.push(r.shift);
    people.set(r.employeeId, p);
  }
  const counted = rows.filter((r) => r.overtimeMinutes > 0);
  const byShiftMap = new Map<string, { ids: Set<string>; otShifts: number; dayOffDays: number; extraDays: number; overtimeMinutes: number }>();
  const byDayMap = new Map<string, { ids: Set<string>; overtimeMinutes: number }>();
  for (const r of counted) {
    const s = byShiftMap.get(r.shift || "—") ?? { ids: new Set(), otShifts: 0, dayOffDays: 0, extraDays: 0, overtimeMinutes: 0 };
    s.ids.add(r.employeeId);
    if (r.type === "Overtime shift") s.otShifts++; else if (r.type === "Day-off work") s.dayOffDays++; else s.extraDays++;
    s.overtimeMinutes += r.overtimeMinutes;
    byShiftMap.set(r.shift || "—", s);
    const d = byDayMap.get(r.date) ?? { ids: new Set(), overtimeMinutes: 0 };
    d.ids.add(r.employeeId); d.overtimeMinutes += r.overtimeMinutes;
    byDayMap.set(r.date, d);
  }
  const order = (s: string) => (templates.includes(s) ? templates.indexOf(s) : 99);
  const list = [...people.values()].sort((a, b) => b.overtimeMinutes - a.overtimeMinutes || a.name.localeCompare(b.name));
  return {
    from, to, today, rows, people: list,
    byShift: [...byShiftMap].map(([shift, s]) => ({ shift, people: s.ids.size, otShifts: s.otShifts, dayOffDays: s.dayOffDays, extraDays: s.extraDays, overtimeMinutes: s.overtimeMinutes }))
      .sort((a, b) => order(a.shift) - order(b.shift) || a.shift.localeCompare(b.shift)),
    byDay: [...byDayMap].map(([date, d]) => ({ date, people: d.ids.size, overtimeMinutes: d.overtimeMinutes })).sort((a, b) => a.date.localeCompare(b.date)),
    totals: {
      people: new Set(counted.map((r) => r.employeeId)).size,
      otShiftsWorked: list.reduce((n, p) => n + p.otShiftsWorked, 0),
      otShiftsPlanned: list.reduce((n, p) => n + p.otShiftsPlanned, 0),
      dayOffDays: list.reduce((n, p) => n + p.dayOffDays, 0),
      extraDays: list.reduce((n, p) => n + p.extraDays, 0),
      overtimeMinutes: list.reduce((n, p) => n + p.overtimeMinutes, 0),
    },
  };
}

/* ------------------------------ Downloads ------------------------------ */

const weekday = (d: string) => new Date(d + "T12:00:00Z").toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" });
const hrs = (m?: number) => (m == null ? null : Math.round((m / 60) * 100) / 100);

export const DETAIL_COLUMNS: { header: string; width: number; get: (r: OvertimeRow) => string | number | null }[] = [
  { header: "Date", width: 11, get: (r) => r.date },
  { header: "Day", width: 6, get: (r) => weekday(r.date) },
  { header: "Name", width: 26, get: (r) => r.name },
  { header: "LDAP", width: 16, get: (r) => r.ldap },
  { header: "Role", width: 11, get: (r) => r.jobRole },
  { header: "Shift", width: 13, get: (r) => r.shift },
  { header: "Type", width: 15, get: (r) => r.type },
  { header: "Status", width: 11, get: (r) => r.status },
  { header: "Check-in", width: 9, get: (r) => r.checkIn ?? null },
  { header: "Check-out", width: 9, get: (r) => r.checkOut ?? null },
  { header: "Planned hours", width: 9, get: (r) => hrs(r.plannedMinutes) },
  { header: "Actual hours", width: 9, get: (r) => hrs(r.actualMinutes) },
  { header: "Overtime (h:mm)", width: 10, get: (r) => hhmm(r.overtimeMinutes) },
  { header: "Overtime minutes", width: 10, get: (r) => r.overtimeMinutes },
  { header: "Overtime hours", width: 9, get: (r) => hrs(r.overtimeMinutes) },
  { header: "Basis", width: 26, get: (r) => r.basis },
  { header: "Approval", width: 10, get: (r) => r.approval ?? null },
];

export function overtimeCsv(rep: OvertimeReport) {
  const q = (v: unknown) => {
    const s = v == null ? "" : String(v);
    return /[",\n\r]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? "'" : "") + s.replace(/"/g, '""')}"` : s;
  };
  const lines = [DETAIL_COLUMNS.map((c) => q(c.header)).join(",")];
  for (const r of rep.rows) lines.push(DETAIL_COLUMNS.map((c) => q(c.get(r))).join(","));
  return "\uFEFF" + lines.join("\r\n") + "\r\n";
}

export async function overtimeWorkbook(rep: OvertimeReport, projectName: string, generatedBy: string) {
  const wb = new ExcelJS.Workbook();
  wb.creator = "JSAN OpsDesk";
  const head = (ws: ExcelJS.Worksheet, row: number) => {
    const r = ws.getRow(row);
    r.font = { bold: true, color: { argb: "FFFFFFFF" } };
    r.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF03548B" } };
    r.alignment = { vertical: "middle", wrapText: true };
  };
  const title = (ws: ExcelJS.Worksheet, text: string) => {
    ws.getCell("A1").value = text;
    ws.getCell("A1").font = { bold: true, size: 14 };
    ws.getCell("A2").value = `${projectName} · ${rep.from} to ${rep.to} · generated ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC by ${generatedBy}`;
    ws.getCell("A2").font = { color: { argb: "FF64748B" } };
  };

  // Summary: totals + every person.
  const sum = wb.addWorksheet("Summary", { views: [{ state: "frozen", ySplit: 10 }] });
  title(sum, "Overtime summary");
  const t = rep.totals;
  [["People with overtime", t.people], ["Overtime shifts worked", t.otShiftsWorked], ["Days off worked", t.dayOffDays], ["Extra-time days", t.extraDays],
    ["Total overtime (h:mm)", hhmm(t.overtimeMinutes)], ["Overtime shifts still planned", t.otShiftsPlanned]]
    .forEach(([k, v], i) => { sum.getCell(`A${3 + i}`).value = k; sum.getCell(`B${3 + i}`).value = v; sum.getCell(`A${3 + i}`).font = { bold: true }; });
  const pCols = ["Name", "LDAP", "Role", "Shifts", "OT shifts worked", "Days off worked", "Extra-time days", "Overtime (h:mm)", "Overtime hours", "Overtime minutes", "OT shifts missed", "OT shifts planned"];
  sum.getRow(10).values = pCols;
  head(sum, 10);
  rep.people.forEach((p, i) => {
    sum.getRow(11 + i).values = [p.name, p.ldap, p.jobRole, p.shifts.join(", "), p.otShiftsWorked, p.dayOffDays, p.extraDays,
      hhmm(p.overtimeMinutes), hrs(p.overtimeMinutes), p.overtimeMinutes, p.otShiftsMissed, p.otShiftsPlanned];
  });
  [26, 16, 11, 26, 10, 10, 10, 11, 10, 10, 10, 10].forEach((w, i) => (sum.getColumn(i + 1).width = w));
  sum.autoFilter = { from: { row: 10, column: 1 }, to: { row: 10, column: pCols.length } };

  // By shift.
  const bs = wb.addWorksheet("By shift");
  title(bs, "Overtime by shift");
  bs.getRow(4).values = ["Shift", "People", "OT shifts worked", "Days off worked", "Extra-time days", "Overtime (h:mm)", "Overtime hours"];
  head(bs, 4);
  rep.byShift.forEach((s, i) => { bs.getRow(5 + i).values = [s.shift, s.people, s.otShifts, s.dayOffDays, s.extraDays, hhmm(s.overtimeMinutes), hrs(s.overtimeMinutes)]; });
  [14, 9, 12, 12, 12, 12, 11].forEach((w, i) => (bs.getColumn(i + 1).width = w));

  // By day.
  const bd = wb.addWorksheet("By day");
  title(bd, "Overtime by day");
  bd.getRow(4).values = ["Date", "Day", "People", "Overtime (h:mm)", "Overtime hours"];
  head(bd, 4);
  rep.byDay.forEach((d, i) => { bd.getRow(5 + i).values = [d.date, weekday(d.date), d.people, hhmm(d.overtimeMinutes), hrs(d.overtimeMinutes)]; });
  [11, 6, 9, 12, 11].forEach((w, i) => (bd.getColumn(i + 1).width = w));

  // Every record.
  const det = wb.addWorksheet("Details", { views: [{ state: "frozen", ySplit: 4 }] });
  title(det, "Overtime details — every person-day");
  det.getRow(4).values = DETAIL_COLUMNS.map((c) => c.header);
  head(det, 4);
  rep.rows.forEach((r, i) => { det.getRow(5 + i).values = DETAIL_COLUMNS.map((c) => c.get(r)); });
  DETAIL_COLUMNS.forEach((c, i) => (det.getColumn(i + 1).width = c.width));
  det.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4, column: DETAIL_COLUMNS.length } };

  return Buffer.from(await wb.xlsx.writeBuffer());
}
