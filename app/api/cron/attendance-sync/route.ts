import { nativeMode } from "@/lib/native-mode";
import { NextResponse } from "next/server";
import { dbConnect } from "@/lib/db";
import { withApi, jsonError } from "@/lib/api-helpers";
import { Project } from "@/lib/models";
import { runDailyCheck } from "@/lib/daily-check";

/** Nightly safety net for auto attendance (Hobby plan allows one cron run a
 *  day). During the day the Attendance and Roster pages pull on open. */
export const GET = withApi(async (req: Request) => {
  const secret = process.env.CRON_SECRET;
  const provided = req.headers.get("authorization")?.replace("Bearer ", "") ?? new URL(req.url).searchParams.get("secret") ?? "";
  if (!secret || provided !== secret) return jsonError(401, "Invalid cron secret");

  await dbConnect();
  const projects = await Project.find({ status: "active", "attendanceSync.enabled": true }).select("_id slug");
  const results = [];
  for (const p of projects) {
    if (nativeMode(p.slug)) continue;
    try {
      results.push({ slug: p.slug, ...(await runDailyCheck(p._id, { days: 3 })) });
    } catch (err) {
      results.push({ slug: p.slug, error: (err as Error).message });
    }
  }
  return NextResponse.json({ ok: true, results });
});
