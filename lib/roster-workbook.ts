import ExcelJS from "exceljs";
import { Types } from "mongoose";
import { Employee, RosterDay, type IProject, type RosterKind } from "./models";
import { dbConnect } from "./db";
import { todayStr } from "./compliance";
import { DEFAULT_SHIFTS, groupKeyOf, groupSettings, loadRosterContext } from "./roster-store";
import { cellLabel, parseCellLabel, sortShifts, shiftIndex, dayRange, type RosterCell } from "./roster-plan";

/** Reads and writes the client's "OPERATIONAL FLEET ROSTER" workbook: a name /
 *  LDAP / Type / Cohort / Fixed-Shift block, then one column per day whose cell
 *  is "S1 08:00", "OFF", "Public holiday", "Vacation" … grouped by section
 *  header rows ("TRAINEES (RIDE ALONG) - COHORT 2", "DEPOT SPECIALISTS", …).
 *  Import matches people by LDAP and stores each day as a RosterDay; export
 *  writes the plan back out in the same shape. */

const isoDate = (d: Date) => d.toISOString().slice(0, 10);

/** Section headers we recognise as "the following rows are a new group". */
const SECTION_RE = /(TRAINEES|RIDE ALONG|DEPOT|MAIN DRIVERS|SPECIALISTS|COHORT|HEADCOUNT|AUDIT|CAPACITY|SUMMARY)/i;
/** Rows after these are totals, not people. */
const STOP_RE = /(HEADCOUNT|AUDIT|CAPACITY|UTILIZATION|SUMMARY|TOTAL)/i;

function toDate(v: ExcelJS.CellValue): string | null {
  if (v instanceof Date) return isoDate(v);
  if (typeof v === "object" && v && "toISOString" in v) {
    try { return isoDate(new Date((v as { toISOString(): string }).toISOString())); } catch { return null; }
  }
  if (typeof v === "string") {
    const m = v.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  }
  return null;
}

const text = (v: ExcelJS.CellValue): string => {
  if (v == null) return "";
  if (typeof v === "string") return v.trim();
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (v instanceof Date) return isoDate(v);
  if (typeof v === "object") {
    const r = v as { richText?: { text: string }[]; text?: string; result?: unknown };
    if (Array.isArray(r.richText)) return r.richText.map((t) => t.text).join("").trim();
    if (typeof r.text === "string") return r.text.trim();
    if (r.result != null) return text(r.result as ExcelJS.CellValue);
  }
  return "";
};

export interface ImportRowResult { name: string; ldap: string; matched: boolean; days: number; group: string }
export interface WorkbookImportResult {
  sheet: string;
  shifts: string[];
  matched: number;
  unmatched: ImportRowResult[];
  rows: ImportRowResult[];
  daysWritten: number;
}

export interface ParsedRosterCell { date: string; cell: RosterCell }
export interface ParsedRosterRow { name: string; ldap: string; group: string; cells: ParsedRosterCell[] }
export interface ParsedRosterWorkbook {
  sheet: string;
  shifts: string[];
  headerRow: number;
  dates: string[];
  rows: ParsedRosterRow[];
}

/** Read the workbook into plain rows — no database, no writes. Used by the
 *  import route (matching people is a separate step) and by a preview script
 *  so the client's real file can be checked safely before anything is saved.
 *  `shiftsFor` lets a row be parsed with its own group's shifts (the depot
 *  specialists work different hours than the drivers); it falls back to the
 *  shared `shifts` when it returns nothing. */
export interface WorkbookShiftResolver {
  (info: { name: string; ldap: string; type: string; cohort: string; group: string }): string[] | undefined;
}

