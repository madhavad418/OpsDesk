import type { IComplianceControl, IComplianceRecord, IEmployee } from "./models";
import type { ComplianceStatus } from "./constants";

export interface ControlCellStatus {
  status: ComplianceStatus;
  lastCompletedAt?: string;
  lastResult?: string;
  nextDueAt?: string;
  daysLeft?: number; // negative = overdue by N days
  /** Expiry-based controls: the printed expiry on the record. nextDueAt is
   *  the same date, so everything that renews off nextDueAt keeps working. */
  expiresAt?: string;
  documentId?: string;
  /** The document belongs to an EARLIER record, not the current one — the
   *  latest check was filed without a file. Shown with a distinct clip so an
   *  old report is never mistaken for evidence of the current check. */
  documentIsOlder?: boolean;
  /** completedAt of the record the document belongs to. */
  documentAt?: string;
  /** A newer record exists but hasn't been senior-approved yet — the matrix
   *  status above is still computed from the last APPROVED record only. */
  hasPendingReview?: boolean;
  pendingCompletedAt?: string;
  /** Random mode only: in the current draw with no result yet — due_soon
   *  until the round's dueBy, overdue after. */
  surprisePending?: boolean;
  surpriseDrawnOn?: string;
  /** Random mode only: no first-time test on file, so not in the rotation. */
  needsBaseline?: boolean;
  /** Random mode only: not in the current draw, but a test is on file — the
   *  person is compliant and in the rotation. Shown as "Tested · date". */
  baselineOnly?: boolean;
  /** Verdict of the control's custom AI rule on the latest approved record. */
  aiRule?: { result: "pass" | "fail" | "unknown"; comment?: string };
  /** Same, for the newest record still awaiting review — so a "rule not met"
   *  shows red on the matrix before sign-off, not after. */
  pendingAiRule?: { result: "pass" | "fail" | "unknown"; comment?: string };
}

/** What surprise-mode status needs to know: the latest round per control.
 *  Loaded once per request via lib/surprise.ts latestDraws(). */
export interface SurpriseDrawLike {
  drawnOn: string;
  dueBy: string;
  employeeIds: { toString(): string }[];
}
export type DrawLookup = Map<string, SurpriseDrawLike>; // controlId -> latest draw

