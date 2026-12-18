import { NextResponse } from "next/server";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, jsonError } from "@/lib/api-helpers";
import { diffDays, todayStr } from "@/lib/compliance";
import { loadRosterContext } from "@/lib/roster-store";
import { mondayOf } from "@/lib/roster-plan";
import { actualDays } from "@/lib/roster-attendance";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** The roster grid for one window: every active person, their days, the
 *  group's coverage and every rule break the planner can see. */
export const GET = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project, can } = await requireProjectAccess(slug, "view:roster");
    const url = new URL(req.url);
    const from = url.searchParams.get("from") || mondayOf(todayStr());
    const to = url.searchParams.get("to") || "";
    if (!DATE_RE.test(from) || (to && !DATE_RE.test(to))) return jsonError(400, "Dates must be YYYY-MM-DD");
    const end = to || from;
    if (end < from) return jsonError(400, "The window ends before it starts");
    if (diffDays(end, from) > 120) return jsonError(400, "Choose a window of 120 days or fewer");

    const data = await loadRosterContext(project, from, end);
    // What attendance actually recorded on the days already reached, so the
    // grid shows plan vs actual. Only for roles that may see attendance.
    const today = todayStr();
    const actual = can("view:attendance") && from <= today
      ? await actualDays(project._id, from, end < today ? end : today) : null;
    return NextResponse.json({ ...data, actual, canManage: can("manage:roster"), canViewAttendance: can("view:attendance"), today });
  }
);
