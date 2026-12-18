import { NextResponse } from "next/server";
import { requireProjectAccess } from "@/lib/authz";
import { withApi } from "@/lib/api-helpers";
import { runDueSchedules } from "@/lib/report-runner";

/** Last tick per project on this server instance — a cheap guard so a busy
 *  page doesn't query schedules on every navigation. The send itself is
 *  protected by the runner's atomic claim, not by this. */
const lastTick = new Map<string, number>();
const GAP_MS = 5 * 60_000;

/** In-app trigger for scheduled reports. The project layout calls it when
 *  someone opens the project, so a report goes out at its hour while the app
 *  is in use instead of waiting for the once-a-day cron. Any member who sees
 *  the dashboard may trigger it: it only sends what the schedules say is due. */
export const POST = withApi(async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
  const { slug } = await ctx.params;
  const { project } = await requireProjectAccess(slug, "view:dashboard");
  const key = project._id.toString();
  const now = Date.now();
  if (now - (lastTick.get(key) ?? 0) < GAP_MS) return NextResponse.json({ skipped: true });
  lastTick.set(key, now);
  const results = await runDueSchedules(new URL(req.url).origin, project._id);
  return NextResponse.json({ ran: results.length, sent: results.filter((r) => r.sent).length });
});