export async function parseRosterWorkbook(
  buffer: Buffer,
  opts: { shifts?: string[]; shiftsFor?: WorkbookShiftResolver } = {}
): Promise<ParsedRosterWorkbook> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as ArrayBuffer);
  // The roster sheet is the one with an LDAP header row.
  const ws = wb.worksheets.find((s) => s.state === "visible" && findHeaderRow(s) > 0) ?? wb.worksheets[0];
  if (!ws) throw new Error("The workbook has no sheets");
  const headerRow = findHeaderRow(ws);
  if (!headerRow) throw new Error(`Couldn't find a "Driver Name / LDAP" header row in "${ws.name}"`);

  const shifts = sortShifts(opts.shifts?.length ? opts.shifts : DEFAULT_SHIFTS);
  const { nameCol, ldapCol, typeCol, cohortCol, dateCols } = readHeader(ws, headerRow);
  if (!dateCols.length) throw new Error("No date columns found in the header row");

  const rows: ParsedRosterRow[] = [];
  let currentGroup = "Main Drivers";

  for (let r = headerRow + 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const first = text(row.getCell(1).value);
    const name = text(row.getCell(nameCol).value) || first;
    if (!name) continue;
    const ldap = text(row.getCell(ldapCol).value);
    const cohort = text(row.getCell(cohortCol).value);
    const type = text(row.getCell(typeCol).value);
    const group = `${type || currentGroup}${cohort ? ` · ${cohort}` : ""}`;
    const rowShifts = sortShifts(opts.shiftsFor?.({ name, ldap, type, cohort, group }) ?? shifts);

    const cells: ParsedRosterCell[] = [];
    for (const { col, date } of dateCols) {
      const cell = parseCellLabel(text(row.getCell(col).value), rowShifts);
      if (cell) cells.push({ date, cell });
    }
    // Section / audit header: the label is merged across the front columns (so
    // LDAP echoes it too) and the row carries no day cells. STOP_RE rows are
    // the headcount & utilisation totals that follow the people — stop there.
    if (!cells.length && SECTION_RE.test(first)) {
      if (STOP_RE.test(first)) break;
      currentGroup = first.replace(/\s*-\s*COHORT\s*\d+/i, "").trim();
      continue;
    }
    if (!cells.length) continue;
    rows.push({ name, ldap, cells, group });
  }

  return {
    sheet: ws.name, shifts, headerRow,
    dates: [...new Set(dateCols.map((d) => d.date))],
    rows,
  };
}

/** Import a fleet-roster workbook. An S-code only means something inside a
 *  group (S1 is 08:00-17:00 for drivers, 07:00-15:30 for the depot), so each
 *  row is read with the shifts of the matched person's own planning group,
 *  the same ones the grid and the export use. */
export async function importRosterWorkbook(
  project: IProject,
  buffer: Buffer,
  actor: { id: string }
): Promise<WorkbookImportResult> {
  await dbConnect();

  const employees = await Employee.find({ projectId: project._id }).select("name ldap jobRole cohort status").lean();
  const byLdap = new Map(employees.filter((e) => e.ldap).map((e) => [e.ldap!.toLowerCase(), e]));
  const byName = new Map(employees.map((e) => [e.name.toLowerCase(), e]));
  const personFor = (r: { name: string; ldap: string }) =>
    (r.ldap && byLdap.get(r.ldap.toLowerCase())) || byName.get(r.name.toLowerCase());
  const settings = project.rosterPlan ?? {};
  const parsed = await parseRosterWorkbook(buffer, {
    shiftsFor: (r) => {
      const emp = personFor(r);
      return emp ? groupSettings(groupKeyOf(emp), settings, 0).shifts : undefined;
    },
  });

  const batchId = `import-${todayStr()}-${Math.random().toString(36).slice(2, 8)}`;
  const rows: ImportRowResult[] = [];
  const ops: unknown[] = [];
  let matched = 0, daysWritten = 0;

  for (const row of parsed.rows) {
    const emp = personFor(row);
    if (emp) {
      matched++;
      for (const { date, cell } of row.cells) {
        daysWritten++;
        ops.push({
          updateOne: {
            filter: { projectId: project._id, employeeId: emp._id, date },
            update: { $set: {
              kind: cell.kind as RosterKind, shift: cell.kind === "work" ? cell.shift : undefined,
              ot: cell.kind === "work" ? !!cell.ot : false, source: "import", batchId,
              updatedBy: new Types.ObjectId(actor.id),
            } },
            upsert: true,
          },
        });
      }
    }
    rows.push({ name: row.name, ldap: row.ldap, matched: !!emp, days: row.cells.length, group: row.group });
  }

  if (ops.length) await RosterDay.bulkWrite(ops as never);
  return {
    sheet: parsed.sheet, shifts: parsed.shifts, matched, daysWritten,
    unmatched: rows.filter((r) => !r.matched), rows,
  };
}

