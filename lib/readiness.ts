import type { ComplianceStatus } from "./constants";

/** The readiness engine — DataSheet.xlsx "Readiness Logic", implemented once.
 *
 *  Every dashboard figure about readiness comes from here: a planned
 *  team-shift is READY only if all nine mandatory dependencies pass, and each
 *  failure produces a blocker naming the person, vehicle or shift, its owner
 *  and its severity. Nothing here averages percentages.
 *
 *  Pure on purpose. Inputs are plain objects and callbacks, so the P0 test
 *  cases in scripts/check-readiness.ts run without a database, and the
 *  production loader (lib/readiness-load.ts) is the only place that knows
 *  about Mongo. Validity is always evaluated ON THE SHIFT DATE — a licence
 *  that expires tomorrow passes today's shift and fails Thursday's. */

export type Severity = "RED" | "AMBER";
export type BlockerType =
  | "crew" | "roster" | "attendance" | "training" | "compliance"
  | "employee_block" | "vehicle" | "vehicle_status" | "safety_hold";

export interface Blocker {
  type: BlockerType;
  severity: Severity;
  entityType: "employee" | "vehicle" | "team_shift";
  entityId: string;
  entityName: string;
  reason: string;
  /** Who fixes it. Fixed per type so the drawer can route it. */
  owner: "Ops" | "HR" | "Compliance" | "Training" | "Fleet" | "Safety";
  /** When it must be fixed by — the shift start for anything blocking it. */
  dueAt?: string;
  affectedShiftId: string;
  affectedShiftCode: string;
  date: string;
  shift: string;
}

export interface Crew { employeeId: string; role: string }
export interface TeamShiftInput {
  id: string; date: string; shift: string; code: string;
  vehicleId?: string | null;
  crew: Crew[];
  planned: boolean;
  completionStatus: "planned" | "started" | "completed" | "cancelled";
  /** "HH:MM" start, for the attendance rule (unmarked before start is fine). */
  startsAt?: string;
}
export interface EmployeeInput {
  id: string; name: string; role: string; status: string;
  deploymentBlock?: { reason: string; since: string; until?: string } | null;
}
export interface VehicleInput { id: string; code: string; status: string; safetyHold: boolean; safetyHoldReason?: string }
export interface ControlInput {
  id: string; name: string; category: "compliance" | "training";
  appliesToRoles: string[]; adHoc: boolean; expiryBased: boolean;
}

export interface EvalContext {
  today: string;
  /** Local hour now, for "has the shift started". */
  nowHour: number;
  requiredRoles: { role: string; count: number }[];
  employees: Map<string, EmployeeInput>;
  vehicles: Map<string, VehicleInput>;
  controls: ControlInput[];
  /** Status of one control for one person AS OF a date. Production wraps
   *  computeCellStatus(control, latestApproved, date). */
  cellStatus: (controlId: string, employeeId: string, date: string) => ComplianceStatus | undefined;
  /** Days until the item lapses as of `date`, for the ≤7d / 8–30d risk bands. */
  daysLeft: (controlId: string, employeeId: string, date: string) => number | null;
  onLeave: (employeeId: string, date: string) => boolean;
  /** Attendance status for the date; undefined = not recorded. */
  attendance: (employeeId: string, date: string) => string | undefined;
  /** Every team-shift in the window, for overlap and duplicate detection. */
  allTeamShifts: TeamShiftInput[];
}

export interface TeamShiftReadiness {
  teamShiftId: string;
  code: string;
  date: string;
  shift: string;
  planned: boolean;
  crew_ready: boolean;
  roster_ready: boolean;
  attendance_ready: boolean;
  training_ready: boolean;
  compliance_ready: boolean;
  employee_ready: boolean;
  vehicle_ready: boolean;
  safety_ready: boolean;
  overall_ready: boolean;
  blockers: Blocker[];
  /** AMBER items that do not block but will (expiring within 7 days etc.). */
  risks: Blocker[];
}

const ON_SHIFT = new Set(["present", "late", "half_day"]);

function startHour(hhmm?: string): number | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm ?? "");
  return m ? Number(m[1]) + Number(m[2]) / 60 : null;
}

function appliesTo(c: ControlInput, role: string): boolean {
  return !c.appliesToRoles.length || c.appliesToRoles.includes(role);
}

