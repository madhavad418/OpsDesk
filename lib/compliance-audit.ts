import { Types } from "mongoose";
import {
  ComplianceControl, ComplianceRecord, ComplianceAuditBatch, Employee, User,
  Attendance, LeaveRequest,
  type IComplianceControl, type IComplianceRecord, type IProject, type IComplianceAuditBatch,
  type AuditItemKind,
} from "./models";
import { controlApplies, latestByControlEmployee, todayStr, addDays, diffDays } from "./compliance";
import { shuffle } from "./surprise";

export interface AuditConfig { enabled: boolean; percent: number; weekday: number }
export const AUDIT_DEFAULTS: AuditConfig = { enabled: false, percent: 20, weekday: 1 }; // Monday

export function auditConfig(project: Pick<IProject, "complianceAudit">): AuditConfig {
  const c = project.complianceAudit;
  return {
    enabled: !!c?.enabled,
    percent: c?.percent ?? AUDIT_DEFAULTS.percent,
    weekday: c?.weekday ?? AUDIT_DEFAULTS.weekday,
  };
}

function onWeekday(date: string, weekday: number): boolean {
  return new Date(date + "T00:00:00Z").getUTCDay() === weekday;
}

/** First occurrence of the anchor weekday strictly after `after`. Mirrors
 *  lib/surprise.ts nextRunAfter's `intervalDays - 6` gap (here intervalDays
 *  is fixed at 7, so the gap is 1 day) — enough that an off-schedule manual
 *  draw isn't immediately followed by the regular round the very next day,
 *  without pushing a mid-week draw all the way to the week after next. */
export function nextAuditRunAfter(after: string, weekday: number): string {
  let d = addDays(after, 1);
  for (let i = 0; i < 30 && !onWeekday(d, weekday); i++) d = addDays(d, 1);
  return d;
}

/** Never drawn → the first anchor weekday on or after today. */
export function nextAuditRunOn(
  last: Pick<IComplianceAuditBatch, "drawnOn"> | null,
  weekday: number,
  today = todayStr()
): string {
  if (last) return nextAuditRunAfter(last.drawnOn, weekday);
  let d = today;
  for (let i = 0; i < 30 && !onWeekday(d, weekday); i++) d = addDays(d, 1);
  return d;
}

export interface AuditCandidate {
  kind: AuditItemKind;
  recordId: Types.ObjectId;
  controlId?: Types.ObjectId;
  employeeId: Types.ObjectId;
}

/** Everything on file that a manager could re-verify, across every protocol
 *  — not just compliance tests. One flat pool so the draw is genuinely
 *  random over the complete data rather than random-within-compliance:
 *
 *    compliance — the latest approved record per (control, employee). A
 *                 "missing" cell has nothing to check, so it never enters.
 *    attendance — every attendance row in the window.
 *    leave      — every decided (approved/rejected) request.
 *
 *  Pure and DB-free so it stays trivially testable. */
export function eligibleForAudit(
  employees: { _id: Types.ObjectId; jobRole: string }[],
  controls: IComplianceControl[],
  records: IComplianceRecord[],
  attendance: { _id: Types.ObjectId; employeeId: Types.ObjectId }[] = [],
  leave: { _id: Types.ObjectId; employeeId: Types.ObjectId }[] = []
): AuditCandidate[] {
  const onRoster = new Set(employees.map((e) => e._id.toString()));
  const latest = latestByControlEmployee(records, { approvedOnly: true });
  const out: AuditCandidate[] = [];
  for (const c of controls) {
    for (const e of employees) {
      if (!controlApplies(c, e)) continue;
      const rec = latest.get(`${c._id}_${e._id}`);
      if (rec) out.push({ kind: "compliance", recordId: rec._id, controlId: c._id, employeeId: e._id });
    }
  }
  // Rows belonging to someone off the active roster are skipped — there is
  // nobody to follow up with, so they'd only dilute the sample.
  for (const a of attendance) {
    if (onRoster.has(a.employeeId.toString())) {
      out.push({ kind: "attendance", recordId: a._id, employeeId: a.employeeId });
    }
  }
  for (const l of leave) {
    if (onRoster.has(l.employeeId.toString())) {
      out.push({ kind: "leave", recordId: l._id, employeeId: l.employeeId });
    }
  }
  return out;
}

