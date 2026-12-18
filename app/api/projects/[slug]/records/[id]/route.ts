import { NextResponse } from "next/server";
import { Types } from "mongoose";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, parseBody, jsonError, clientIp } from "@/lib/api-helpers";
import { recordReviewSchema } from "@/lib/validators";
import { ComplianceRecord, ComplianceControl, Employee, DocumentModel } from "@/lib/models";
import { logAudit } from "@/lib/audit";

/** Senior-only: approve or reject an HR-recorded compliance check. Only
 *  approved records feed the official compliance matrix (lib/compliance.ts). */
export const PATCH = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string; id: string }> }) => {
    const { slug, id } = await ctx.params;
    const { project, user, role } = await requireProjectAccess(slug, "approve:compliance");
    const body = await parseBody(req, recordReviewSchema);

    const record = await ComplianceRecord.findOne({ _id: id, projectId: project._id });
    if (!record) return jsonError(404, "Record not found");
    if (record.approvalStatus !== "pending") {
      return jsonError(400, `Record is already ${record.approvalStatus}`);
    }

    record.approvalStatus = body.action === "approve" ? "approved" : "rejected";
    record.approvedBy = new Types.ObjectId(user.id);
    record.approvedAt = new Date();
    record.rejectionNote = body.action === "reject" ? body.note : undefined;
    await record.save();

    // The evidence was reviewed as part of this decision - settle it so it
    // doesn't queue separately in Approvals.
    if (record.documentId) {
      await DocumentModel.updateOne(
        { _id: record.documentId, projectId: project._id, status: "pending" },
        { $set: { status: body.action === "approve" ? "verified" : "rejected", verifiedBy: new Types.ObjectId(user.id), verifiedAt: new Date(), note: body.note ?? `Reviewed with the compliance check (${body.action})` } }
      );
    }

    const [control, employee] = await Promise.all([
      ComplianceControl.findById(record.controlId),
      Employee.findById(record.employeeId),
    ]);

    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name,
      actorRole: role, action: `record.${body.action}`, entity: "record",
      entityId: record._id.toString(),
      summary: `${body.action === "approve" ? "Approved" : "Rejected"} ${control?.name ?? "compliance check"} for ${employee?.name ?? "employee"}${body.note ? ` — ${body.note}` : ""}`,
      ip: clientIp(req),
    });
    return NextResponse.json({ ok: true, approvalStatus: record.approvalStatus });
  }
);
