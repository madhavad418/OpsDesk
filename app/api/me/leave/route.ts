import { NextResponse } from "next/server";
import { notifyStaff } from "@/lib/notify";
import { Types } from "mongoose";
import { getOwnEmployees } from "@/lib/authz";
import { requireSelf } from "@/lib/driver-auth";
import { withApi, parseBody, jsonError, clientIp } from "@/lib/api-helpers";
import { myLeaveSchema } from "@/lib/validators";
import { LeaveRequest, LeaveCategory, DocumentModel, Project } from "@/lib/models";
import { diffDays } from "@/lib/compliance";
import { computeLeaveBalance } from "@/lib/leave-balance";
import { logAudit } from "@/lib/audit";

/** Driver submits a leave request for themself. */
export const POST = withApi(async (req: Request) => {
  const body = await parseBody(req, myLeaveSchema);

  // The driver portal (/checkin) always names its record; a staff login with
  // one linked record may leave it implicit.
  let target;
  if (body.employeeId) target = (await requireSelf(body.employeeId)).employee;
  else {
    const { employees } = await getOwnEmployees();
    if (!employees.length) return jsonError(403, "No employee record linked to your account");
    target = employees[0];
  }
  const { user } = await requireSelf(target._id.toString());

  if (body.endDate < body.startDate) return jsonError(400, "End date is before start date");
  const days = diffDays(body.endDate, body.startDate) + 1;
  if (days > 60) return jsonError(400, "Leave requests longer than 60 days are not allowed");

  const category = await LeaveCategory.findOne({
    _id: body.categoryId,
    projectId: target.projectId,
    active: true,
  });
  if (!category) return jsonError(404, "Leave category not found");

  // Attachment is mandatory: must already be uploaded for this own employee.
  const doc = await DocumentModel.findOne({ _id: body.documentId, employeeId: target._id });
  if (!doc) return jsonError(400, "Attach a supporting document before submitting");

  if (category.annualQuotaDays != null) {
    const balance = await computeLeaveBalance(target);
    if (balance.remaining !== null && days > balance.remaining) {
      return jsonError(400,
        balance.remaining <= 0
          ? `You have no leave balance remaining (0 of ${balance.umbrella} days).`
          : `You only have ${balance.remaining} of ${balance.umbrella} leave day(s) remaining — this request needs ${days}.`
      );
    }
  }

  const leave = await LeaveRequest.create({
    requiresHR: true,
    projectId: target.projectId,
    employeeId: target._id,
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
    projectId: target.projectId, actorId: user.id, actorName: user.name,
    actorRole: "DRIVER", action: "leave.create", entity: "leave",
    entityId: leave._id.toString(),
    summary: `${target.name} requested ${category.name} leave ${body.startDate} → ${body.endDate}`,
    ip: clientIp(req),
  });
  const project = await Project.findById(target.projectId).select("slug").lean();
  if (project)
    await notifyStaff(target.projectId, ["review:hr"],
      `🏖️ New ${category.name} request from ${target.name} · ${body.startDate} → ${body.endDate} — needs HR check`,
      `/p/${project.slug}/daily-check`, user.id);
  return NextResponse.json({ id: leave._id.toString() }, { status: 201 });
});