function findHeaderRow(ws: ExcelJS.Worksheet): number {
  for (let r = 1; r <= Math.min(ws.rowCount, 12); r++) {
    const row = ws.getRow(r);
    const vals = Array.from({ length: Math.min(ws.columnCount, 12) }, (_, c) => text(row.getCell(c + 1).value).toLowerCase());
    if (vals.some((v) => v === "driver name" || v === "name") && vals.some((v) => v === "ldap")) return r;
  }
  return 0;
}

function readHeader(ws: ExcelJS.Worksheet, headerRow: number) {
  const row = ws.getRow(headerRow);
  let nameCol = 1, ldapCol = 2, typeCol = 3, cohortCol = 4;
  const dateCols: { col: number; date: string }[] = [];
  for (let c = 1; c <= ws.columnCount; c++) {
    const cell = row.getCell(c);
    const label = text(cell.value).toLowerCase();
    if (label === "driver name" || label === "name") nameCol = c;
    else if (label === "ldap") ldapCol = c;
    else if (label === "type") typeCol = c;
    else if (label === "cohort") cohortCol = c;
    const d = toDate(cell.value);
    if (d) dateCols.push({ col: c, date: d });
  }
  return { nameCol, ldapCol, typeCol, cohortCol, dateCols };
}

/* -------------------------------- export -------------------------------- */

export const ROSTER_XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const NAVY = "FF1D2C60", SLATE = "FF2B2F42", HEAD = "FF344479", SECTION = "FF4B5C92";
const WHITE = "FFFFFFFF", BLACK = "FF000000";
const THIN = { style: "thin" as const, color: { argb: "FFB8BED4" } };
const BORDER = { top: THIN, left: THIN, bottom: THIN, right: THIN };

/** Per-shift tints so the grid reads at a glance; OFF is pale peach like the
 *  client's own file. */
const SHIFT_FILL = ["FFDCE6F7", "FFE2EFDA", "FFFCE4D6", "FFEDE7F6", "FFFFF2CC", "FFE7F0F7"];
const OFF_FILL = "FFFBE2D5", HOLIDAY_FILL = "FFF2C9C9", LEAVE_FILL = "FFEFEFEF";

/** Export the current roster plan (RosterDay docs) to the client workbook
 *  layout for one window, grouped by planning group with section headers. */
