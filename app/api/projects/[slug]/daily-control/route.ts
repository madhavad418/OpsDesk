import { NextResponse } from "next/server";
import { requireProjectAccess } from "@/lib/authz";
import { withApi } from "@/lib/api-helpers";
import {
  Employee, Attendance, LeaveRequest, ComplianceControl, ComplianceRecord,
} from "@/lib/models";
import { parseShiftRange } from "@/lib/shift";
import { addDays, todayStr } from "@/lib/compliance";

// EU Working Time Directive (2003/88/EC): 48h/week average maximum. Flagged
// here as a fixed default per the client's EU labor-law compliance
// requirement — expose as a per-project setting if a different limit is
// ever needed.
const WEEKLY_HOURS_WARN = 40;
const WEEKLY_HOURS_ALERT = 48;

/** Powers both the Overview homepage and the Daily Control page — the same
 *  live operations board, per the client-provided reference design. */
export const GET = withApi(
  async (_req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project } = await requireProjectAccess(slug, "view:roster");
    const today = todayStr();
    const weekStart = addDays(today, -6);

    const [employees, todayAttendance, weekAttendance, pendingLeave, complianceControls, pendingComplianceRecords] =
      await Promise.all([
        Employee.find({ projectId: project._id, status: "active" }).sort({ name: 1 }),
        Attendance.find({ projectId: project._id, date: today }).lean(),
        Attendance.find({ projectId: project._id, date: { $gte: weekStart, $lte: today } }).lean(),
        LeaveRequest.countDocuments({ projectId: project._id, status: "pending" }),
        ComplianceControl.countDocuments({ projectId: project._id, active: true }),
        ComplianceRecord.countDocuments({ projectId: project._id, approvalStatus: "pending" }),
      ]);

    const attByEmp = new Map(todayAttendance.map((a) => [a.employeeId.toString(), a]));
    // Weekly hours feed the labor-law compliance number, so only count
    // senior-APPROVED attendance — a pending mark shouldn't silently count
    // toward (or clear) someone's weekly-hours status before review.
    const weekHoursByEmp = new Map<string, number>();
    for (const a of weekAttendance) {
      if (a.approvalStatus !== "approved") continue;
      if (!["present", "late", "half_day"].includes(a.status)) continue;
      const emp = employees.find((e) => e._id.toString() === a.employeeId.toString());
      const range = parseShiftRange(a.shift ?? emp?.shiftTiming);
      let hours = range?.durationHours ?? 8; // fallback for shifts we can't parse
      if (a.status === "half_day") hours /= 2;
      weekHoursByEmp.set(a.employeeId.toString(), (weekHoursByEmp.get(a.employeeId.toString()) ?? 0) + hours);
    }

    const rows = employees
      .filter((e) => e.car && e.shiftTiming)
      .map((e) => {
        const att = attByEmp.get(e._id.toString());
        const range = parseShiftRange(e.shiftTiming);
        const weeklyHours = Math.round((weekHoursByEmp.get(e._id.toString()) ?? 0) * 10) / 10;
        const weeklyStatus =
          weeklyHours > WEEKLY_HOURS_ALERT ? "alert" : weeklyHours > WEEKLY_HOURS_WARN ? "warn" : "ok";
        return {
          employeeId: e._id.toString(),
          name: e.name,
          jobRole: e.jobRole,
          car: e.car as string, // guaranteed by the filter above
          shiftTiming: e.shiftTiming as string, // guaranteed by the filter above
          startHour: range?.startHour ?? null,
          endHour: range?.endHour ?? null,
          attendance: att?.status ?? "unmarked",
          attendanceApproval: att?.approvalStatus,
          checkIn: att?.checkIn as string | undefined,
          weeklyHours,
          weeklyStatus,
        };
      });

    // Open seats: expected (car x shift-template) slots with nobody assigned.
    const shiftTemplates = project.shiftTemplates.length
      ? project.shiftTemplates
      : [...new Set(rows.map((r) => r.shiftTiming))];
    const carCount = project.carCount ?? new Set(rows.map((r) => r.car)).size;
    const filled = new Set(rows.map((r) => `${r.car}_${r.shiftTiming}`));
    const openSeats: { car: string; shiftTiming: string }[] = [];
    for (const shift of shiftTemplates) {
      for (let i = 1; i <= carCount; i++) {
        const car = `Car-${i}`;
        if (!filled.has(`${car}_${shift}`)) openSeats.push({ car, shiftTiming: shift });
      }
    }

    const checkedIn = rows.filter((r) => ["present", "late", "half_day"].includes(r.attendance)).length;
    const pendingAttendanceReview = rows.filter((r) => r.attendanceApproval === "pending").length;
    const overWeeklyLimit = rows.filter((r) => r.weeklyStatus === "alert");

    return NextResponse.json({
      project: { name: project.name, city: project.city, client: project.client },
      today,
      kpis: {
        scheduled: rows.length,
        checkedIn,
        openSeats: openSeats.length,
        pendingLeave,
        pendingReview: pendingAttendanceReview + pendingComplianceRecords,
      },
      rows,
      openSeats,
      coverageByShift: shiftTemplates.map((shift) => {
        const total = rows.filter((r) => r.shiftTiming === shift).length + openSeats.filter((s) => s.shiftTiming === shift).length;
        const filledCount = rows.filter((r) => r.shiftTiming === shift).length;
        return { shift, filled: filledCount, total };
      }),
      alerts: {
        overWeeklyLimit: overWeeklyLimit.map((r) => ({ name: r.name, hours: r.weeklyHours })),
        openSeatsToday: openSeats.length,
        pendingAttendanceReview,
        pendingComplianceRecords,
      },
      complianceControlCount: complianceControls,
    });
  }
);
