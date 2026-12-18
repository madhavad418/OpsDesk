import {
  Employee, Attendance, LeaveRequest, ComplianceControl, ComplianceRecord,
  DocumentModel, Ticket, ComplianceAuditBatch, Vehicle,
  type IProject,
} from "./models";
import { buildMatrix, addDays } from "./compliance";
import { LEAVE_TYPE_LABELS, type LeaveType } from "./constants";
import { latestDraws } from "./surprise";
import { productiveOf, parseHHMM } from "./shift";

/** Every number the Analytics page, the emailed report and the AI analyst
 *  work from — computed once, in one place, so the three can never disagree.
 *
 *  Pulled out of the route so a cron job can build a report without going
 *  through HTTP and re-authenticating as somebody. */
export async function computeAnalytics(project: IProject, from: string, to: string) {
    const [employees, allEmployees, attendance, leaves, controls, records, draws] = await Promise.all([
      Employee.find({ projectId: project._id, status: "active" }),
      Employee.find({ projectId: project._id }),
      Attendance.find({ projectId: project._id, date: { $gte: from, $lte: to } }).lean(),
      LeaveRequest.find({ projectId: project._id, createdAt: { $gte: new Date(from), $lte: new Date(to + "T23:59:59.999Z") } }).lean(),
      ComplianceControl.find({ projectId: project._id, active: true }),
      ComplianceRecord.find({ projectId: project._id }),
      latestDraws(project._id),
    ]);

    // ---- attendance trend (daily present rate %) --------------------------
    const byDate = new Map<string, { present: number; total: number }>();
    for (const a of attendance) {
      if (a.status === "week_off") continue;
      const bucket = byDate.get(a.date) ?? { present: 0, total: 0 };
      bucket.total++;
      if (["present", "late", "half_day"].includes(a.status)) bucket.present++;
      byDate.set(a.date, bucket);
    }
    const attendanceTrend: { date: string; rate: number; present: number; total: number }[] = [];
    let d = from;
    while (d <= to) {
      const bucket = byDate.get(d);
      attendanceTrend.push({
        date: d,
        rate: bucket && bucket.total > 0 ? Math.round((bucket.present / bucket.total) * 100) : 0,
        present: bucket?.present ?? 0,
        total: bucket?.total ?? 0,
      });
      d = addDays(d, 1);
    }

    // ---- compliance status breakdown (current, official matrix) ----------
    const matrix = buildMatrix(employees, controls, records, draws);

    // ---- per-control compliance split (which check is actually short) -----
    const complianceByControl = matrix.controls
      .map((c) => {
        const counts = { valid: 0, due_soon: 0, overdue: 0, missing: 0, not_applicable: 0 };
        for (const e of employees) {
          const cell = matrix.cells[`${c.id}_${e._id.toString()}`];
          if (cell) counts[cell.status] = (counts[cell.status] ?? 0) + 1;
        }
        const applicable = counts.valid + counts.due_soon + counts.overdue + counts.missing;
        return {
          id: c.id, name: c.name, ...counts, applicable,
          needsAction: counts.overdue + counts.missing,
          pct: applicable ? Math.round((counts.valid / applicable) * 100) : 0,
        };
      })
      .sort((a, b) => b.needsAction - a.needsAction || a.name.localeCompare(b.name));

    // ---- hours, punctuality and per-person / per-role productivity --------
    const empById = new Map(employees.map((e) => [e._id.toString(), e]));
    interface Agg {
      name: string; jobRole: string; cohort: string;
      onShift: number; late: number; absent: number; leaveDays: number;
      productive: number; checkIns: number[];
    }
    const perPerson = new Map<string, Agg>();
    const agg = (id: string): Agg | null => {
      const e = empById.get(id);
      if (!e) return null;
      let a = perPerson.get(id);
      if (!a) {
        a = { name: e.name, jobRole: e.jobRole, cohort: e.cohort ?? "—",
              onShift: 0, late: 0, absent: 0, leaveDays: 0, productive: 0, checkIns: [] };
        perPerson.set(id, a);
      }
      return a;
    };
    const byWeekday = Array.from({ length: 7 }, () => ({ onShift: 0, total: 0 }));
    let lateCount = 0, onShiftCount = 0, productiveTotal = 0, recordedShifts = 0, timedShifts = 0;
    for (const a of attendance) {
      const p = agg(a.employeeId.toString());
      if (!p) continue;
      const wd = (new Date(a.date + "T00:00:00Z").getUTCDay() + 6) % 7; // Mon=0
      if (a.status !== "week_off") {
        byWeekday[wd]!.total++;
        if (["present", "late", "half_day"].includes(a.status)) byWeekday[wd]!.onShift++;
      }
      if (["present", "late", "half_day"].includes(a.status)) {
        p.onShift++; onShiftCount++;
        if (a.status === "late") { p.late++; lateCount++; }
        const inH = parseHHMM(a.checkIn);
        if (inH !== null) p.checkIns.push(inH);
      } else if (a.status === "absent") p.absent++;
      else if (a.status === "leave") p.leaveDays++;
      if (["present", "late", "half_day"].includes(a.status) && a.checkIn && a.checkOut) timedShifts++;
      const hrs = productiveOf(a);
      if (hrs !== null && hrs !== undefined) { p.productive += hrs; productiveTotal += hrs; recordedShifts++; }
    }

    const roleAgg = new Map<string, { role: string; people: number; onShift: number; late: number; absent: number; productive: number }>();
    for (const e of employees) {
      const r = roleAgg.get(e.jobRole) ?? { role: e.jobRole, people: 0, onShift: 0, late: 0, absent: 0, productive: 0 };
      r.people++;
      roleAgg.set(e.jobRole, r);
    }
    for (const p of perPerson.values()) {
      const r = roleAgg.get(p.jobRole);
      if (!r) continue;
      r.onShift += p.onShift; r.late += p.late; r.absent += p.absent; r.productive += p.productive;
    }
    const attendanceByRole = [...roleAgg.values()]
      .map((r) => ({ ...r, productive: Math.round(r.productive * 10) / 10,
        punctuality: r.onShift ? Math.round(((r.onShift - r.late) / r.onShift) * 100) : null }))
      .sort((a, b) => b.people - a.people);

    const people = [...perPerson.values()];
    const topAbsence = people
      .filter((p) => p.absent + p.late > 0)
      .map((p) => ({ name: p.name, jobRole: p.jobRole, absent: p.absent, late: p.late,
        onShift: p.onShift, score: p.absent * 2 + p.late }))
      .sort((a, b) => b.score - a.score).slice(0, 10);
    const topProductive = people
      .filter((p) => p.productive > 0)
      .map((p) => ({ name: p.name, jobRole: p.jobRole,
        productive: Math.round(p.productive * 10) / 10, onShift: p.onShift }))
      .sort((a, b) => b.productive - a.productive).slice(0, 10);

    // ---- leave: planned vs unplanned, and days by month -------------------
    const plannedSplit = { planned: 0, unplanned: 0, unclassified: 0 };
    const leaveByMonth = new Map<string, number>();
    for (const l of leaves) {
      if (l.status !== "approved") continue;
      if (l.plannedType === "planned") plannedSplit.planned += l.days;
      else if (l.plannedType === "unplanned") plannedSplit.unplanned += l.days;
      else plannedSplit.unclassified += l.days;
      const key = l.startDate.slice(0, 7);
      leaveByMonth.set(key, (leaveByMonth.get(key) ?? 0) + l.days);
    }
    const leaveTrend = [...leaveByMonth.entries()].sort().map(([month, days]) => ({ month, days }));

    // ---- cohort spread ----------------------------------------------------
    const cohortCounts = new Map<string, number>();
    for (const e of employees) cohortCounts.set(e.cohort ?? "Unassigned", (cohortCounts.get(e.cohort ?? "Unassigned") ?? 0) + 1);
    const cohortBreakdown = [...cohortCounts.entries()].sort().map(([cohort, count]) => ({ cohort, count }));

    // ---- domains the dashboard used to ignore entirely --------------------
    // Documents, the approval backlog, internal control and the helpdesk all
    // carry real operational load; leaving them out meant a "complete" report
    // could look healthy while work piled up behind it.
    const [docAgg, ticketAgg, auditBatch, pendingAttendance, pendingRecords, pendingLeaveCount] =
      await Promise.all([
        DocumentModel.aggregate<{ _id: string; n: number }>([
          { $match: { projectId: project._id, attachedTo: { $ne: "saved" }, deletedAt: { $exists: false } } },
          { $group: { _id: "$status", n: { $sum: 1 } } },
        ]),
        Ticket.aggregate<{ _id: string; n: number }>([
          { $match: { projectId: project._id } },
          { $group: { _id: "$status", n: { $sum: 1 } } },
        ]),
        ComplianceAuditBatch.findOne({ projectId: project._id }).sort({ drawnAt: -1 }).lean(),
        Attendance.countDocuments({ projectId: project._id, approvalStatus: "pending" }),
        ComplianceRecord.countDocuments({ projectId: project._id, approvalStatus: "pending" }),
        LeaveRequest.countDocuments({ projectId: project._id, status: "pending" }),
      ]);

    const docCounts = Object.fromEntries(docAgg.map((d) => [d._id ?? "unknown", d.n]));
    const documents = {
      total: docAgg.reduce((n, d) => n + d.n, 0),
      pending: docCounts.pending ?? 0,
      verified: docCounts.verified ?? 0,
      rejected: docCounts.rejected ?? 0,
    };

    const ticketCounts = Object.fromEntries(ticketAgg.map((t) => [t._id ?? "unknown", t.n]));
    const helpdesk = {
      total: ticketAgg.reduce((n, t) => n + t.n, 0),
      open: (ticketCounts.open ?? 0) + (ticketCounts.in_progress ?? 0),
      resolved: (ticketCounts.resolved ?? 0) + (ticketCounts.closed ?? 0),
    };

    const auditItems = auditBatch?.items ?? [];
    const internalControl = auditBatch
      ? {
          drawnOn: auditBatch.drawnOn,
          dueBy: auditBatch.dueBy,
          sampled: auditItems.length,
          poolSize: auditBatch.poolSize,
          validated: auditItems.filter((i) => i.status === "validated").length,
          flagged: auditItems.filter((i) => i.status === "flagged").length,
          pending: auditItems.filter((i) => i.status === "pending").length,
        }
      : null;

    const approvals = {
      attendance: pendingAttendance,
      compliance: pendingRecords,
      leave: pendingLeaveCount,
      documents: documents.pending,
      total: pendingAttendance + pendingRecords + pendingLeaveCount + documents.pending,
    };

    // ---- data quality: what is missing, not what is wrong -----------------
    // A zero in this report usually means nothing was recorded rather than
    // nothing happened. Counting the holes makes that difference visible.
    const expectedDays = employees.length * attendanceTrend.length;
    const dataQuality = {
      expectedRecords: expectedDays,
      recordedDays: attendance.length,
      unrecordedDays: Math.max(0, expectedDays - attendance.length),
      coveragePct: expectedDays ? Math.round((attendance.length / expectedDays) * 100) : 0,
      shiftsWithoutTimes: onShiftCount - timedShifts,
      peopleWithoutShift: employees.filter((e) => !e.shiftTiming).length,
      peopleWithoutCohort: employees.filter((e) => !e.cohort).length,
      peopleWithoutEmail: employees.filter((e) => !e.email).length,
    };

    // ---- fleet: what can actually go out today ----------------------------
    const vehicles = await Vehicle.find({ projectId: project._id }).lean();
    const live = vehicles.filter((v) => v.status !== "retired");
    const vTargets = project.vehicleTargets ?? {};
    const byShift = new Map<string, { shift: string; total: number; operational: number; down: number; required: number }>();
    for (const shift of new Set([...live.map((v) => v.shift || "Unassigned"), ...Object.keys(vTargets)])) {
      byShift.set(shift, { shift, total: 0, operational: 0, down: 0, required: vTargets[shift] ?? 0 });
    }
    for (const v of live) {
      const row = byShift.get(v.shift || "Unassigned");
      if (!row) continue;
      row.total++;
      if (v.status === "operational") row.operational++;
      else row.down++;
    }
    const operational = live.filter((v) => v.status === "operational").length;
    const requiredTotal = Object.values(vTargets).reduce((a, b) => a + b, 0);
    const fleet = {
      total: vehicles.length,
      live: live.length,
      operational,
      maintenance: live.filter((v) => v.status === "maintenance").length,
      brokenDown: live.filter((v) => v.status === "broken_down").length,
      retired: vehicles.filter((v) => v.status === "retired").length,
      assigned: live.filter((v) => v.assignedTo).length,
      unassigned: live.filter((v) => v.status === "operational" && !v.assignedTo).length,
      required: requiredTotal,
      // Ready-to-deploy against what the day actually needs. Negative = short.
      deficit: requiredTotal ? operational - requiredTotal : null,
      readyPct: live.length ? Math.round((operational / live.length) * 100) : 0,
      byShift: [...byShift.values()]
        .map((r) => ({ ...r, deficit: r.required ? r.operational - r.required : null }))
        .sort((a, b) => a.shift.localeCompare(b.shift)),
      downVehicles: live
        .filter((v) => v.status !== "operational")
        .map((v) => ({
          code: v.code, status: v.status, shift: v.shift ?? "", issue: v.issue ?? "",
          daysDown: v.issueSince
            ? Math.max(0, Math.round((Date.now() - new Date(v.issueSince).getTime()) / 86400000))
            : null,
        }))
        .sort((a, b) => (b.daysDown ?? 0) - (a.daysDown ?? 0)),
    };

    const weekdayPattern = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((label, i) => ({
      label, onShift: byWeekday[i]!.onShift, total: byWeekday[i]!.total,
      rate: byWeekday[i]!.total ? Math.round((byWeekday[i]!.onShift / byWeekday[i]!.total) * 100) : 0,
    }));

    // ---- leave by category (or legacy type) in range -----------------------
    const leaveByType = new Map<string, number>();
    for (const l of leaves) {
      const label = l.categoryName ?? (l.type ? LEAVE_TYPE_LABELS[l.type as LeaveType] ?? l.type : "Unknown");
      leaveByType.set(label, (leaveByType.get(label) ?? 0) + 1);
    }
    const leaveBreakdown = [...leaveByType.entries()].map(([label, count]) => ({ type: label, label, count }));

    // ---- headcount by job role ---------------------------------------------
    const roleCounts = new Map<string, number>();
    for (const e of employees) roleCounts.set(e.jobRole, (roleCounts.get(e.jobRole) ?? 0) + 1);
    const headcountByRole = [...roleCounts.entries()].map(([role, count]) => ({ role, count }));

    // ---- pipeline / inactive summary ---------------------------------------
    const statusCounts = {
      active: allEmployees.filter((e) => e.status === "active").length,
      pipeline: allEmployees.filter((e) => e.status === "pipeline").length,
      inactive: allEmployees.filter((e) => e.status === "inactive").length,
    };

    // ---- leave status funnel in range --------------------------------------
    const leaveStatusCounts = {
      pending: leaves.filter((l) => l.status === "pending").length,
      approved: leaves.filter((l) => l.status === "approved").length,
      rejected: leaves.filter((l) => l.status === "rejected").length,
      cancelled: leaves.filter((l) => l.status === "cancelled").length,
    };

    const avgAttendanceRate = attendanceTrend.length
      ? Math.round(attendanceTrend.reduce((sum, t) => sum + t.rate, 0) / attendanceTrend.length)
      : 0;


    return {
      range: { from, to },
      summary: {
        activeHeadcount: statusCounts.active,
        avgAttendanceRate,
        complianceValid: matrix.totals.valid,
        complianceIssues: matrix.totals.overdue + matrix.totals.missing,
        leaveRequests: leaves.length,
        totalLeaveDays: leaves.filter((l) => l.status === "approved").reduce((s, l) => s + l.days, 0),
      },
      attendanceTrend,
      complianceBreakdown: matrix.totals,
      complianceByControl,
      attendanceByRole,
      weekdayPattern,
      topAbsence,
      topProductive,
      plannedSplit,
      leaveTrend,
      cohortBreakdown,
      productivity: {
        totalHours: Math.round(productiveTotal * 10) / 10,
        recordedShifts,
        avgPerShift: recordedShifts ? Math.round((productiveTotal / recordedShifts) * 10) / 10 : 0,
        shiftsWithoutTimes: onShiftCount - timedShifts,
      },
      punctuality: {
        onShift: onShiftCount, late: lateCount,
        onTimePct: onShiftCount ? Math.round(((onShiftCount - lateCount) / onShiftCount) * 100) : 0,
      },
      fleet,
      documents,
      helpdesk,
      internalControl,
      approvals,
      dataQuality,
      leaveBreakdown,
      leaveStatusCounts,
      headcountByRole,
      employeeStatusCounts: statusCounts,
    };
}

export type Analytics = Awaited<ReturnType<typeof computeAnalytics>>;
