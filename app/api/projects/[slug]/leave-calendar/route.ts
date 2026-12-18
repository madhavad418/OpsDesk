import { NextResponse } from "next/server";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, jsonError } from "@/lib/api-helpers";
import { Employee, LeaveRequest, User } from "@/lib/models";
import { addDays, diffDays, todayStr } from "@/lib/compliance";
import { computeLeaveBalances } from "@/lib/leave-balance";

export const dynamic = "force-dynamic";

/** Who is off, when, on what, and who signed it off — the calendar behind the
 *  Overview/Daily Control strip and the Leave page's month view. Approved and
 *  pending are both returned so a manager can see what is about to land. */
export const GET = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project } = await requireProjectAccess(slug, "view:leave");
    const url = new URL(req.url);
    const today = todayStr();
    const from = url.searchParams.get("from") || addDays(today, -7);
    const to = url.searchParams.get("to") || addDays(today, 37);
    if (to < from) return jsonError(400, "End date is before start date");
    if (diffDays(to, from) > 400) return jsonError(400, "Range too large — choose 400 days or fewer");

    // Any request overlapping the window, not just those starting inside it.
    const [rows, employees, users] = await Promise.all([
      LeaveRequest.find({
        projectId: project._id,
        status: { $in: ["pending", "approved"] },
        startDate: { $lte: to },
        endDate: { $gte: from },
      }).sort({ startDate: 1 }).lean(),
      Employee.find({ projectId: project._id }).lean(),
      User.find().select("name").lean(),
    ]);

    const empById = new Map(employees.map((e) => [e._id.toString(), e]));
    const userName = new Map(users.map((u) => [u._id.toString(), u.name]));
    const balanceByEmp = await computeLeaveBalances(employees);

    const entries = rows.map((l) => {
      const emp = empById.get(l.employeeId.toString());
      const bal = balanceByEmp.get(l.employeeId.toString());
      return {
        id: l._id.toString(),
        employeeId: l.employeeId.toString(),
        employeeName: emp?.name ?? "Unknown",
        jobRole: emp?.jobRole ?? "",
        ldap: emp?.ldap ?? "",
        shiftTiming: emp?.shiftTiming ?? "",
        category: l.categoryName ?? l.type ?? "Leave",
        plannedType: l.plannedType ?? null,
        startDate: l.startDate,
        endDate: l.endDate,
        days: l.days,
        status: l.status,
        reason: l.reason,
        requestedByName: l.requestedBy ? userName.get(l.requestedBy.toString()) : undefined,
        decidedByName: l.decidedBy ? userName.get(l.decidedBy.toString()) : undefined,
        decidedAt: l.decidedAt,
        decisionNote: l.decisionNote,
        umbrella: bal?.umbrella ?? null,
        remaining: bal?.remaining ?? null,
        used: bal?.used ?? null,
      };
    });

    // One bucket per calendar day in the window, so the UI never has to expand ranges.
    const days: { date: string; approved: string[]; pending: string[] }[] = [];
    for (let d = from; d <= to; d = addDays(d, 1)) {
      const onDay = entries.filter((e) => e.startDate <= d && e.endDate >= d);
      days.push({
        date: d,
        approved: onDay.filter((e) => e.status === "approved").map((e) => e.id),
        pending: onDay.filter((e) => e.status === "pending").map((e) => e.id),
      });
    }

    const onToday = entries.filter((e) => e.startDate <= today && e.endDate >= today);
    const weekEnd = addDays(today, 7);
    return NextResponse.json({
      today, from, to,
      entries,
      days,
      summary: {
        onLeaveToday: onToday.filter((e) => e.status === "approved").length,
        pendingToday: onToday.filter((e) => e.status === "pending").length,
        upcomingWeek: entries.filter((e) => e.startDate > today && e.startDate <= weekEnd).length,
        pendingTotal: entries.filter((e) => e.status === "pending").length,
        headcount: employees.filter((e) => e.status === "active").length,
      },
    });
  }
);
