import { NextResponse } from "next/server";
import { Types } from "mongoose";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, parseBody, jsonError, clientIp } from "@/lib/api-helpers";
import { attendanceReviewSchema } from "@/lib/validators";
import { Attendance } from "@/lib/models";
import { logAudit } from "@/lib/audit";

/** Senior-only: approve or reject a day's pending attendance marks in one
 *  batch. Rejected entries keep their marked status (present/absent/…) but
 *  flip to approvalStatus "rejected" — the manager re-marks to resubmit,
 *  which resets it to pending again. */
export const POST = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project, user, role } = await requireProjectAccess(slug, "approve:attendance");
    const body = await parseBody(req, attendanceReviewSchema);

    const query: Record<string, unknown> = {
      projectId: project._id,
      date: body.date,
      approvalStatus: "pending",
      $or: [{source: {$ne:"portal"}}, {checkOut: {$type:"string"}}],
    };
    if (body.employeeIds?.length) {
      query.employeeId = { $in: body.employeeIds.map((id) => new Types.ObjectId(id)) };
    }

    const pending = await Attendance.find(query);
    if (!pending.length) return jsonError(404, "No pending attendance found for this date");

    const update =
      body.action === "approve"
        ? { approvalStatus: "approved", approvedBy: new Types.ObjectId(user.id), approvedAt: new Date(), rejectionNote: undefined }
        : { approvalStatus: "rejected", approvedBy: new Types.ObjectId(user.id), approvedAt: new Date(), rejectionNote: body.note };
    await Attendance.updateMany({ ...query, _id: { $in: pending.map((p) => p._id) } }, { $set: update });

    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name,
      actorRole: role, action: `attendance.${body.action}`, entity: "attendance",
      summary: `${body.action === "approve" ? "Approved" : "Rejected"} attendance for ${pending.length} employee(s) on ${body.date}${body.note ? ` — ${body.note}` : ""}`,
      ip: clientIp(req),
    });
    return NextResponse.json({ ok: true, count: pending.length });
  }
);
