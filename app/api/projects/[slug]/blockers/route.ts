import { NextResponse } from "next/server";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, jsonError } from "@/lib/api-helpers";
import { addDays, todayStr } from "@/lib/compliance";
import { loadReadiness } from "@/lib/readiness-load";
import { parseShiftRange } from "@/lib/shift";

/** Open blockers and risks for a window — the drill-down behind every red
 *  or amber number. window = today | next | 7d. */
export const GET = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project } = await requireProjectAccess(slug, "view:dashboard");
    const window = new URL(req.url).searchParams.get("window") ?? "today";
    if (!["today", "next", "7d"].includes(window)) return jsonError(400, "window must be today, next or 7d");

    const today = todayStr();
    const to = window === "today" ? today : addDays(today, window === "next" ? 1 : 6);
    const bundle = await loadReadiness(project, today, to);

    let results = bundle.results;
    if (window === "next") {
      // The next shift: the earliest planned shift that has not started yet
      // today, else tomorrow's earliest.
      const now = bundle.ctx.nowHour;
      const todays = results.filter((r) => r.date === today && (parseShiftRange(r.shift)?.startHour ?? 0) > now);
      const pool = todays.length ? todays : results.filter((r) => r.date === addDays(today, 1));
      const first = pool.map((r) => r.shift).sort((a, b) => (parseShiftRange(a)?.startHour ?? 0) - (parseShiftRange(b)?.startHour ?? 0))[0];
      results = pool.filter((r) => r.shift === first);
    }

    const blockers = results.flatMap((r) => r.blockers);
    const risks = results.flatMap((r) => r.risks);
    return NextResponse.json({
      window, from: today, to,
      planned: results.length,
      ready: results.filter((r) => r.overall_ready).length,
      blockers, risks,
      // Grouped for the drawer: worst owner first.
      byOwner: Object.entries(
        blockers.reduce<Record<string, number>>((acc, b) => ({ ...acc, [b.owner]: (acc[b.owner] ?? 0) + 1 }), {})
      ).sort((a, b) => b[1] - a[1]).map(([owner, count]) => ({ owner, count })),
    });
  }
);