/** Random `percent`% of the pool, at least 1 if the pool is non-empty. No
 *  cooldown — unlike Random mode, nothing stops the same record coming up
 *  again next week; a QA spot-check isn't diluted by repeats the way a
 *  driver's testing schedule would be. */
export function pickAuditSample(pool: AuditCandidate[], percent: number): AuditCandidate[] {
  if (!pool.length) return [];
  const n = Math.max(1, Math.ceil((pool.length * percent) / 100));
  return shuffle(pool).slice(0, n);
}

export class AuditError extends Error {}

/** Runs one weekly round for a project. Returns null when nothing should
 *  happen (audit off, not due yet, nothing on file to sample). Throws
 *  AuditError only for a forced draw the caller cannot have. */
export async function runComplianceAudit(
  project: IProject,
  opts: { force?: boolean; drawnBy?: string } = {}
): Promise<IComplianceAuditBatch | null> {
  const cfg = auditConfig(project);
  if (!cfg.enabled) return null;

  const today = todayStr();
  const last = await ComplianceAuditBatch.findOne({ projectId: project._id }).sort({ drawnAt: -1 });
  if (last?.drawnOn === today) {
    if (opts.force) throw new AuditError("A round was already drawn today");
    return null;
  }
  if (!opts.force && today < nextAuditRunOn(last, cfg.weekday, today)) return null;

  // Attendance is capped to the last 90 days: older rows are settled payroll
  // history, and without a bound the pool would be almost entirely attendance.
  const attendanceFrom = addDays(today, -90);
  const [employees, controls, records, attendance, leave] = await Promise.all([
    Employee.find({ projectId: project._id, status: "active" }).select("jobRole"),
    ComplianceControl.find({ projectId: project._id, active: true }),
    ComplianceRecord.find({ projectId: project._id }),
    Attendance.find({ projectId: project._id, date: { $gte: attendanceFrom, $lte: today } }).select("employeeId").lean(),
    LeaveRequest.find({ projectId: project._id, status: { $in: ["approved", "rejected"] } }).select("employeeId").lean(),
  ]);

  const pool = eligibleForAudit(employees, controls, records, attendance, leave);
  if (!pool.length) {
    if (opts.force) throw new AuditError("Nothing on file yet to sample — no compliance records, attendance or decided leave");
    return null;
  }
  const sample = pickAuditSample(pool, cfg.percent);

  return ComplianceAuditBatch.create({
    projectId: project._id,
    drawnAt: new Date(),
    drawnOn: today,
    dueBy: addDays(today, 7),
    poolSize: pool.length,
    items: sample.map((s) => ({ ...s, status: "pending" as const })),
    drawnBy: opts.drawnBy ? new Types.ObjectId(opts.drawnBy) : undefined,
  });
}

export interface AuditItemRow {
  kind: AuditItemKind;
  recordId: string; controlId?: string; controlName: string;
  employeeId: string; employeeName: string;
  /** One line describing what is being checked, e.g. "Present · 12 Aug 2026,
   *  08:00–17:00" — built per kind so the reviewer knows what to look at. */
  detail: string;
  completedAt?: string; result?: string;
  /** Evidence already attached to the underlying row. */
  documentId?: string;
  /** Evidence the reviewer uploaded during this check. */
  auditDocumentId?: string;
  status: "pending" | "validated" | "flagged";
  validatedByName?: string; validatedAt?: Date; note?: string;
}

const KIND_LABEL: Record<AuditItemKind, string> = {
  compliance: "Compliance", attendance: "Attendance", leave: "Leave",
};
export { KIND_LABEL };

/** Resolves a batch's item stubs against live control/employee/record data
 *  for display — batches store only ids, everything human-readable is
 *  joined here (same convention as the alerts routes). */
