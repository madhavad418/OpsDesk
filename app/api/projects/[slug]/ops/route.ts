import { NextResponse } from "next/server";
import { requireProjectAccess } from "@/lib/authz";
import { withApi } from "@/lib/api-helpers";
import { computeOps } from "@/lib/ops";
import { addDays, diffDays } from "@/lib/compliance";

/** The operations dashboard: today, the next shift, and the next 7/30 days.
 *  Gated like the overview it replaces. `?date=YYYY-MM-DD` reviews a past
 *  day instead — see computeOps' dateOverride. */
export const GET = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project } = await requireProjectAccess(slug, "view:dashboard");
    const q = new URL(req.url).searchParams;
    const date = q.get("date") ?? undefined;
    // Optional Leave Capacity window; anything malformed falls back to the default.
    const isDate = (s: string | null): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s));
    const lf = q.get("leaveFrom"), lt = q.get("leaveTo");
    const leaveRange = isDate(lf) && isDate(lt) && lf <= lt
      ? { from: lf, to: diffDays(lt, lf) > 30 ? addDays(lf, 30) : lt }
      : undefined;
    return NextResponse.json(await computeOps(project, date, leaveRange));
  }
);