export function evaluateTeamShift(ts: TeamShiftInput, ctx: EvalContext): TeamShiftReadiness {
  const blockers: Blocker[] = [];
  const risks: Blocker[] = [];
  const base = { affectedShiftId: ts.id, affectedShiftCode: ts.code, date: ts.date, shift: ts.shift, dueAt: `${ts.date} ${ts.startsAt ?? ""}`.trim() };
  const block = (b: Omit<Blocker, keyof typeof base | "severity"> & { severity?: Severity }) =>
    blockers.push({ severity: "RED", ...base, ...b });
  const risk = (b: Omit<Blocker, keyof typeof base | "severity">) =>
    risks.push({ severity: "AMBER", ...base, ...b });

  const crew = ts.crew
    .map((c) => ({ ...c, emp: ctx.employees.get(c.employeeId) }))
    .filter((c) => c.emp && c.emp.status === "active");
  const isToday = ts.date === ctx.today;
  const isPast = ts.date < ctx.today;
  const started = isToday && (startHour(ts.startsAt) ?? 0) <= ctx.nowHour;

  // 1. Required crew filled ----------------------------------------------------
  const required = ctx.requiredRoles.length ? ctx.requiredRoles : [{ role: "Driver", count: 1 }];
  let crew_ready = true;
  for (const r of required) {
    const have = crew.filter((c) => c.role === r.role).length;
    if (have < r.count) {
      crew_ready = false;
      block({
        type: "crew", entityType: "team_shift", entityId: ts.id, entityName: ts.code,
        reason: `Needs ${r.count} ${r.role}${r.count > 1 ? "s" : ""}, has ${have}`, owner: "Ops",
      });
    }
  }

  // 2. Roster valid --------------------------------------------------------------
  let roster_ready = true;
  const siblings = ctx.allTeamShifts.filter(
    (o) => o.id !== ts.id && o.date === ts.date && o.shift === ts.shift && o.planned && o.completionStatus !== "cancelled"
  );
  for (const c of crew) {
    const emp = c.emp!;
    if (c.role !== emp.role) {
      roster_ready = false;
      block({ type: "roster", entityType: "employee", entityId: emp.id, entityName: emp.name,
        reason: `Rostered as ${c.role} but is a ${emp.role}`, owner: "Ops" });
    }
    const dup = siblings.find((o) => o.crew.some((x) => x.employeeId === emp.id));
    if (dup) {
      roster_ready = false;
      block({ type: "roster", entityType: "employee", entityId: emp.id, entityName: emp.name,
        reason: `Also rostered on ${dup.code} at the same time`, owner: "Ops" });
    }
    if (ctx.onLeave(emp.id, ts.date)) {
      roster_ready = false;
      block({ type: "roster", entityType: "employee", entityId: emp.id, entityName: emp.name,
        reason: `On approved leave on ${ts.date} but still rostered`, owner: "Ops" });
    }
  }
  if (ts.vehicleId) {
    const dupV = siblings.find((o) => o.vehicleId === ts.vehicleId);
    if (dupV) {
      roster_ready = false;
      const v = ctx.vehicles.get(ts.vehicleId);
      block({ type: "roster", entityType: "vehicle", entityId: ts.vehicleId, entityName: v?.code ?? ts.vehicleId,
        reason: `Also assigned to ${dupV.code} at the same time`, owner: "Fleet" });
    }
  }

  // 3. Attendance / availability -------------------------------------------------
  // Today: a recorded absence blocks; nothing recorded yet is a data gap, not a
  // known unavailability, so it is a risk once the shift has started. Future:
  // leave is the only known unavailability and dependency 2 already caught it.
  // Past: history — completionStatus says what happened, not attendance.
  let attendance_ready = true;
  if (isToday && !isPast) {
    for (const c of crew) {
      const emp = c.emp!;
      const st = ctx.attendance(emp.id, ts.date);
      if (st && !ON_SHIFT.has(st)) {
        attendance_ready = false;
        block({ type: "attendance", entityType: "employee", entityId: emp.id, entityName: emp.name,
          reason: `Marked ${st.replace(/_/g, " ")} today`, owner: "Ops" });
      } else if (!st && started) {
        risk({ type: "attendance", entityType: "employee", entityId: emp.id, entityName: emp.name,
          reason: "The shift has begun but no check-in is on Attendance yet", owner: "Ops" });
      }
    }
  }

  // 4 & 5. Training and compliance valid ON THE SHIFT DATE -----------------------
  let training_ready = true, compliance_ready = true;
  for (const c of crew) {
    const emp = c.emp!;
    for (const ctl of ctx.controls) {
      if (ctl.adHoc || !appliesTo(ctl, emp.role)) continue;
      const st = ctx.cellStatus(ctl.id, emp.id, ts.date);
      if (st === undefined || st === "not_applicable" || st === "valid") {
        continue;
      }
      const isTraining = ctl.category === "training";
      const owner = isTraining ? "Training" : "Compliance";
      if (st === "due_soon") {
        // Still valid on the date. Flag the imminent lapse as a risk band.
        const left = ctx.daysLeft(ctl.id, emp.id, ts.date);
        if (left !== null && left <= 7) {
          risk({ type: isTraining ? "training" : "compliance", entityType: "employee", entityId: emp.id, entityName: emp.name,
            reason: `${ctl.name} ${ctl.expiryBased ? "expires" : "is due"} ${left <= 0 ? "today" : `in ${left} day${left === 1 ? "" : "s"}`}`, owner });
        }
        continue;
      }
      if (isTraining) training_ready = false; else compliance_ready = false;
      block({
        type: isTraining ? "training" : "compliance", entityType: "employee", entityId: emp.id, entityName: emp.name,
        reason: st === "overdue"
          ? `${ctl.name} ${ctl.expiryBased ? "has expired" : "is overdue"} — record a new one`
          : `${ctl.name} not recorded yet`,
        owner,
      });
    }
  }

  // 6. No employee block -----------------------------------------------------------
  let employee_ready = true;
  for (const c of crew) {
    const emp = c.emp!;
    const b = emp.deploymentBlock;
    if (b && b.since <= ts.date && (!b.until || b.until >= ts.date)) {
      employee_ready = false;
      block({ type: "employee_block", entityType: "employee", entityId: emp.id, entityName: emp.name,
        reason: `Blocked from deployment: ${b.reason}`, owner: "HR" });
    }
  }

  // 7, 8, 9. Vehicle — optional. Teams are planned from the roster, not from
  // cars, so no car is fine; a car that IS assigned must be usable.
  let vehicle_ready = true, safety_ready = true;
  const vehicle = ts.vehicleId ? ctx.vehicles.get(ts.vehicleId) : undefined;
  if (ts.vehicleId && (!vehicle || vehicle.status === "retired")) {
    vehicle_ready = false;
    block({ type: "vehicle", entityType: "team_shift", entityId: ts.id, entityName: ts.code,
      reason: vehicle ? "Assigned vehicle is retired" : "Assigned vehicle no longer exists", owner: "Fleet" });
  } else if (vehicle) {
    if (vehicle.status !== "operational") {
      vehicle_ready = false;
      block({ type: "vehicle_status", entityType: "vehicle", entityId: vehicle.id, entityName: vehicle.code,
        reason: `Vehicle is ${vehicle.status.replace(/_/g, " ")}`, owner: "Fleet" });
    }
    if (vehicle.safetyHold) {
      safety_ready = false;
      block({ type: "safety_hold", entityType: "vehicle", entityId: vehicle.id, entityName: vehicle.code,
        reason: `Safety hold${vehicle.safetyHoldReason ? `: ${vehicle.safetyHoldReason}` : ""}`, owner: "Safety" });
    }
  }

  return {
    teamShiftId: ts.id, code: ts.code, date: ts.date, shift: ts.shift, planned: ts.planned,
    crew_ready, roster_ready, attendance_ready, training_ready, compliance_ready,
    employee_ready, vehicle_ready, safety_ready,
    overall_ready: blockers.length === 0,
    blockers, risks,
  };
}

