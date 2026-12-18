import { NextResponse } from "next/server";
import { requireProjectAccess } from "@/lib/authz";
import { withApi } from "@/lib/api-helpers";
import {
  Employee, Attendance, LeaveRequest, ComplianceControl, ComplianceRecord,
  DocumentModel, AuditLog, PENDING_DOC_QUERY } from "@/lib/models";
import { buildMatrix, computeCellStatus, latestByControlEmployee, controlApplies, todayStr, addDays } from "@/lib/compliance";
import { latestDraws } from "@/lib/surprise";

export const GET = withApi(
  async (_req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project, can, role, permissions } = await requireProjectAccess(slug, "view:dashboard");
    const today = todayStr();
    const from14 = addDays(today, -13);

    const [employees, controls, records, draws, todayAttendance, trendRows, pendingLeave, pendingDocs, recentAudit] =
      await Promise.all([
        Employee.find({ projectId: project._id }).sort({ name: 1 }),
        ComplianceControl.find({ projectId: project._id, active: true }),
        ComplianceRecord.find({ projectId: project._id }),
        latestDraws(project._id),
        Attendance.find({ projectId: project._id, date: today }).lean(),
        Attendance.find({ projectId: project._id, date: { $gte: from14, $lte: today } }).lean(),
        LeaveRequest.find({ projectId: project._id, status: "pending" }).sort({ createdAt: -1 }).lean(),
        DocumentModel.countDocuments({ projectId: project._id, ...PENDING_DOC_QUERY }),
        can("view:audit")
          ? AuditLog.find({ projectId: project._id }).sort({ createdAt: -1 }).limit(8).lean()
          : Promise.resolve([]),
      ]);

    const active = employees.filter((e) => e.status === "active");
    const matrix = buildMatrix(active, controls, records, draws);

    // ---- attendance today ----
    const attByEmployee = new Map(todayAttendance.map((a) => [a.employeeId.toString(), a]));
    const attCounts = { present: 0, absent: 0, late: 0, half_day: 0, leave: 0, week_off: 0, unmarked: 0 };
    for (const e of active) {
      const a = attByEmployee.get(e._id.toString());
      if (!a) attCounts.unmarked++;
      else attCounts[a.status as keyof typeof attCounts]++;
    }

    // ---- 14-day trend (percentage of active headcount present-ish) ----
    const trend: { date: string; present: number; total: number }[] = [];
    for (let i = 0; i < 14; i++) {
      const d = addDays(from14, i);
      const dayRows = trendRows.filter((r) => r.date === d);
      const present = dayRows.filter((r) => ["present", "late", "half_day"].includes(r.status)).length;
      trend.push({ date: d, present, total: active.length });
    }

    // ---- due / overdue reminder list ----
    const latest = latestByControlEmployee(records, { approvedOnly: true });
    const reminders: {
      employeeId: string; employeeName: string; controlName: string;
      status: string; nextDueAt?: string; daysLeft?: number;
    }[] = [];
    for (const c of controls) {
      for (const e of active) {
        if (!controlApplies(c, e)) continue;
        const cell = computeCellStatus(c, latest.get(`${c._id}_${e._id}`), today, {
          draw: draws.get(c._id.toString()), employeeId: e._id.toString(),
        });
        if (cell.status === "overdue" || cell.status === "due_soon" || cell.status === "missing") {
          reminders.push({
            employeeId: e._id.toString(), employeeName: e.name, controlName: c.name,
            status: cell.status, nextDueAt: cell.nextDueAt, daysLeft: cell.daysLeft,
          });
        }
      }
    }
    reminders.sort((a, b) => (a.daysLeft ?? -9999) - (b.daysLeft ?? -9999));

    // ---- coverage board: today's scheduled staffing by car & shift ----
    const coverage: Record<string, { car: string; shift: string; name: string; jobRole: string; attendance: string }[]> = {};
    for (const e of active) {
      if (!e.car || !e.shiftTiming) continue;
      const key = `${e.shiftTiming}`;
      const a = attByEmployee.get(e._id.toString());
      (coverage[key] ??= []).push({
        car: e.car, shift: e.shiftTiming, name: e.name, jobRole: e.jobRole,
        attendance: a?.status ?? "unmarked",
      });
    }

    return NextResponse.json({
      project: {
        id: project._id.toString(), name: project.name, slug: project.slug,
        client: project.client, country: project.country, city: project.city,
        carCount: project.carCount, shiftTemplates: project.shiftTemplates,
        roleTargets: project.roleTargets ?? {},
        cohortTargets: project.cohortTargets ?? {},
        rolePipeline: project.rolePipeline ?? {},
        cohortPipeline: project.cohortPipeline ?? {},
        teamRoles: project.teamRoles ?? [],
      },
      role,
      // The caller's EFFECTIVE permissions (RBAC overrides included) so pages
      // gate on capability rather than hardcoding role names — otherwise
      // edits made in /admin/rbac never change what the UI shows.
      permissions,
      headcount: {
        total: employees.length,
        active: active.length,
        pipeline: employees.filter((e) => e.status === "pipeline").length,
        inactive: employees.filter((e) => e.status === "inactive").length,
        drivers: active.filter((e) => e.jobRole === "Driver").length,
        mappers: active.filter((e) => e.jobRole === "Mapper").length,
      },
      attendanceToday: attCounts,
      complianceTotals: matrix.totals,
      // Per-control split, so the dashboard can say WHICH check is short
      // rather than just "91 missing". Ordered worst-first: the control with
      // the most outstanding work leads.
      complianceByControl: matrix.controls
        .map((c) => {
          const counts = { valid: 0, due_soon: 0, overdue: 0, missing: 0, not_applicable: 0 };
          for (const e of active) {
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
        .sort((a, b) => b.needsAction - a.needsAction || a.name.localeCompare(b.name)),
      pendingLeave: pendingLeave.slice(0, 10).map((l) => ({
        id: l._id.toString(),
        employeeId: l.employeeId.toString(),
        type: l.type, startDate: l.startDate, endDate: l.endDate, days: l.days,
      })),
      pendingLeaveCount: pendingLeave.length,
      pendingDocs,
      reminders: reminders.slice(0, 30),
      remindersTotal: reminders.length,
      trend,
      coverage,
      recentAudit: recentAudit.map((r) => ({
        id: r._id.toString(), actorName: r.actorName, action: r.action,
        summary: r.summary, createdAt: r.createdAt,
      })),
      today,
    });
  }
);