function toDateOnly(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function addDays(dateStr: string, days: number): string {
  const d = new Date(dateStr + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return toDateOnly(d);
}

export function todayStr(): string {
  return toDateOnly(new Date());
}

export function diffDays(a: string, b: string): number {
  return Math.round(
    (new Date(a + "T00:00:00Z").getTime() - new Date(b + "T00:00:00Z").getTime()) / 86400000
  );
}

export function controlApplies(control: IComplianceControl, employee: Pick<IEmployee, "jobRole">): boolean {
  if (!control.appliesToJobRoles?.length) return true;
  return control.appliesToJobRoles.includes(employee.jobRole);
}

/** Status of one employee against one control, given their latest APPROVED
 *  record. A failed latest check is treated as overdue — it needs to be redone.
 *
 *  Random mode inverts the default: nobody owes anything unless they are in
 *  the current draw — or, with requireBaseline, still have no first-time test.
 *  A caller that passes no draw context gets N/A for every surprise cell:
 *  under-reporting, never a false alarm. */
export function computeCellStatus(
  control: IComplianceControl,
  latest: IComplianceRecord | undefined,
  today = todayStr(),
  surprise?: { draw: SurpriseDrawLike | null | undefined; employeeId: string }
): ControlCellStatus {
  // Event-driven checks (post-collision, reasonable suspicion): nothing is
  // ever due, so nobody is "missing" — a record simply appears when the event
  // happened. A failed one still shows red.
  if (control.adHoc) {
    if (!latest) return { status: "not_applicable" };
    return {
      status: latest.result === "fail" ? "overdue" : "valid",
      lastCompletedAt: latest.completedAt,
      lastResult: latest.result,
      documentId: latest.documentId?.toString(),
    };
  }
  // Validity printed on the document (licence, permit, certificate). No
  // cadence at all — the record's own expiresAt decides. A record filed
  // without one can't be judged, so it sits at "missing" until it is entered.
  if (control.expiryBased) {
    if (!latest || !latest.expiresAt) return { status: "missing" };
    const daysLeft = diffDays(latest.expiresAt, today);
    const status: ComplianceStatus =
      latest.result === "fail" ? "overdue"
      : daysLeft < 0 ? "overdue"
      : daysLeft <= control.dueSoonDays ? "due_soon"
      : "valid";
    return {
      status,
      lastCompletedAt: latest.completedAt,
      lastResult: latest.result,
      nextDueAt: latest.expiresAt,
      expiresAt: latest.expiresAt,
      daysLeft,
      documentId: latest.documentId?.toString(),
    };
  }
  if (control.surprise?.enabled) {
    if (control.surprise.requireBaseline !== false && !latest) {
      return { status: "missing", needsBaseline: true };
    }
    const draw = surprise?.draw;
    const drawn = !!draw && !!surprise
      && draw.employeeIds.some((id) => id.toString() === surprise.employeeId);
    if (!draw || !drawn) {
      // Not on the hook this round. Someone with a test on file is compliant
      // — show that, never a dash: the early first-time uploads are exactly
      // these people. A dash is only for nothing on file and nothing owed.
      if (!latest) return { status: "not_applicable" };
      return {
        status: latest.result === "fail" ? "overdue" : "valid",
        lastCompletedAt: latest.completedAt,
        lastResult: latest.result,
        documentId: latest.documentId?.toString(),
        baselineOnly: true,
      };
    }
    // Only a check dated on/after the draw counts — an older test can't be
    // passed off as the surprise one.
    if (latest && latest.completedAt >= draw.drawnOn) {
      return {
        status: latest.result === "fail" ? "overdue" : "valid",
        lastCompletedAt: latest.completedAt,
        lastResult: latest.result,
        documentId: latest.documentId?.toString(),
        surpriseDrawnOn: draw.drawnOn,
      };
    }
    const daysLeft = diffDays(draw.dueBy, today);
    return {
      status: daysLeft < 0 ? "overdue" : "due_soon",
      nextDueAt: draw.dueBy,
      daysLeft,
      surprisePending: true,
      surpriseDrawnOn: draw.drawnOn,
      // Their previous (pre-draw) test, so the cell can still say when they
      // were last tested while the surprise result is outstanding.
      lastCompletedAt: latest?.completedAt,
      lastResult: latest?.result,
    };
  }
  if (!latest) return { status: "missing" };
  // One-time controls never come due again — a failed check still needs redoing.
  if (control.oneTime) {
    return {
      status: latest.result === "fail" ? "overdue" : "valid",
      lastCompletedAt: latest.completedAt,
      lastResult: latest.result,
      documentId: latest.documentId?.toString(),
    };
  }
  const nextDueAt = addDays(latest.completedAt, control.frequencyDays);
  const daysLeft = diffDays(nextDueAt, today);
  let status: ComplianceStatus;
  if (latest.result === "fail") status = "overdue";
  else if (daysLeft < 0) status = "overdue";
  else if (daysLeft <= control.dueSoonDays) status = "due_soon";
  else status = "valid";
  return {
    status,
    lastCompletedAt: latest.completedAt,
    lastResult: latest.result,
    nextDueAt,
    daysLeft,
    documentId: latest.documentId?.toString(),
  };
}

/** Latest record per (controlId, employeeId), optionally restricted to
 *  senior-approved records only — that's the trust boundary the official
 *  compliance matrix relies on (see buildMatrix). */
export function latestByControlEmployee(
  records: IComplianceRecord[],
  opts: { approvedOnly?: boolean } = {}
): Map<string, IComplianceRecord> {
  const map = new Map<string, IComplianceRecord>();
  for (const r of records) {
    if (opts.approvedOnly && r.approvalStatus !== "approved") continue;
    const key = `${r.controlId}_${r.employeeId}`;
    const prev = map.get(key);
    if (!prev || r.completedAt > prev.completedAt) map.set(key, r);
  }
  return map;
}

export interface ComplianceMatrix {
  employees: { id: string; name: string; ldap?: string; jobRole: string; status: string }[];
  controls: {
    id: string; key: string; name: string; frequencyDays: number; oneTime: boolean; adHoc: boolean;
    expiryBased: boolean; category: "compliance" | "training";
    dueSoonDays: number; requiresEvidence: boolean; appliesToJobRoles: string[];
    description?: string; active: boolean; aiRule?: string;
    surprise?: { enabled: boolean; intervalDays: number; percent: number; cooldownDays: number };
  }[];
  cells: Record<string, ControlCellStatus>; // `${controlId}_${employeeId}`
  totals: Record<ComplianceStatus, number>;
  pendingReviewCount: number;
}

/** Builds the official compliance matrix from senior-APPROVED records only.
 *  Records still awaiting review surface as `hasPendingReview` on their cell
 *  so managers can see something was submitted without it silently clearing
 *  (or falsely flagging) someone's compliance status before sign-off. */
export function buildMatrix(
  employees: IEmployee[],
  controls: IComplianceControl[],
  records: IComplianceRecord[],
  draws: DrawLookup = new Map()
): ComplianceMatrix {
  const approvedLatest = latestByControlEmployee(records, { approvedOnly: true });
  const pendingLatest = latestByControlEmployee(
    records.filter((r) => r.approvalStatus === "pending")
  );
  // The paperclip means "evidence is on file for this check", but the newest
  // record isn't always the one carrying it — a manual or seeded entry can
  // supersede an uploaded one. Fall back to the newest record that has a file
  // so an uploaded document never disappears from the matrix.
  const latestWithDoc = latestByControlEmployee(
    records.filter((r) => r.documentId),
    { approvedOnly: true }
  );
  const cells: Record<string, ControlCellStatus> = {};
  const totals: Record<ComplianceStatus, number> = {
    valid: 0, due_soon: 0, overdue: 0, missing: 0, not_applicable: 0,
  };
  let pendingReviewCount = 0;
  const today = todayStr();
  for (const c of controls) {
    for (const e of employees) {
      const key = `${c._id}_${e._id}`;
      // Out of scope for this role — but only park it at "—" while nothing is
      // on file. Once someone records one manually (a Depot Ops MVR, say) the
      // record must be shown, not swallowed behind a dash.
      if (!controlApplies(c, e) && !approvedLatest.has(key) && !pendingLatest.has(key)) {
        cells[key] = { status: "not_applicable" };
        totals.not_applicable++;
        continue;
      }
      const cell = computeCellStatus(c, approvedLatest.get(key), today, {
        draw: draws.get(c._id.toString()), employeeId: e._id.toString(),
      });
      const approved = approvedLatest.get(key);
      if (approved?.aiRuleResult) cell.aiRule = { result: approved.aiRuleResult, comment: approved.aiRuleComment };
      const pending = pendingLatest.get(key);
      if (pending) {
        cell.hasPendingReview = true;
        cell.pendingCompletedAt = pending.completedAt;
        if (pending.aiRuleResult) cell.pendingAiRule = { result: pending.aiRuleResult, comment: pending.aiRuleComment };
        pendingReviewCount++;
      }
      if (cell.documentId) {
        cell.documentAt = approved?.completedAt;
      } else {
        const older = latestWithDoc.get(key);
        if (older) {
          cell.documentId = older.documentId?.toString();
          cell.documentAt = older.completedAt;
          // Same date = the same check filed twice, one entry carrying the
          // file. Only a genuinely earlier date is an "old" document.
          cell.documentIsOlder = older.completedAt !== approved?.completedAt;
        }
      }
      cells[key] = cell;
      totals[cell.status]++;
    }
  }
  return {
    employees: employees.map((e) => ({
      id: e._id.toString(), name: e.name, ldap: e.ldap, jobRole: e.jobRole, status: e.status, cohort: e.cohort,
      googleOnboardingDate: e.googleOnboardingDate, firstTravelDate: e.firstTravelDate, trainingStartDate: e.trainingStartDate,
      trainingCompletionDate: e.trainingCompletionDate, trainingResult: e.trainingResult ?? null, trainingComment: e.trainingComment ?? "",
    })),
    controls: controls.map((c) => ({
      id: c._id.toString(), key: c.key, name: c.name,
      frequencyDays: c.frequencyDays, oneTime: !!c.oneTime, adHoc: !!c.adHoc,
      expiryBased: !!c.expiryBased, category: c.category ?? "compliance", dueSoonDays: c.dueSoonDays,
      requiresEvidence: c.requiresEvidence, appliesToJobRoles: c.appliesToJobRoles,
      description: c.description, active: c.active, aiRule: c.aiRule?.trim() || undefined,
      surprise: c.surprise && { ...c.surprise },
    })),
    cells,
    totals,
    pendingReviewCount,
  };
}