export async function serializeAuditItems(batch: IComplianceAuditBatch): Promise<AuditItemRow[]> {
  const idsOf = (kind: AuditItemKind) =>
    batch.items.filter((i) => (i.kind ?? "compliance") === kind).map((i) => i.recordId);
  const controlIds = [...new Set(
    batch.items.map((i) => i.controlId?.toString()).filter((id): id is string => !!id)
  )];
  const employeeIds = [...new Set(batch.items.map((i) => i.employeeId.toString()))];
  const validatorIds = [...new Set(
    batch.items.map((i) => i.validatedBy?.toString()).filter((id): id is string => !!id)
  )];

  const [controls, employees, records, attendance, leave, validators] = await Promise.all([
    ComplianceControl.find({ _id: { $in: controlIds } }).select("name").lean(),
    Employee.find({ _id: { $in: employeeIds } }).select("name").lean(),
    ComplianceRecord.find({ _id: { $in: idsOf("compliance") } }).select("completedAt result documentId").lean(),
    Attendance.find({ _id: { $in: idsOf("attendance") } })
      .select("date status shift checkIn checkOut breakMinutes approvalStatus").lean(),
    LeaveRequest.find({ _id: { $in: idsOf("leave") } })
      .select("startDate endDate days status type categoryName plannedType documentId").lean(),
    validatorIds.length ? User.find({ _id: { $in: validatorIds } }).select("name").lean() : Promise.resolve([]),
  ]);
  const controlName = new Map(controls.map((c) => [c._id.toString(), c.name]));
  const employeeName = new Map(employees.map((e) => [e._id.toString(), e.name]));
  const recordById = new Map(records.map((r) => [r._id.toString(), r]));
  const attById = new Map(attendance.map((a) => [a._id.toString(), a]));
  const leaveById = new Map(leave.map((l) => [l._id.toString(), l]));
  const validatorName = new Map(validators.map((u) => [u._id.toString(), u.name]));

  return batch.items.map((i) => {
    const kind = (i.kind ?? "compliance") as AuditItemKind;
    const id = i.recordId.toString();
    const base = {
      kind,
      recordId: id,
      controlId: i.controlId?.toString(),
      employeeId: i.employeeId.toString(),
      employeeName: employeeName.get(i.employeeId.toString()) ?? "Unknown",
      auditDocumentId: i.documentId?.toString(),
      status: i.status,
      validatedByName: i.validatedBy ? validatorName.get(i.validatedBy.toString()) : undefined,
      validatedAt: i.validatedAt,
      note: i.note,
    };
    if (kind === "attendance") {
      const a = attById.get(id);
      const hours = [a?.checkIn, a?.checkOut].filter(Boolean).join("–");
      return {
        ...base,
        controlName: "Attendance",
        detail: a
          ? [fmtDay(a.date), a.status.replace(/_/g, " "), hours || null,
             a.breakMinutes ? `${a.breakMinutes}m break` : null,
             a.approvalStatus === "pending" ? "awaiting approval" : null].filter(Boolean).join(" · ")
          : "Attendance row no longer exists",
        completedAt: a?.date,
        result: a?.status,
      };
    }
    if (kind === "leave") {
      const l = leaveById.get(id);
      return {
        ...base,
        controlName: "Leave",
        detail: l
          ? [l.categoryName || l.type, `${fmtDay(l.startDate)} → ${fmtDay(l.endDate)}`,
             `${l.days}d`, l.status, l.plannedType ?? null,
             l.documentId ? null : "NO ATTACHMENT"].filter(Boolean).join(" · ")
          : "Leave request no longer exists",
        completedAt: l?.startDate,
        result: l?.status,
        documentId: l?.documentId?.toString(),
      };
    }
    const rec = recordById.get(id);
    const name = i.controlId ? controlName.get(i.controlId.toString()) ?? "Unknown control" : "Unknown control";
    return {
      ...base,
      controlName: name,
      detail: rec
        ? `${name} · ${rec.result ?? "?"} on ${fmtDay(rec.completedAt)}${rec.documentId ? "" : " · no document"}`
        : "Compliance record no longer exists",
      completedAt: rec?.completedAt,
      result: rec?.result,
      documentId: rec?.documentId?.toString(),
    };
  });
}

/** DD Mon YYYY without pulling the client-side formatter into a lib module. */
function fmtDay(d?: string): string {
  if (!d) return "—";
  const dt = new Date(d + "T00:00:00Z");
  return Number.isNaN(dt.getTime()) ? d
    : dt.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

export function auditOverdue(batch: Pick<IComplianceAuditBatch, "dueBy" | "items">, today = todayStr()): boolean {
  return diffDays(batch.dueBy, today) < 0 && batch.items.some((i) => i.status === "pending");
}
