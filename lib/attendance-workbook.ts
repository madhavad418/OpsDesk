import ExcelJS from "exceljs";
import { Types } from "mongoose";
import { Attendance, Employee, User, type IProject } from "./models";
import { ATTENDANCE_LABELS, type AttendanceStatus } from "./constants";
import { normalizeShift, productiveOf, overtimeOf, workedHours } from "./shift";
import { dayRange } from "./roster-plan";
import { plannedDays } from "./roster-attendance";
import { planLabel, planVsActual } from "./plan-match";

/** Shiftwise attendance report — one workbook for a day or a date range.
 *
 *  Sheets:
 *   • Summary     — per day × shift: headcount, every status, hours.
 *   • All records — every person × day, every field (including the ones the
 *                   Attendance page never shows: who marked / approved it,
 *                   review notes, timestamps and the raw Daily check row).
 *   • One sheet per shift with the same columns.
 *
 *  Active team members with nothing saved for a day are listed as
 *  "Unmarked", so the report accounts for everyone, not just saved rows. */

export const ATTENDANCE_XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
export const ALL_SHIFTS = "__all__";
export const OTHER_SHIFT = "__other__";
const UNASSIGNED_SHIFT = "Unassigned shift";
const shiftLabel = (k: string) => (k === OTHER_SHIFT ? "Other shift" : k);

const NAVY = "FF1E2A4A";
const HEAD = "FF2A3B66";
const SECTION = "FFE8EDF7";
const WHITE = "FFFFFFFF";
const THIN = { style: "thin" as const, color: { argb: "FFD5DAE3" } };
const BORDER: Partial<ExcelJS.Borders> = { top: THIN, left: THIN, bottom: THIN, right: THIN };
const STATUS_FILL: Record<AttendanceStatus | "unmarked", string> = {
  present: "FFD9F2E3", late: "FFFCEBC8", half_day: "FFD6ECF8",
  leave: "FFE9E0FA", week_off: "FFE7E9EE", absent: "FFF9D7D7", unmarked: "FFF4F4F5",
};
const STATUSES: (AttendanceStatus | "unmarked")[] = ["present", "late", "half_day", "leave", "week_off", "absent", "unmarked"];

type Row = {
  date: string; group: string; status: AttendanceStatus | "unmarked";
  cells: Record<string, ExcelJS.CellValue>;
  num: { shift: number; productive: number; training: number; overtime: number; other: number; brk: number };
  driving: boolean; fullTraining: boolean; pending: boolean; offPlan: boolean;
};

