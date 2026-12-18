import { NextResponse } from "next/server";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, parseBody, jsonError, clientIp } from "@/lib/api-helpers";
import { updateReportScheduleSchema } from "@/lib/validators";
import { ReportSchedule } from "@/lib/models";
import { runSchedule } from "@/lib/report-runner";
import { logAudit } from "@/lib/audit";

export const PATCH = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string; id: string }> }) => {
    const { slug, id } = await ctx.params;
    const { project, user, role } = await requireProjectAccess(slug, "manage:project");
    const body = await parseBody(req, updateReportScheduleSchema);

    const updated = await ReportSchedule.findOneAndUpdate(
      { _id: id, projectId: project._id }, { $set: body }, { new: true }
    );
    if (!updated) return jsonError(404, "Schedule not found");

    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name, actorRole: role,
      action: "report_schedule.update", entity: "project", entityId: id,
      summary: `Updated report schedule "${updated.name}"${body.active === false ? " (paused)" : ""}`,
      ip: clientIp(req),
    });
    return NextResponse.json({ ok: true });
  }
);

/** Send this schedule's report right now — the same code path the cron uses,
 *  so a successful "Send now" is real proof the 07:00 run will work. */
export const POST = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string; id: string }> }) => {
    const { slug, id } = await ctx.params;
    const { project, user, role } = await requireProjectAccess(slug, "manage:project");
    const schedule = await ReportSchedule.findOne({ _id: id, projectId: project._id });
    if (!schedule) return jsonError(404, "Schedule not found");

    const origin = new URL(req.url).origin;
    const result = await runSchedule(schedule, project, { force: true, baseUrl: origin });
    if (result.error) return jsonError(502, result.error);

    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name, actorRole: role,
      action: "report_schedule.send", entity: "project", entityId: id,
      summary: `Sent "${schedule.name}" to ${result.recipients ?? 0} recipient(s) on demand`,
      ip: clientIp(req),
    });
    return NextResponse.json({ ok: true, ...result });
  }
);
