import { Types } from "mongoose";
import { TeamShift } from "./models";

/** Attendance drives the plan, so nobody has to click Start/Complete per car:
 *  a crew member checking in starts their planned team-shift; checking out
 *  completes it with the hours actually worked (never more than planned).
 *  Absence is NOT auto-cancelled — that needs a reason code from a person. */
export async function syncTeamShiftsFromAttendance(
  projectId: Types.ObjectId,
  date: string,
  entries: { employeeId: string; status: string; checkIn?: string; checkOut?: string; productiveHours?: number }[]
) {
  const onShift = entries.filter((e) => ["present", "late", "half_day"].includes(e.status) && e.checkIn);
  if (!onShift.length) return { started: 0, completed: 0 };
  const ids = onShift.map((e) => new Types.ObjectId(e.employeeId));
  const teams = await TeamShift.find({
    projectId, date, planned: true, completionStatus: { $in: ["planned", "started"] }, "crew.employeeId": { $in: ids },
  });
  let started = 0, completed = 0;
  for (const t of teams) {
    const crew = onShift.filter((e) => t.crew.some((c) => c.employeeId.toString() === e.employeeId));
    if (!crew.length) continue;
    const allOut = crew.length === t.crew.length && crew.every((e) => e.checkOut);
    if (allOut) {
      const hours = crew.reduce((m, e) => Math.min(m, e.productiveHours ?? t.plannedHours), Infinity);
      t.completionStatus = "completed";
      t.deliveredHours = Math.max(0, Math.min(t.plannedHours, Number.isFinite(hours) ? Math.round(hours * 10) / 10 : t.plannedHours));
      // Short delivery without a reason stays visible as "not closed" on the
      // dashboard until someone codes it — never silently absorbed.
      completed++;
    } else if (t.completionStatus === "planned") {
      t.completionStatus = "started";
      started++;
    } else continue;
    await t.save();
  }
  return { started, completed };
}
