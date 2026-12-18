import ExcelJS from "exceljs";
import { Types } from "mongoose";
import { Employee, LeaveRequest } from "./models";
import { addDays } from "./compliance";
import { weekdayIndex } from "./shift-plan";

/** Emails the client's Madrid Weekly Schedule Template layout: a "Read me"
 *  sheet with the three house rules, then "MADR" â€” S_no, Name, LDAP, Role,
 *  Location, Planned Shift and one column per day. Days are the rostered
 *  shift, "WO" for a week off, "PL" for approved leave. Colours/fonts/freeze
 *  pane match the file the client sends (row 2 dark blue, row 3 teal, role
 *  column pale green, WO pale peach). */

export const SCHEDULE_XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const BLACK = "FF000000";
const BORDER: Partial<ExcelJS.Borders> = {
  top: { style: "thin", color: { argb: BLACK } },
  left: { style: "thin", color: { argb: BLACK } },
  bottom: { style: "thin", color: { argb: BLACK } },
  right: { style: "thin", color: { argb: BLACK } },
};

/** "08:00-17:00" -> "8am-5pm", "23:00-08:00" -> "11pm-8am", "00:00" -> "12am". */
export function prettyShift(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const m = String(raw).match(/^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/);
  if (!m) return String(raw);
  const one = (h: string, mm: string) => {
    const hour = Number(h) % 24;
    const suffix = hour < 12 ? "am" : "pm";
    const twelve = hour % 12 === 0 ? 12 : hour % 12;
    return `${twelve}${mm === "00" ? "" : `:${mm}`}${suffix}`;
  };
  return `${one(m[1], m[2])}-${one(m[3], m[4])}`;
}