type Col = { key: string; header: string; width: number; fmt?: string };
const COLS: Col[] = [
  { key: "date", header: "Date", width: 12, fmt: "dd mmm yyyy" },
  { key: "day", header: "Day", width: 6 },
  { key: "group", header: "Shift group", width: 14 },
  { key: "shift", header: "Shift (on the day)", width: 15 },
  { key: "name", header: "Team member", width: 26 },
  { key: "ldap", header: "LDAP", width: 14 },
  { key: "email", header: "Email", width: 26 },
  { key: "phone", header: "Phone", width: 15 },
  { key: "role", header: "Role", width: 14 },
  { key: "cohort", header: "Cohort", width: 10 },
  { key: "car", header: "Car", width: 10 },
  { key: "rosterShift", header: "Roster shift (current)", width: 16 },
  { key: "empStatus", header: "Employment status", width: 12 },
  { key: "startDate", header: "Start date", width: 12, fmt: "dd mmm yyyy" },
  { key: "planned", header: "Roster plan", width: 14 },
  { key: "status", header: "Attendance status", width: 13 },
  { key: "planMatch", header: "Plan vs actual", width: 26 },
  { key: "approval", header: "Approval", width: 11 },
  { key: "checkIn", header: "Check in", width: 9 },
  { key: "checkOut", header: "Check out", width: 9 },
  { key: "brk", header: "Break (h)", width: 9, fmt: "0.00" },
  { key: "training", header: "Training (h)", width: 10, fmt: "0.00" },
  { key: "other", header: "Other (h)", width: 9, fmt: "0.00" },
  { key: "fullTraining", header: "Full-day training", width: 10 },
  { key: "alertMeter", header: "Alert meter", width: 9 },
  { key: "breath", header: "Breathalyzer", width: 11, fmt: "0.000" },
  { key: "shiftHours", header: "Shift hours", width: 9, fmt: "0.00" },
  { key: "productive", header: "Productive (h)", width: 11, fmt: "0.00" },
  { key: "overtime", header: "Overtime (h)", width: 10, fmt: "0.00" },
  { key: "notes", header: "Comments", width: 34 },
  { key: "source", header: "Entered via", width: 12 },
  { key: "markedBy", header: "Marked by", width: 18 },
  { key: "approvedBy", header: "Approved by", width: 18 },
  { key: "approvedAt", header: "Approved at", width: 17, fmt: "dd mmm yyyy hh:mm" },
  { key: "rejection", header: "Rejection note", width: 24 },
  { key: "deployBlock", header: "Deployment block", width: 24 },
  { key: "createdAt", header: "First saved", width: 17, fmt: "dd mmm yyyy hh:mm" },
  { key: "updatedAt", header: "Last updated", width: 17, fmt: "dd mmm yyyy hh:mm" },
  // Daily check — the raw row the team leads recorded in the Daily check app.
  { key: "dcAtt", header: "DC lead mark", width: 11 },
  { key: "dcAttTime", header: "DC arrival entered", width: 11 },
  { key: "dcAttNote", header: "DC lead note", width: 22 },
  { key: "dcAttBy", header: "DC marked by", width: 16 },
  { key: "dcAttMarkedAt", header: "DC marked at", width: 13 },
  { key: "dcShiftStart", header: "DC shift start", width: 10 },
  { key: "dcChrono", header: "Chronomaster clock-in", width: 13 },
  { key: "dcPhoto", header: "Alertmeter photo at", width: 12 },
  { key: "dcResult", header: "Alertmeter result", width: 11 },
  { key: "dcEarly", header: "Early photo", width: 8 },
  { key: "dcAlertDone", header: "Alertmeter done at", width: 12 },
  { key: "dcBreathResult", header: "Breathalyzer result (DC)", width: 13 },
  { key: "dcBreathAt", header: "Breathalyzer at", width: 11 },
  { key: "dcBreathBy", header: "Breathalyzer by", width: 16 },
  { key: "dcUploads", header: "Alertmeter uploads", width: 9 },
  { key: "dcDup", header: "Duplicate photo", width: 12 },
  { key: "dcDepot", header: "Depot specialist", width: 9 },
  { key: "ptOffset", header: "Portal check-in vs shift (min, + late / − early)", width: 12 },
  { key: "ptInReason", header: "Late / early reason", width: 30 },
  { key: "ptOutWorked", header: "Early check-out after (min)", width: 11 },
  { key: "ptOutReason", header: "Early check-out reason", width: 30 },
];

const asDate = (ymd: string | undefined) => (ymd ? new Date(`${ymd.slice(0, 10)}T12:00:00Z`) : null);
const yesNo = (b: unknown) => (b ? "Yes" : "");
const hrs = (min: number | undefined | null) => (min == null ? null : Math.round((min / 60) * 100) / 100);
const str = (v: unknown) => (v == null || v === "" ? null : String(v));

/** Excel sheet names: ≤31 chars, none of : \ / ? * [ ], unique. */
function sheetName(raw: string, used: Set<string>): string {
  const base = raw.replace(/[:\\/?*[\]]/g, ".").slice(0, 28) || "Sheet";
  let name = base, i = 2;
  while (used.has(name.toLowerCase())) name = `${base} ${i++}`;
  used.add(name.toLowerCase());
  return name;
}