export async function exportRosterWorkbook(
  project: IProject, from: string, to: string
): Promise<{ buffer: Buffer; filename: string }> {
  const days = dayRange(from, to);
  const ctx = await loadRosterContext(project, from, to);

  const wb = new ExcelJS.Workbook();
  wb.creator = "JSAN OpsDesk";
  wb.created = new Date();
  const ws = wb.addWorksheet("Roster", { views: [{ state: "frozen", xSplit: 5, ySplit: 4 }] });

  const NCOL = 5 + days.length;
  ws.mergeCells(1, 1, 1, NCOL);
  ws.mergeCells(2, 1, 2, NCOL);
  const title = ws.getCell(1, 1);
  title.value = `OPERATIONAL FLEET ROSTER & CAPACITY MANAGEMENT (${from.toUpperCase()} – ${to.toUpperCase()})`;
  title.font = { name: "Roboto", size: 12, bold: true, color: { argb: WHITE } };
  title.fill = { type: "pattern", pattern: "solid", fgColor: { argb: NAVY } };
  title.alignment = { vertical: "middle", horizontal: "left", indent: 1 };
  ws.getRow(1).height = 22;
  const scope = ws.getCell(2, 1);
  scope.value = `Operational Scope: ${from} to ${to} | Rest ≥ ${ctx.groups[0]?.rules.minRestHours ?? 12}h | 2 days off/week | Shift rotates every 2 weeks, sequentially, after the week off`;
  scope.font = { name: "Roboto", size: 9, italic: true, color: { argb: "FFDEE0F8" } };
  scope.fill = { type: "pattern", pattern: "solid", fgColor: { argb: SLATE } };
  scope.alignment = { vertical: "middle", horizontal: "left", indent: 1 };
  ws.getRow(2).height = 18;

  // Blank spacer row 3, header row 4.
  const headRow = ws.getRow(4);
  const heads = ["Driver Name", "LDAP", "Type", "Cohort", "Fixed Shift"];
  heads.forEach((h, i) => {
    const cell = headRow.getCell(i + 1);
    cell.value = h;
    cell.font = { name: "Roboto", size: 9, bold: true, color: { argb: WHITE } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: HEAD } };
    cell.alignment = { horizontal: "center", vertical: "middle" };
    cell.border = BORDER as ExcelJS.Borders;
  });
  days.forEach((date, i) => {
    const cell = headRow.getCell(6 + i);
    cell.value = new Date(`${date}T12:00:00Z`);
    cell.numFmt = "ddd\\ dd\\ mmm";
    cell.font = { name: "Roboto", size: 9, bold: true, color: { argb: WHITE } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: HEAD } };
    cell.alignment = { horizontal: "center", vertical: "middle" };
    cell.border = BORDER as ExcelJS.Borders;
    ws.getColumn(6 + i).width = 11;
  });
  headRow.height = 30;
  ws.getColumn(1).width = 30; ws.getColumn(2).width = 16;
  ws.getColumn(3).width = 13; ws.getColumn(4).width = 11; ws.getColumn(5).width = 11;

  let r = 5;
  for (const group of ctx.groups) {
    ws.mergeCells(r, 1, r, NCOL);
    const sec = ws.getCell(r, 1);
    sec.value = group.key.toUpperCase();
    sec.font = { name: "Roboto", size: 10, bold: true, color: { argb: WHITE } };
    sec.fill = { type: "pattern", pattern: "solid", fgColor: { argb: SECTION } };
    sec.alignment = { vertical: "middle", horizontal: "left", indent: 1 };
    ws.getRow(r).height = 18;
    r++;
    for (const p of group.people) {
      const row = ws.getRow(r);
      const label = p.currentShift ? `S${shiftIndex(group.shifts, p.currentShift) + 1}` : "";
      const meta = [p.name, p.ldap ?? "", p.relief ? "Relief" : p.jobRole, p.cohort ?? "", label];
      meta.forEach((v, i) => {
        const cell = row.getCell(i + 1);
        cell.value = v;
        cell.font = { name: "Arial", size: 9, color: { argb: BLACK } };
        cell.alignment = { horizontal: i === 0 ? "left" : "center", vertical: "middle", indent: i === 0 ? 1 : 0 };
        cell.border = BORDER as ExcelJS.Borders;
      });
      days.forEach((date, i) => {
        const cell = row.getCell(6 + i);
        const c = p.cells[date];
        const roster: RosterCell | undefined = c ? { kind: c.kind, shift: c.shift, ot: c.ot } : undefined;
        cell.value = cellLabel(roster, group.shifts);
        cell.font = { name: "Arial", size: 9, color: { argb: BLACK } };
        cell.alignment = { horizontal: "center", vertical: "middle" };
        cell.border = BORDER as ExcelJS.Borders;
        const fill = fillFor(c?.kind, c?.shift ? shiftIndex(group.shifts, c.shift) : -1);
        if (fill) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: fill } };
      });
      r++;
    }
  }

  const buffer = Buffer.from(await wb.xlsx.writeBuffer());
  const filename = `${project.name.replace(/[^A-Za-z0-9]+/g, "-")}-Fleet-Roster-${from}-to-${to}.xlsx`;
  return { buffer, filename };
}

function fillFor(kind: RosterKind | undefined, shiftIdx: number): string | null {
  if (!kind) return null;
  if (kind === "work" && shiftIdx >= 0) return SHIFT_FILL[shiftIdx % SHIFT_FILL.length]!;
  if (kind === "off") return OFF_FILL;
  if (kind === "holiday") return HOLIDAY_FILL;
  return LEAVE_FILL;
}