export function dayRange(from: string, to: string): string[] {
  if (to < from) return [];
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

export interface SchedulePerson {
  id: string;
  name: string;
  ldap?: string;
  role: string;
  cohort?: string;
  shiftTiming?: string;
  pattern?: string[];
  cells: string[];
}

/** Rows and per-day labels for the requested window, in the client's grouping:
 *  Cohort 1 drivers by shift, then Depot, then Cohort 2/other drivers by shift,
 *  then people on planned leave for the whole window. */
export async function loadSchedule(
  projectId: Types.ObjectId,
  shiftOrder: string[],
  from: string,
  to: string
): Promise<{ days: string[]; people: SchedulePerson[] }> {
  const days = dayRange(from, to);
  const [employees, leaves] = await Promise.all([
    // The client's schedule covers drivers and depot staff only; AVOM/AVOS/
    // trainers have their own working pattern and aren't in the weekly list.
    Employee.find({ projectId, status: "active", jobRole: { $in: ["Driver", "Depot Ops"] } })
      .select("name ldap jobRole cohort shiftTiming weeklyPattern").lean(),
    LeaveRequest.find({
      projectId, status: "approved",
      startDate: { $lte: to }, endDate: { $gte: from },
    }).select("employeeId startDate endDate").lean(),
  ]);
  const leaveByEmp = new Map<string, { startDate: string; endDate: string }[]>();
  for (const l of leaves) {
    const k = l.employeeId.toString();
    leaveByEmp.set(k, [...(leaveByEmp.get(k) ?? []), { startDate: l.startDate, endDate: l.endDate }]);
  }

  const people: SchedulePerson[] = employees.map((e) => {
    const spans = leaveByEmp.get(e._id.toString()) ?? [];
    const cells = days.map((date) => {
      if (spans.some((s) => s.startDate <= date && s.endDate >= date)) return "PL";
      const pv = e.weeklyPattern?.[weekdayIndex(date)];
      if (pv && /^WO$/i.test(pv)) return "WO";
      return prettyShift(pv && !/^(WO|PL)$/i.test(pv) ? pv : e.shiftTiming) ?? "WO";
    });
    const role = /depot/i.test(e.jobRole ?? "") ? "Depot"
      : /driver/i.test(e.jobRole ?? "") ? "Autonomous Vehicle Operator"
      : e.jobRole ?? "Autonomous Vehicle Operator";
    return {
      id: e._id.toString(), name: e.name, ldap: e.ldap, role, cohort: e.cohort,
      shiftTiming: e.shiftTiming, pattern: e.weeklyPattern, cells,
    };
  });

  const rankOf = (shift?: string) => {
    const i = shiftOrder.indexOf(shift ?? "");
    return i < 0 ? shiftOrder.length : i;
  };
  const groupOf = (p: SchedulePerson) => {
    if (p.cells.length && p.cells.every((c) => c === "PL")) return 4;
    if (/depot/i.test(p.role)) return 2;
    if (p.cohort === "Cohort 1") return 1;
    return 3;
  };
  people.sort((a, b) =>
    groupOf(a) - groupOf(b) ||
    rankOf(a.shiftTiming) - rankOf(b.shiftTiming) ||
    a.name.localeCompare(b.name));

  return { days, people };
}

function setBorder(cell: ExcelJS.Cell) {
  cell.border = BORDER as ExcelJS.Borders;
}

export async function scheduleWorkbook(opts: {
  projectName: string;
  location?: string;
  shiftOrder: string[];
  projectId: Types.ObjectId;
  from: string;
  to: string;
  period: "week" | "month";
}): Promise<{ buffer: Buffer; filename: string }> {
  const { days, people } = await loadSchedule(opts.projectId, opts.shiftOrder, opts.from, opts.to);
  const wb = new ExcelJS.Workbook();
  wb.creator = "JSAN OpsDesk";
  wb.created = new Date();

  const readme = wb.addWorksheet("Read me");
  readme.getColumn(2).width = 10;
  readme.getColumn(3).width = 120;
  const note = (row: number, label: string, text: string) => {
    const a = readme.getCell(row, 2); a.value = label; a.font = { name: "Arial", size: 11, bold: label === "Note:" };
    const b = readme.getCell(row, 3); b.value = text; b.font = { name: "Arial", size: 11 };
    b.alignment = { wrapText: true, vertical: "top" };
  };
  note(2, "Note:", "");
  note(3, "1", "Please make sure all schedules will be updated every week by Thursday EOD");
  note(4, "2", "Please update all the shift timings in the (HH AM- HH PM) / (HH PM- HH AM) format, not just mentioning 5a-2p");
  note(5, "3", "Also use WO, PL for week-offs and planned leaves");

  const ws = wb.addWorksheet("MADR");
  ws.properties.tabColor = { argb: "FFFF0000" };
  ws.views = [{ state: "frozen", xSplit: 4, ySplit: 0 }]; // freeze S_no..Role
  ws.getColumn(2).width = 36.25;
  ws.getColumn(4).width = 23.25;
  for (let c = 7; c < 7 + days.length; c++) ws.getColumn(c).width = 12;

  const header = (cell: ExcelJS.Cell, value: string, fill: string, bold = false) => {
    cell.value = value;
    cell.font = { name: "Calibri", size: 9, color: { argb: "FFFFFFFF" }, bold };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: fill } };
    cell.alignment = { horizontal: "center", vertical: "middle" };
    setBorder(cell);
  };

  // Row 2: weekday names over the day columns.
  for (let i = 0; i < days.length; i++) {
    const dt = new Date(`${days[i]}T12:00:00Z`);
    header(ws.getCell(2, 7 + i), WEEKDAYS[dt.getUTCDay()] ?? "", "FF0E2841");
  }
  // Row 3: S_no .. Planned Shift + the dates.
  ["S_no", "Name", "LDAP", "Role", "Location", "Planned Shift"].forEach((h, i) =>
    header(ws.getCell(3, i + 1), h, "FF006666", h === "Planned Shift"));
  for (let i = 0; i < days.length; i++) {
    const cell = ws.getCell(3, 7 + i);
    header(cell, "", "FF006666");
    cell.value = new Date(`${days[i]}T12:00:00Z`);
    cell.numFmt = "d-mmm";
  }

  people.forEach((p, rowIdx) => {
    const r = 4 + rowIdx;
    const vals = [
      rowIdx + 1,
      p.name,
      p.ldap ?? "",
      p.role,
      opts.location ?? "MAD",
      prettyShift(p.shiftTiming) ?? "",
    ];
    vals.forEach((v, i) => {
      const cell = ws.getCell(r, i + 1);
      cell.value = v;
      cell.font = { name: "Arial", size: 9, color: { argb: BLACK } };
      cell.alignment = { horizontal: "center", vertical: "bottom" };
      setBorder(cell);
    });
    // Role column pale green, like the client's file.
    ws.getCell(r, 4).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFDAF2D0" } };

    p.cells.forEach((value, i) => {
      const cell = ws.getCell(r, 7 + i);
      cell.value = value;
      cell.alignment = { horizontal: "center", vertical: "bottom" };
      setBorder(cell);
      if (value === "WO") {
        cell.font = { name: "Calibri", size: 9, color: { argb: BLACK } };
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFBE2D5" } };
      } else {
        cell.font = { name: "Arial", size: 9, color: { argb: BLACK } };
        if (value === "PL") cell.font = { ...cell.font, italic: true };
      }
    });
  });

  const buffer = Buffer.from(await wb.xlsx.writeBuffer());
  const label = opts.period === "week" ? "Weekly" : "Monthly";
  const filename = `${opts.projectName.replace(/[^A-Za-z0-9]+/g, "-")} ${label} Schedule ${opts.from}${opts.period === "week" ? ` to ${opts.to}` : ""}.xlsx`;
  return { buffer, filename };
}

/** Monday..Sunday of the week holding `date`. */
export function weekOf(date: string): { from: string; to: string } {
  const d = new Date(`${date}T12:00:00Z`);
  const offset = (d.getUTCDay() + 6) % 7; // Mon = 0
  const from = addDays(date, -offset);
  return { from, to: addDays(from, 6) };
}

/** First..last day of the month holding `date`. */
export function monthOf(date: string): { from: string; to: string } {
  const [y, m] = date.split("-").map(Number);
  const from = `${y}-${String(m).padStart(2, "0")}-01`;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from, to: `${y}-${String(m).padStart(2, "0")}-${String(last).padStart(2, "0")}` };
}

