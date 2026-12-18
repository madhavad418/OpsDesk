import { NextResponse } from "next/server";
import { Types } from "mongoose";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, parseBody, clientIp } from "@/lib/api-helpers";
import { reportScheduleSchema } from "@/lib/validators";
import { ReportSchedule } from "@/lib/models";
import { getMailSettings } from "@/lib/mailer";
import { nextRunDescription } from "@/lib/report-schedule-label";
import { logAudit } from "@/lib/audit";

export const GET = withApi(
  async (_req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project } = await requireProjectAccess(slug, "view:analytics");
    const [rows, mail] = await Promise.all([
      ReportSchedule.find({ projectId: project._id }).sort({ createdAt: -1 }).lean(),
      getMailSettings(),
    ]);
    return NextResponse.json({
      // Reports can be configured before SMTP exists, but nothing will leave
      // the building — say so plainly rather than failing silently at 07:00.
      mailReady: !!mail?.enabled,
      schedules: rows.map((s) => ({
        id: s._id.toString(), name: s.name, cadence: s.cadence, weekday: s.weekday,
        dayOfMonth: s.dayOfMonth, sendAt: s.sendAt, rangeDays: s.rangeDays,
        recipients: s.recipients, attachPdf: s.attachPdf,
        onlyIfIssues: s.onlyIfIssues, issueThreshold: s.issueThreshold, active: s.active,
        lastRunAt: s.lastRunAt, lastRunOk: s.lastRunOk, lastRunNote: s.lastRunNote,
        nextRun: nextRunDescription(s),
      })),
    });
  }
);

export const POST = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project, user, role } = await requireProjectAccess(slug, "manage:project");
    const body = await parseBody(req, reportScheduleSchema);

    const created = await ReportSchedule.create({
      ...body, projectId: project._id, createdBy: new Types.ObjectId(user.id),
    });
    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name, actorRole: role,
      action: "report_schedule.create", entity: "project", entityId: created._id.toString(),
      summary: `Scheduled "${body.name}" to ${body.recipients.length} recipient(s), ${body.cadence} at ${body.sendAt}`,
      ip: clientIp(req),
    });
    return NextResponse.json({ id: created._id.toString() }, { status: 201 });
  }
);