/** Planned = in the denominator. Cancelled shifts are delivery failures, not
 *  readiness failures, so they drop out here and count in delivery instead. */
export function isPlanned(ts: TeamShiftInput): boolean {
  return ts.planned && ts.completionStatus !== "cancelled";
}

export function evaluateAll(teamShifts: TeamShiftInput[], ctx: EvalContext): TeamShiftReadiness[] {
  return teamShifts.filter(isPlanned).map((ts) => evaluateTeamShift(ts, ctx));
}

/** Operational Readiness for a set of evaluated team-shifts. Null = "No
 *  planned operation" — never 0%. */
export function readinessPct(results: TeamShiftReadiness[]): number | null {
  if (!results.length) return null;
  return Math.round((results.filter((r) => r.overall_ready).length / results.length) * 100);
}

export function ragForReadiness(pct: number | null): "GREEN" | "AMBER" | "RED" | "NONE" {
  if (pct === null) return "NONE";
  return pct >= 95 ? "GREEN" : pct >= 90 ? "AMBER" : "RED";
}

/** Roster exceptions are the engine's roster/vehicle blockers, de-duplicated
 *  per entity so one person on two conflicting shifts is one exception. */
export function rosterExceptions(results: TeamShiftReadiness[]) {
  const seen = new Set<string>();
  const out: Blocker[] = [];
  for (const r of results) {
    for (const b of r.blockers) {
      if (b.type !== "roster" && b.type !== "crew" && b.type !== "vehicle" && b.type !== "compliance" && b.type !== "training") continue;
      const key = `${b.type}|${b.entityId}|${b.reason}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(b);
    }
  }
  return out;
}
