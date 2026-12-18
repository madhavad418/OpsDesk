import {
  Employee, Attendance, LeaveRequest, ComplianceControl, ComplianceRecord, Vehicle, TeamShift,
  type IProject, type ITeamShift,
} from "./models";
import { computeCellStatus, latestByControlEmployee, todayStr } from "./compliance";
import { latestDraws } from "./surprise";
import { parseShiftRange } from "./shift";
import {
  evaluateAll, type EvalContext, type TeamShiftInput, type EmployeeInput, type VehicleInput,
  type ControlInput, type TeamShiftReadiness,
} from "./readiness";

/** The only place that knows how to build a readiness context from Mongo.
 *  Everything the engine needs for a date window is loaded once here, so a
 *  dashboard with fifteen panels costs one set of queries, not fifteen. */

export function localHour(timezone: string, at = new Date()): number {
  const h = new Intl.DateTimeFormat("en-GB", { timeZone: timezone || "UTC", hour: "2-digit", hour12: false })
    .formatToParts(at).find((p) => p.type === "hour")?.value;
  return Number(h ?? 0);
}

export function shiftStartHHMM(shift: string): string | undefined {
  const r = parseShiftRange(shift);
  if (!r) return undefined;
  const h = Math.floor(r.startHour), m = Math.round((r.startHour - h) * 60);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function toTeamShiftInput(t: ITeamShift): TeamShiftInput {
  return {
    id: t._id.toString(), date: t.date, shift: t.shift, code: t.code,
    vehicleId: t.vehicleId?.toString() ?? null,
    crew: t.crew.map((c) => ({ employeeId: c.employeeId.toString(), role: c.role })),
    planned: t.planned, completionStatus: t.completionStatus,
    startsAt: shiftStartHHMM(t.shift),
  };
}

export interface ReadinessBundle {
  ctx: EvalContext;
  teamShifts: ITeamShift[];
  inputs: TeamShiftInput[];
  results: TeamShiftReadiness[];
  employees: Map<string, EmployeeInput>;
  vehicles: Map<string, VehicleInput>;
}

export async function loadReadiness(project: IProject, from: string, to: string): Promise<ReadinessBundle> {
  const today = todayStr();
  const [emps, vehs, controls, records, draws, leaves, attendance, teamShifts] = await Promise.all([
    Employee.find({ projectId: project._id, status: "active" }).lean(),
    Vehicle.find({ projectId: project._id }).lean(),
    ComplianceControl.find({ projectId: project._id, active: true }),
    ComplianceRecord.find({ projectId: project._id }),
    latestDraws(project._id),
    LeaveRequest.find({ projectId: project._id, status: "approved", startDate: { $lte: to }, endDate: { $gte: from } })
      .select("employeeId startDate endDate").lean(),
    Attendance.find({ projectId: project._id, date: { $gte: from, $lte: to } }).select("employeeId date status").lean(),
    TeamShift.find({ projectId: project._id, date: { $gte: from, $lte: to } }).sort({ date: 1, shift: 1, code: 1 }),
  ]);

  const employees = new Map<string, EmployeeInput>(emps.map((e) => [e._id.toString(), {
    id: e._id.toString(), name: e.name, role: e.jobRole, status: e.status,
    deploymentBlock: e.deploymentBlock ?? null,
  }]));
  const vehicles = new Map<string, VehicleInput>(vehs.map((v) => [v._id.toString(), {
    id: v._id.toString(), code: v.code, status: v.status, safetyHold: !!v.safetyHold, safetyHoldReason: v.safetyHoldReason,
  }]));
  const controlInputs: ControlInput[] = controls.map((c) => ({
    id: c._id.toString(), name: c.name, category: c.category ?? "compliance",
    appliesToRoles: c.appliesToJobRoles ?? [], adHoc: !!c.adHoc, expiryBased: !!c.expiryBased,
  }));
  const controlById = new Map(controls.map((c) => [c._id.toString(), c]));
  const latest = latestByControlEmployee(records, { approvedOnly: true });

  // Validity AS OF a date: the existing status machine already takes "today"
  // as a parameter, so a shift date simply goes in its place.
  const cell = (controlId: string, employeeId: string, date: string) => {
    const control = controlById.get(controlId);
    if (!control) return undefined;
    return computeCellStatus(control, latest.get(`${controlId}_${employeeId}`), date, {
      draw: draws.get(controlId), employeeId,
    });
  };

  const leaveByEmp = new Map<string, { s: string; e: string }[]>();
  for (const l of leaves) {
    const k = l.employeeId.toString();
    leaveByEmp.set(k, [...(leaveByEmp.get(k) ?? []), { s: l.startDate, e: l.endDate }]);
  }
  const attByKey = new Map(attendance.map((a) => [`${a.employeeId.toString()}_${a.date}`, a.status]));

  const inputs = teamShifts.map(toTeamShiftInput);
  const ctx: EvalContext = {
    today,
    nowHour: localHour(project.timezone),
    requiredRoles: project.teamRoles?.length ? project.teamRoles : [{ role: "Driver", count: 1 }],
    employees, vehicles, controls: controlInputs,
    cellStatus: (c, e, d) => cell(c, e, d)?.status,
    daysLeft: (c, e, d) => cell(c, e, d)?.daysLeft ?? null,
    onLeave: (e, d) => (leaveByEmp.get(e) ?? []).some((r) => r.s <= d && r.e >= d),
    attendance: (e, d) => attByKey.get(`${e}_${d}`),
    allTeamShifts: inputs,
  };
  return { ctx, teamShifts, inputs, results: evaluateAll(inputs, ctx), employees, vehicles };
}
