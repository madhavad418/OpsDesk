import { NextResponse } from "next/server";
import { Types } from "mongoose";
import { getOwnEmployees, requireUser, requireOwnEmployee } from "@/lib/authz";
import { withApi, parseBody, jsonError, clientIp } from "@/lib/api-helpers";
import { createTicketSchema } from "@/lib/validators";
import { Ticket, Project } from "@/lib/models";
import { helpdeskStaffIds, notifyUsers } from "@/lib/notify";
import { logAudit } from "@/lib/audit";

/** Driver's own helpdesk tickets. */
export const GET = withApi(async () => {
  const { session } = await requireUser();
  const tickets = await Ticket.find({ createdBy: new Types.ObjectId(session.id) })
    .sort({ lastMessageAt: -1 })
    .select("-messages")
    .lean();
  return NextResponse.json({
    tickets: tickets.map((t) => ({
      id: t._id.toString(),
      subject: t.subject,
      category: t.category,
      status: t.status,
      lastMessageAt: t.lastMessageAt,
      createdAt: t.createdAt,
    })),
  });
});

/** Driver opens a new ticket — the first chat message rides along. */
export const POST = withApi(async (req: Request) => {
  const body = await parseBody(req, createTicketSchema);

  const { user, employees } = await getOwnEmployees();
  if (!employees.length) return jsonError(403, "No employee record linked to your account");
  const target = body.employeeId
    ? (await requireOwnEmployee(body.employeeId)).employee
    : employees[0];

  const now = new Date();
  const ticket = await Ticket.create({
    projectId: target.projectId,
    employeeId: target._id,
    createdBy: new Types.ObjectId(user.id),
    createdByName: user.name,
    subject: body.subject,
    category: body.category,
    status: "open",
    messages: [{
      authorId: new Types.ObjectId(user.id), authorName: user.name,
      staff: false, body: body.body, at: now,
    }],
    lastMessageAt: now,
  });

  const [staff, project] = await Promise.all([
    helpdeskStaffIds(target.projectId),
    Project.findById(target.projectId).select("slug"),
  ]);
  await notifyUsers(
    staff,
    `New ticket from ${user.name}: "${body.subject}"`,
    `/p/${project?.slug}/helpdesk?ticket=${ticket._id.toString()}`,
    { projectId: target.projectId, excludeUserId: user.id }
  );

  await logAudit({
    projectId: target.projectId, actorId: user.id, actorName: user.name,
    actorRole: "DRIVER", action: "ticket.create", entity: "ticket",
    entityId: ticket._id.toString(),
    summary: `${user.name} opened ticket "${body.subject}"`,
    ip: clientIp(req),
  });
  return NextResponse.json({ id: ticket._id.toString() }, { status: 201 });
});
