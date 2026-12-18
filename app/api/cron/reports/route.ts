import { NextResponse } from "next/server";
import { withApi, jsonError } from "@/lib/api-helpers";
import { runDueSchedules } from "@/lib/report-runner";

/** Daily safety-net sweep (vercel.json, 05:00 UTC — the Hobby plan allows one
 *  run a day) that sends any analytics report whose moment has passed. During
 *  the day the in-app tick (POST /api/projects/[slug]/report-schedules/tick)
 *  sends reports on time; the runner's lastRunOn stamp and send claim make
 *  repeat sweeps harmless. */
export const maxDuration = 300;

export const GET = withApi(async (req: Request) => {
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.get("authorization");
  // No secret configured = refuse, like the other cron routes; never open.
  if (!secret || auth !== `Bearer ${secret}`) return jsonError(401, "Unauthorized");

  const results = await runDueSchedules(new URL(req.url).origin);
  return NextResponse.json({
    ran: results.length,
    sent: results.filter((r) => r.sent).length,
    failed: results.filter((r) => r.error).length,
    results,
  });
});
