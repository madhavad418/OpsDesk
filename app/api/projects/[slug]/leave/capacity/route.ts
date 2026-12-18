import { NextResponse } from "next/server";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, jsonError } from "@/lib/api-helpers";
import { Employee, LeaveRequest } from "@/lib/models";
import { addDays, diffDays } from "@/lib/compliance";
import { LEAVE_CAP_PERCENT } from "@/lib/constants";

/** Day-by-day leave load across a date range: how many active team members
 *  are already on approved leave, against the cap (a share of the active
 *  roster). Used to warn an approver BEFORE they sign off leave that would
 *  leave the project short-handed. `?exclude=` drops one request from the
 *  count so a request can be measured without counting itself twice. */
export const GET = withApi(async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
  const { slug } = await ctx.params;
  const { project } = await requireProjectAccess(slug, "view:leave");
  const url = new URL(req.url);
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  const exclude = url.searchParams.get("exclude");
  if (!from || !to || to < from) return jsonError(400, "Provide ?from= and ?to=");
  if (diffDays(to, from) > 366) return jsonError(400, "Range too large");

  const [activeHeadcount, overlapping] = await Promise.all([
    Employee.countDocuments({ projectId: project._id, status: "active" }),
    // Any approved leave that overlaps the window at all.
    LeaveRequest.find({
      projectId: project._id,
      status: "approved",
      startDate: { $lte: to },
      endDate: { $gte: from },
      ...(exclude ? { _id: { $ne: exclude } } : {}),
    })
      .select("employeeId startDate endDate")
      .lean(),
  ]);

  const cap = Math.floor((activeHeadcount * LEAVE_CAP_PERCENT) / 100);
  const days: { date: string; onLeave: number }[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    // Distinct people — two overlapping requests for the same person
    // shouldn't count twice.
    const people = new Set(
      overlapping.filter((l) => l.startDate <= d && l.endDate >= d).map((l) => l.employeeId.toString()),
    );
    days.push({ date: d, onLeave: people.size });
  }

  return NextResponse.json({ activeHeadcount, capPercent: LEAVE_CAP_PERCENT, cap, days });
});
