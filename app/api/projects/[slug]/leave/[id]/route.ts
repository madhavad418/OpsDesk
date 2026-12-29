import { NextResponse } from "next/server";
import { runAtomic } from "@/lib/atomic";
import { Types, type ClientSession } from "mongoose";
import { requireProjectAccess, HttpError } from "@/lib/authz";
import { withApi, parseBody, jsonError, clientIp } from "@/lib/api-helpers";
import { decideLeaveSchema } from "@/lib/validators";
import { LeaveRequest, Employee, Attendance, DocumentModel } from "@/lib/models";
import { skipsHrReview } from "@/lib/constants";
import { addDays } from "@/lib/compliance";
import { logAudit } from "@/lib/audit";

export const PATCH = withApi(async (req: Request, ctx: { params: Promise<{ slug: string; id: string }> }) => {
  const { slug, id } = await ctx.params;
  const { project, user, role, can } = await requireProjectAccess(slug, "manage:leave");
  const body = await parseBody(req, decideLeaveSchema);

  const leave = await LeaveRequest.findOne({ _id: id, projectId: project._id });
  if (!leave) return jsonError(404, "Leave request not found");
  if (leave.status !== "pending" && body.action !== "cancel") {
    return jsonError(400, `Request is already ${leave.status}`);
  }

  const employee = await Employee.findById(leave.employeeId);

  // Approving requires calling it planned/unplanned, and a supporting
  // document on file — the request flow makes that mandatory now, but an
  // older request may predate that rule, so the approver supplies one here.
  const withoutHR = body.action === "approve" && !!leave.requiresHR && !leave.hrBy &&
    skipsHrReview({ id: user.id, role, can }, { jobRole: employee?.jobRole, requestedBy: leave.requestedBy?.toString() });
  if (body.action === "approve" && leave.requiresHR) {
    if (!leave.hrBy && !withoutHR) return jsonError(409, "HR clearance is required in Daily Check");
    if (!withoutHR && !can("review:operations")) return jsonError(403, "Operations review permission required");
    if (leave.hrBy?.toString() === user.id || employee?.email === user.email)
      return jsonError(403, "A different reviewer must approve");
    if (
      await Attendance.exists({
        projectId: project._id,
        employeeId: leave.employeeId,
        date: { $gte: leave.startDate, $lte: leave.endDate },
      })
    )
      return jsonError(409, "Existing attendance overlaps this request. Review the dates before approving.");
  }
  if (body.action === "approve") {
    if (!body.plannedType) return jsonError(400, "Mark this leave as planned or unplanned to approve it");
    if (!leave.documentId) {
      if (!body.documentId) return jsonError(400, "Attach a supporting document before approving");
      const doc = await DocumentModel.findOne({ _id: body.documentId, projectId: project._id });
      if (!doc || doc.employeeId?.toString() !== leave.employeeId.toString()) {
        return jsonError(400, "That document doesn't belong to this team member");
      }
      leave.documentId = doc._id;
      await DocumentModel.updateOne({ _id: doc._id }, { $set: { attachedTo: "leave" } });
    }
    leave.plannedType = body.plannedType;
  }

  const statusMap = { approve: "approved", reject: "rejected", cancel: "cancelled" } as const;
  leave.status = statusMap[body.action];
  leave.decidedBy = new Types.ObjectId(user.id);
  leave.decidedAt = new Date();
  leave.decisionNote = body.note;
  // Written by commit() as it goes, so the no-transaction fallback can undo
  // exactly what this approval created (see lib/atomic.ts).
  const createdMarks: Types.ObjectId[] = [];
  let settledDoc = false;
  const commit = async (session?: ClientSession) => {
    leave.$where = { status: "pending" };
    if (body.action === "cancel") leave.$where = { status: { $ne: "cancelled" } };
    await leave.save({ session });

    // The attachment was reviewed as part of this decision - settle it so it
    // doesn't sit in Approvals a second time as a loose document.
    if (leave.documentId && body.action !== "cancel") {
      settledDoc = true;
      await DocumentModel.updateOne(
        { _id: leave.documentId, projectId: project._id, status: "pending" },
        {
          $set: {
            status: body.action === "approve" ? "verified" : "rejected",
            verifiedBy: new Types.ObjectId(user.id),
            verifiedAt: new Date(),
            note: body.note ?? `Reviewed with leave request (${body.action})`,
          },
        },
        { session },
      );
    }

    // Approved leave writes through to the attendance calendar.
    if (body.action === "approve") {
      let d = leave.startDate;
      const ops = [];
      while (d <= leave.endDate) {
        ops.push({
          updateOne: {
            filter: { projectId: project._id, employeeId: leave.employeeId, date: d },
            update: {
              // Written by an approval, so it IS the senior decision - queueing
              // it for a second sign-off asks the same person the same question.
              [leave.requiresHR ? "$setOnInsert" : "$set"]: {
                status: "leave" as const,
                notes: `${leave.categoryName ?? `${leave.type ?? "Leave"} leave`}${leave.reason ? ` — ${leave.reason}` : ""}`,
                markedBy: new Types.ObjectId(user.id),
                approvalStatus: "approved" as const,
                approvedBy: new Types.ObjectId(user.id),
                approvedAt: new Date(),
              },
            },
            upsert: true,
          },
        });
        d = addDays(d, 1);
      }
      const result = await Attendance.bulkWrite(ops, { session });
      createdMarks.push(...Object.values(result.upsertedIds) as Types.ObjectId[]);
      if (leave.requiresHR && result.upsertedCount !== ops.length)
        throw new HttpError(409, "Attendance conflict");
    }
  };
  if (leave.requiresHR && body.action === "approve") {
    // All-or-nothing: a transaction where the database supports one, else
    // reverse the leave, its document and any marks it wrote.
    await runAtomic(commit, async () => {
      if (createdMarks.length) await Attendance.deleteMany({ _id: { $in: createdMarks } });
      if (settledDoc)
        await DocumentModel.updateOne(
          { _id: leave.documentId, projectId: project._id, verifiedBy: new Types.ObjectId(user.id) },
          { $set: { status: "pending" }, $unset: { verifiedBy: "", verifiedAt: "", note: "" } },
        );
      await LeaveRequest.updateOne(
        { _id: leave._id, status: "approved", decidedBy: new Types.ObjectId(user.id) },
        { $set: { status: "pending" }, $unset: { decidedBy: "", decidedAt: "", decisionNote: "", plannedType: "" } },
      );
    });
  } else await commit();

  await logAudit({
    projectId: project._id,
    actorId: user.id,
    actorName: user.name,
    actorRole: role,
    action: `leave.${body.action}`,
    entity: "leave",
    entityId: leave._id.toString(),
    summary: `${body.action === "approve" ? `Approved (${body.plannedType})` : body.action === "reject" ? "Rejected" : "Cancelled"} ${employee?.name ?? "employee"}'s ${leave.categoryName ?? (leave.type ? `${leave.type} leave` : "leave")} (${leave.startDate} → ${leave.endDate})${withoutHR ? " without HR review" : ""}`,
    ip: clientIp(req),
  });
  return NextResponse.json({ ok: true, status: leave.status });
});