export async function exportAttendanceWorkbook(
  project: IProject, from: string, to: string, shiftFilter: string, generatedBy: string
): Promise<{ buffer: Buffer; filename: string }> {
  const days = dayRange(from, to);
  const templates = [...new Set((project.shiftTemplates ?? []).map((t) => normalizeShift(t)).filter(Boolean))];
  const groupOf = (raw: string | undefined | null) => {
    const k = normalizeShift(raw) || UNASSIGNED_SHIFT;
    return templates.length && !templates.includes(k) ? OTHER_SHIFT : k;
  };
  const groupOrder = (k: string) =>
    k === OTHER_SHIFT ? 1e6 : k === UNASSIGNED_SHIFT ? 1e6 + 1 : templates.length ? templates.indexOf(k) : 0;
  const sortGroups = (a: string, b: string) => groupOrder(a) - groupOrder(b) || a.localeCompare(b);

  const records = await Attendance.find({ projectId: project._id, date: { $gte: from, $lte: to } }).lean();
  const plan = await plannedDays(project._id, from, to);
  const todayYmd = new Date().toISOString().slice(0, 10);
  // Everyone active, plus anyone no longer active who still has a mark here.
  const recordEmpIds = [...new Set(records.map((r) => r.employeeId.toString()))];
  const employees = await Employee.find({
    projectId: project._id,
    $or: [{ status: "active" }, { _id: { $in: recordEmpIds.map((id) => new Types.ObjectId(id)) } }],
  }).lean();
  const userIds = [...new Set(records.flatMap((r) => [r.markedBy, r.approvedBy]).filter(Boolean).map((u) => u!.toString()))];
  const users = await User.find({ _id: { $in: userIds } }).select("name").lean();
  const userName = new Map(users.map((u) => [u._id.toString(), u.name as string]));

  const recByKey = new Map(records.map((r) => [`${r.employeeId.toString()}|${r.date}`, r]));
  const rows: Row[] = [];
  for (const date of days) {
    const weekday = new Date(`${date}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" });
    for (const e of employees) {
      const a = recByKey.get(`${e._id.toString()}|${date}`);
      // Inactive people only appear on the days they actually have a mark.
      if (!a && e.status !== "active") continue;
      const planned = plan.get(e._id.toString())?.get(date);
      // Saved rows keep the shift they were marked on; unmarked ones use the
      // Shift Roster Plan's shift for that day, then the fixed roster shift.
      const shiftRaw = a?.shift || (planned?.kind === "work" ? planned.shift : undefined) || e.shiftTiming;
      const group = groupOf(shiftRaw);
      if (shiftFilter !== ALL_SHIFTS && group !== shiftFilter) continue;
      const status: Row["status"] = a ? (a.status as AttendanceStatus) : "unmarked";
      const dc = (a?.dailyCheck ?? {}) as Record<string, unknown>;
      const shiftHours = a ? (a.shiftHours ?? workedHours(a.checkIn, a.checkOut, a.breakMinutes ?? 0) ?? null) : null;
      const productive = a ? productiveOf(a) ?? null : null;
      const overtime = a ? overtimeOf(a) ?? null : null;
      const block = e.deploymentBlock;
      rows.push({
        date, group, status,
        driving: !!a?.checkIn && !a.fullDayTraining,
        fullTraining: !!a?.checkIn && !!a.fullDayTraining,
        pending: a?.approvalStatus === "pending",
        offPlan: planVsActual(planned, a?.status, date < todayYmd)?.tone === "warn",
        num: {
          shift: shiftHours ?? 0, productive: productive ?? 0, overtime: overtime ?? 0,
          training: (a?.trainingMinutes ?? 0) / 60, other: (a?.otherMinutes ?? 0) / 60, brk: (a?.breakMinutes ?? 0) / 60,
        },
        cells: {
          date: asDate(date), day: weekday, group: shiftLabel(group), shift: str(shiftRaw),
          name: e.name, ldap: str(e.ldap), email: str(e.email), phone: str(e.phone),
          role: str(e.jobRole), cohort: str(e.cohort), car: str(e.car),
          rosterShift: str(e.shiftTiming), empStatus: str(e.status),
          startDate: e.startDate ? new Date(e.startDate) : null,
          status: status === "unmarked" ? "Unmarked" : ATTENDANCE_LABELS[status as AttendanceStatus] ?? status,
          planned: planned ? planLabel(planned) : null,
          planMatch: planVsActual(planned, a?.status, date < todayYmd)?.label ?? null,
          approval: a ? (a.approvalStatus ? a.approvalStatus[0]!.toUpperCase() + a.approvalStatus.slice(1) : null) : null,
          checkIn: str(a?.checkIn), checkOut: str(a?.checkOut),
          brk: hrs(a?.breakMinutes), training: hrs(a?.trainingMinutes), other: hrs(a?.otherMinutes),
          fullTraining: yesNo(a?.fullDayTraining),
          alertMeter: a?.alertMeter ? (a.alertMeter === "pass" ? "Pass" : "Fail") : null,
          breath: a?.breathalyzerValue ?? null,
          shiftHours, productive, overtime,
          notes: str(a?.notes),
          source: a ? (a.source === "daily-check" ? "Daily check" : a.source === "portal" ? "Driver portal" : "OpsDesk") : null,
          markedBy: a?.markedBy ? userName.get(a.markedBy.toString()) ?? null : null,
          approvedBy: a?.approvedBy ? userName.get(a.approvedBy.toString()) ?? null : null,
          approvedAt: a?.approvedAt ? new Date(a.approvedAt) : null,
          rejection: str(a?.rejectionNote),
          deployBlock: block?.reason
            ? `${block.reason} (since ${block.since}${block.until ? ` until ${block.until}` : ""})` : null,
          createdAt: a?.createdAt ? new Date(a.createdAt) : null,
          updatedAt: a?.updatedAt ? new Date(a.updatedAt) : null,
          dcAtt: str(dc.att), dcAttTime: str(dc.attTime), dcAttNote: str(dc.attNote), dcAttBy: str(dc.attBy),
          dcAttMarkedAt: str(dc.attMarkedAt), dcShiftStart: str(dc.shiftStart), dcChrono: str(dc.chronoAt),
          dcPhoto: str(dc.photoAt), dcResult: str(dc.result), dcEarly: yesNo(dc.early),
          dcAlertDone: str(dc.alertDoneAt), dcBreathResult: str(dc.breathResult), dcBreathAt: str(dc.breathAt),
          dcBreathBy: str(dc.breathBy), dcUploads: typeof dc.uploads === "number" ? dc.uploads : null,
          dcDup: str(dc.dup), dcDepot: yesNo(dc.isDepot),
          ptOffset: a?.checkInOffsetMinutes ?? null, ptInReason: str(a?.checkInReason),
          ptOutWorked: a?.earlyCheckOutWorkedMinutes ?? null, ptOutReason: str(a?.earlyCheckOutReason),
        },
      });
    }
  }
  rows.sort((x, y) =>
    x.date.localeCompare(y.date) || sortGroups(x.group, y.group)
    || String(x.cells.name).localeCompare(String(y.cells.name)));

  const groups = [...new Set(rows.map((r) => r.group))].sort(sortGroups);
  const period = from === to ? from : `${from} to ${to}`;
  const scope = shiftFilter === ALL_SHIFTS ? "All shifts" : shiftLabel(shiftFilter);

  const wb = new ExcelJS.Workbook();
  wb.creator = "JSAN OpsDesk";
  wb.created = new Date();
  const used = new Set<string>();

  /* ------------------------------- Summary ------------------------------- */
  const sum = wb.addWorksheet(sheetName("Summary", used), { views: [{ state: "frozen", ySplit: 5 }] });
  const sumHeads = ["Date", "Day", "Shift", "Team members", "Present", "Late", "Half day", "On leave", "Week off",
    "Absent", "Unmarked", "Attendance %", "Off plan", "Awaiting review", "Driving", "Full-day training",
    "Shift hours", "Productive (h)", "Training (h)", "Other (h)", "Break (h)", "Overtime (h)"];
  titleBlock(sum, sumHeads.length, `ATTENDANCE REPORT — ${project.name.toUpperCase()}`,
    `Period: ${period} · ${days.length} day${days.length === 1 ? "" : "s"} · ${scope} · Generated ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC by ${generatedBy}`);
  headerRow(sum.getRow(5), sumHeads);
  [12, 6, 16, 10, 9, 8, 9, 9, 9, 8, 10, 11, 9, 10, 9, 11, 10, 11, 10, 9, 9, 10].forEach((w, i) => { sum.getColumn(i + 1).width = w; });

  let r = 6;
  const addSummary = (label: [ExcelJS.CellValue, ExcelJS.CellValue, string], set: Row[], bold: boolean, fill?: string) => {
    const count = (s: Row["status"]) => set.filter((x) => x.status === s).length;
    const attended = count("present") + count("late") + count("half_day");
    const expected = set.length - count("leave") - count("week_off");
    const total = (k: keyof Row["num"]) => Math.round(set.reduce((acc, x) => acc + x.num[k], 0) * 100) / 100;
    const values: ExcelJS.CellValue[] = [
      ...label, set.length, ...STATUSES.map(count),
      expected > 0 ? attended / expected : null,
      set.filter((x) => x.offPlan).length,
      set.filter((x) => x.pending).length, set.filter((x) => x.driving).length, set.filter((x) => x.fullTraining).length,
      total("shift"), total("productive"), total("training"), total("other"), total("brk"), total("overtime"),
    ];
    const row = sum.getRow(r++);
    values.forEach((v, i) => {
      const c = row.getCell(i + 1);
      c.value = v;
      c.border = BORDER;
      c.font = { name: "Segoe UI", size: 9, bold };
      c.alignment = { vertical: "middle", horizontal: i < 3 ? "left" : "center" };
      if (i === 0 && v instanceof Date) c.numFmt = "dd mmm yyyy";
      if (i === 11) c.numFmt = "0%";
      if (i >= 16) c.numFmt = "0.00";
      if (fill) c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: fill } };
    });
  };
  for (const date of days) {
    const dayRows = rows.filter((x) => x.date === date);
    const wd = new Date(`${date}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" });
    for (const g of groups) {
      const set = dayRows.filter((x) => x.group === g);
      if (set.length) addSummary([asDate(date), wd, shiftLabel(g)], set, false);
    }
    if (groups.length > 1) addSummary([asDate(date), wd, "All shifts"], dayRows, true, SECTION);
  }
  if (days.length > 1) {
    r++;
    for (const g of groups) addSummary(["Period total", "", shiftLabel(g)], rows.filter((x) => x.group === g), true);
    addSummary(["Period total", "", "All shifts"], rows, true, SECTION);
  }
  r += 1;
  const note = sum.getCell(r, 1);
  note.value = "Attendance % = (Present + Late + Half day) ÷ (Team members − On leave − Week off). Unmarked = active team member with nothing saved for that day. Overtime = Productive + Training over 8h. Off plan = differs from the Shift Roster Plan (rostered but absent / unmarked, or working on a planned day off / leave).";
  note.font = { name: "Segoe UI", size: 8, italic: true, color: { argb: "FF6B7280" } };

  /* ------------------------- detail sheets ------------------------------- */
  const detail = (title: string, set: Row[]) => {
    const ws = wb.addWorksheet(sheetName(title, used), { views: [{ state: "frozen", xSplit: 5, ySplit: 5 }] });
    titleBlock(ws, COLS.length, `${title.toUpperCase()} — ${project.name}`, `Period: ${period} · ${set.length} row${set.length === 1 ? "" : "s"}`);
    headerRow(ws.getRow(5), COLS.map((c) => c.header));
    COLS.forEach((c, i) => { ws.getColumn(i + 1).width = c.width; });
    let rr = 6;
    for (const x of set) {
      const row = ws.getRow(rr++);
      COLS.forEach((col, i) => {
        const c = row.getCell(i + 1);
        c.value = x.cells[col.key] ?? null;
        c.border = BORDER;
        c.font = { name: "Segoe UI", size: 9 };
        c.alignment = { vertical: "middle", wrapText: col.key === "notes" || col.key === "dcAttNote" };
        if (col.fmt) c.numFmt = col.fmt;
        if (col.key === "status") {
          c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: STATUS_FILL[x.status] } };
          c.font = { name: "Segoe UI", size: 9, bold: true };
        }
      });
    }
    if (set.length) ws.autoFilter = { from: { row: 5, column: 1 }, to: { row: 5 + set.length, column: COLS.length } };
  };
  detail("All records", rows);
  for (const g of groups) detail(shiftLabel(g), rows.filter((x) => x.group === g));

  const buffer = Buffer.from(await wb.xlsx.writeBuffer());
  const safe = (s: string) => s.replace(/[^\w .-]+/g, "").trim();
  const filename = `Attendance ${safe(project.name)} ${from === to ? from : `${from} to ${to}`}${shiftFilter === ALL_SHIFTS ? "" : ` ${safe(scope.replace(/:/g, "."))}`}.xlsx`;
  return { buffer, filename };
}

function titleBlock(ws: ExcelJS.Worksheet, ncol: number, title: string, sub: string) {
  ws.mergeCells(1, 1, 1, Math.min(ncol, 14));
  ws.mergeCells(2, 1, 2, Math.min(ncol, 14));
  const t = ws.getCell(1, 1);
  t.value = title;
  t.font = { name: "Segoe UI", size: 13, bold: true, color: { argb: WHITE } };
  t.fill = { type: "pattern", pattern: "solid", fgColor: { argb: NAVY } };
  t.alignment = { vertical: "middle", indent: 1 };
  ws.getRow(1).height = 24;
  const s = ws.getCell(2, 1);
  s.value = sub;
  s.font = { name: "Segoe UI", size: 9, italic: true, color: { argb: "FF374151" } };
  s.alignment = { vertical: "middle", indent: 1 };
  ws.getRow(2).height = 18;
}

function headerRow(row: ExcelJS.Row, heads: string[]) {
  heads.forEach((h, i) => {
    const c = row.getCell(i + 1);
    c.value = h;
    c.font = { name: "Segoe UI", size: 9, bold: true, color: { argb: WHITE } };
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: HEAD } };
    c.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    c.border = BORDER;
  });
  row.height = 30;
}
