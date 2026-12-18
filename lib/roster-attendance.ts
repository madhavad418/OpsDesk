import { Types } from "mongoose";
import { Attendance, LeaveRequest, RosterDay } from "./models";
import { leaveMap } from "./roster-store";
import type { PlanDay } from "./plan-match";

/** The link between the Shift Roster Plan and Attendance, server side.
 *
 *  plannedDays — what the roster plan says each person does each day, with
 *  approved leave laid over a work/off day exactly as the roster grid shows it
 *  (lib/roster-store loadRosterContext), so both tabs read the same plan.
 *  actualDays  — what attendance recorded, for the roster grid. */

export async function plannedDays(projectId: Types.ObjectId, from: string, to: string) {
  const [days, leaves] = await Promise.all([
    RosterDay.find({ projectId, date: { $gte: from, $lte: to } }).select("employeeId date kind shift ot").lean(),
    LeaveRequest.find({ projectId, status: "approved", startDate: { $lte: to }, endDate: { $gte: from } })
      .select("employeeId startDate endDate type categoryName").lean(),
  ]);
  const out = new Map<string, Map<string, PlanDay>>();
  const put = (emp: string, date: string, p: PlanDay) => {
    const mine = out.get(emp) ?? new Map<string, PlanDay>();
    mine.set(date, p);
    out.set(emp, mine);
  };
  for (const d of days) put(d.employeeId.toString(), d.date, { kind: d.kind, shift: d.shift, ot: d.ot || undefined });
  for (const [emp, dates] of leaveMap(leaves)) {
    for (const [date, kind] of dates) {
      if (date < from || date > to) continue;
      const cur = out.get(emp)?.get(date);
      if (!cur || cur.kind === "off" || cur.kind === "work") put(emp, date, { kind });
    }
  }
  return out;
}

/** Flattened for JSON: one entry per planned person-day. */
export function planRows(plan: Map<string, Map<string, PlanDay>>) {
  const rows: ({ employeeId: string; date: string } & PlanDay)[] = [];
  for (const [employeeId, dates] of plan) for (const [date, p] of dates) rows.push({ employeeId, date, ...p });
  return rows;
}

export interface ActualDay { status: string; checkIn?: string; checkOut?: string; approvalStatus?: string }

export async function actualDays(projectId: Types.ObjectId, from: string, to: string) {
  const rows = await Attendance.find({ projectId, date: { $gte: from, $lte: to } })
    .select("employeeId date status checkIn checkOut approvalStatus").lean();
  const out: Record<string, Record<string, ActualDay>> = {};
  for (const a of rows) {
    const k = a.employeeId.toString();
    (out[k] ??= {})[a.date] = { status: a.status, checkIn: a.checkIn, checkOut: a.checkOut, approvalStatus: a.approvalStatus };
  }
  return out;
}
