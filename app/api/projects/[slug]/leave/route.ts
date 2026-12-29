import { NextResponse } from "next/server";
import { Types } from "mongoose";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, parseBody, jsonError, clientIp } from "@/lib/api-helpers";
import { createLeaveSchema } from "@/lib/validators";
import { LeaveRequest, Employee, LeaveCategory, DocumentModel } from "@/lib/models";
import { skipsHrReview } from "@/lib/constants";
import { diffDays } from "@/lib/compliance";
import { computeLeaveBalance } from "@/lib/leave-balance";
import { logAudit } from "@/lib/audit";

export const GET = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project, user, role, can } = await requireProjectAccess(slug, "view:leave");
    const url = new URL(req.url);
    const status = url.searchParams.get("status");

    const query: Record<string, unknown> = { projectId: project._id };
    if (status && status !== "all") query.status = status;

    const [rows, employees] = await Promise.all([
      LeaveRequest.find(query).sort({ createdAt: -1 }).limit(300).lean(),
      Employee.find({ projectId: project._id }).select("name jobRole").lean(),
    ]);
    const nameById = new Map(employees.map((e) => [e._id.toString(), e]));
    return NextResponse.json({
      leaves: rows.map((l) => {
        const emp = nameById.get(l.employeeId.toString());
        const uncleared = !!l.requiresHR && !l.hrBy;
        const direct = uncleared && skipsHrReview({ id: user.id, role, can },
          { jobRole: emp?.jobRole, requestedBy: l.requestedBy?.toString() });
        return {
          id: l._id.toString(),
          // hrPending = this viewer must wait for HR; noHrReview = they may decide without it.
          hrPending: uncleared && !direct, noHrReview: direct,
          employeeId: l.employeeId.toString(),
          employeeName: emp?.name ?? "Unknown",
          employeeRole: emp?.jobRole ?? "",
          type: l.type,
          categoryName: l.categoryName,
          startDate: l.startDate,
          endDate: l.endDate,
          days: l.days,
          reason: l.reason,
          documentId: l.documentId?.toString(),
          plannedType: l.plannedType,
          status: l.status,
          decisionNote: l.decisionNote,
          createdAt: l.createdAt,
        };
      }),
    });
  }
);

export const POST = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project, user, role } = await requireProjectAccess(slug, "manage:leave");
    const body = await parseBody(req, createLeaveSchema);

    const employee = await Employee.findOne({
      _id: body.employeeId,
      projectId: project._id,
    });
    if (!employee) return jsonError(404, "Employee not found in this project");
    if (body.endDate < body.startDate) return jsonError(400, "End date is before start date");

    const category = await LeaveCategory.findOne({
      _id: body.categoryId,
      projectId: project._id,
      active: true,
    });
    if (!category) return jsonError(404, "Leave category not found");

    // Attachment is mandatory: must already be uploaded for THIS employee.
    const doc = await DocumentModel.findOne({ _id: body.documentId, projectId: project._id });
    if (!doc || doc.employeeId?.toString() !== employee._id.toString()) {
      return jsonError(400, "Attach a supporting document for this team member before submitting");
    }

    const days = diffDays(body.endDate, body.startDate) + 1;
    if (category.annualQuotaDays != null) {
      const balance = await computeLeaveBalance(employee);
      if (balance.remaining !== null && days > balance.remaining) {
        return jsonError(400,
          balance.remaining <= 0
            ? `${employee.name} has no leave balance remaining (0 of ${balance.umbrella} days).`
            : `${employee.name} only has ${balance.remaining} of ${balance.umbrella} leave day(s) remaining — this request needs ${days}.`
        );
      }
    }

    const leave = await LeaveRequest.create({
      requiresHR: true,
      projectId: project._id,
      employeeId: employee._id,
      categoryId: category._id,
      categoryName: category.name,
      startDate: body.startDate,
      endDate: body.endDate,
      days,
      reason: body.reason,
      documentId: doc._id,
      status: "pending",
      requestedBy: new Types.ObjectId(user.id),
    });
    await DocumentModel.updateOne({ _id: doc._id }, { $set: { attachedTo: "leave" } });

    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name,
      actorRole: role, action: "leave.create", entity: "leave",
      entityId: leave._id.toString(),
      summary: `Leave request for ${employee.name}: ${category.name}, ${body.startDate} → ${body.endDate}`,
      ip: clientIp(req),
    });
    return NextResponse.json({ id: leave._id.toString() }, { status: 201 });
  }
);
