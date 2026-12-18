import { NextResponse } from "next/server";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, jsonError } from "@/lib/api-helpers";
import { addDays, diffDays, todayStr } from "@/lib/compliance";
import { computeAnalytics } from "@/lib/analytics";

/** Aggregated analytics for a project over a chosen date range — powers the
 *  Analytics page's charts, the emailed report and the AI analyst. Read-only;
 *  safe for Finance/MIS/Viewer as well as management roles (view:analytics).
 *  The maths itself lives in lib/analytics.ts so the scheduled-report cron can
 *  reuse it without an HTTP round trip. */
export const GET = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project } = await requireProjectAccess(slug, "view:analytics");
    const url = new URL(req.url);
    const to = url.searchParams.get("to") || todayStr();
    const from = url.searchParams.get("from") || addDays(to, -29);
    if (diffDays(to, from) > 366) return jsonError(400, "Range too large — choose 366 days or fewer");

    return NextResponse.json(await computeAnalytics(project, from, to));
  }
);
