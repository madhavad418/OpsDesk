import { NextResponse } from "next/server";
import { Types } from "mongoose";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, parseBody, jsonError, clientIp } from "@/lib/api-helpers";
import { recordCheckSchema } from "@/lib/validators";
import {
  ComplianceControl, ComplianceRecord, Employee, DocumentModel, User,
} from "@/lib/models";
import { logAudit } from "@/lib/audit";

export const GET = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project } = await requireProjectAccess(slug, "view:compliance");
    const url = new URL(req.url);
    const approvalStatus = url.searchParams.get("approvalStatus");
    const employeeId = url.searchParams.get("employeeId");
    const controlId = url.searchParams.get("controlId");

    const query: Record<string, unknown> = { projectId: project._id };
    if (approvalStatus && approvalStatus !== "all") query.approvalStatus = approvalStatus;
    if (employeeId && /^[a-f0-9]{24}$/i.test(employeeId)) query.employeeId = employeeId;
    if (controlId && /^[a-f0-9]{24}$/i.test(controlId)) query.controlId = controlId;

    const [records, employees, controls, users] = await Promise.all([
      ComplianceRecord.find(query).sort({ completedAt: -1, createdAt: -1 }).limit(300).lean(),
      Employee.find({ projectId: project._id }).select("name jobRole").lean(),
      ComplianceControl.find({ projectId: project._id }).select("name key").lean(),
      User.find().select("name").lean(),
    ]);
    const empById = new Map(employees.map((e) => [e._id.toString(), e]));
    const ctrlById = new Map(controls.map((c) => [c._id.toString(), c]));
    const userName = new Map(users.map((u) => [u._id.toString(), u.name]));

    return NextResponse.json({
      records: records.map((r) => {
        const emp = empById.get(r.employeeId.toString());
        const ctrl = ctrlById.get(r.controlId.toString());
        return {
          id: r._id.toString(),
          employeeId: r.employeeId.toString(),
          employeeName: emp?.name ?? "Unknown",
          controlId: r.controlId.toString(),
          controlName: ctrl?.name ?? "Unknown control",
          completedAt: r.completedAt,
          issuedAt: r.issuedAt, expiresAt: r.expiresAt,
          result: r.result,
          note: r.note,
          approvalStatus: r.approvalStatus,
          rejectionNote: r.rejectionNote,
          source: r.source ?? "manual",
          anomaly: r.anomaly,
          ocrSummary: r.ocrSummary,
          aiRuleResult: r.aiRuleResult,
          aiRuleComment: r.aiRuleComment,
          documentId: r.documentId?.toString(),
          recordedByName: r.recordedBy ? userName.get(r.recordedBy.toString()) : undefined,
          approvedByName: r.approvedBy ? userName.get(r.approvedBy.toString()) : undefined,
          approvedAt: r.approvedAt,
          createdAt: r.createdAt,
        };
      }),
    });
  }
);

export const POST = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project, user, role, can } = await requireProjectAccess(slug, "manage:compliance");
    const body = await parseBody(req, recordCheckSchema);

    const [control, employee] = await Promise.all([
      ComplianceControl.findOne({ _id: body.controlId, projectId: project._id }),
      Employee.findOne({ _id: body.employeeId, projectId: project._id }),
    ]);
    if (!control) return jsonError(404, "Control not found");
    if (!employee) return jsonError(404, "Employee not found");

    // An expiry-based check is meaningless without its expiry — the status
    // machine would park it at "missing" forever.
    if (control.expiryBased && !body.expiresAt) {
      return jsonError(400, `${control.name} needs an expiry date — it is printed on the document`);
    }
    if (body.expiresAt && body.expiresAt < body.completedAt) {
      return jsonError(400, "The expiry date is before the issue date");
    }

    if (body.documentId) {
      const doc = await DocumentModel.findOne({
        _id: body.documentId,
        projectId: project._id,
        employeeId: employee._id,
      });
      if (!doc) return jsonError(400, "Linked document does not belong to this employee");
    }

    // Program Head/Admin are senior enough to self-approve; HR's recorded
    // checks land pending until a senior manager reviews them.
    const selfApproves = can("approve:compliance");
    const record = await ComplianceRecord.create({
      projectId: project._id,
      controlId: control._id,
      employeeId: employee._id,
      completedAt: body.completedAt,
      issuedAt: control.expiryBased ? (body.issuedAt ?? body.completedAt) : undefined,
      expiresAt: control.expiryBased ? body.expiresAt : undefined,
      result: body.result,
      note: body.note,
      documentId: body.documentId ? new Types.ObjectId(body.documentId) : undefined,
      recordedBy: new Types.ObjectId(user.id),
      approvalStatus: selfApproves ? "approved" : "pending",
      approvedBy: selfApproves ? new Types.ObjectId(user.id) : undefined,
      approvedAt: selfApproves ? new Date() : undefined,
    });
    if (body.documentId) await DocumentModel.updateOne({ _id: body.documentId, projectId: project._id }, { $set: { attachedTo: "record" } });

    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name,
      actorRole: role, action: "record.create", entity: "record",
      entityId: record._id.toString(),
      summary: `Recorded ${control.name} for ${employee.name}: ${body.result} on ${body.completedAt}${control.expiryBased && body.expiresAt ? `, expires ${body.expiresAt}` : ""}${selfApproves ? "" : " (pending senior review)"}`,
      ip: clientIp(req),
    });
    return NextResponse.json({ id: record._id.toString(), approvalStatus: record.approvalStatus }, { status: 201 });
  }
);
