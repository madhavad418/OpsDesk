import { NextResponse } from "next/server";
import { Types } from "mongoose";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, parseBody, jsonError, clientIp } from "@/lib/api-helpers";
import { ticketMessageSchema, ticketStatusSchema } from "@/lib/validators";
import { Ticket } from "@/lib/models";
import { notifyUsers } from "@/lib/notify";
import { logAudit } from "@/lib/audit";
import { TICKET_STATUS_LABELS } from "@/lib/constants";

/** Staff reads a ticket thread. */
export const GET = withApi(
  async (_req: Request, ctx: { params: Promise<{ slug: string; id: string }> }) => {
    const { slug, id } = await ctx.params;
    const { project } = await requireProjectAccess(slug, "manage:helpdesk");
    const t = await Ticket.findOne({ _id: id, projectId: project._id });
    if (!t) return jsonError(404, "Ticket not found");
    return NextResponse.json({
      ticket: {
        id: t._id.toString(),
        subject: t.subject,
        category: t.category,
        status: t.status,
        createdByName: t.createdByName,
        lastMessageAt: t.lastMessageAt,
        createdAt: t.createdAt,
        messages: t.messages.map((m) => ({
          authorName: m.authorName, staff: m.staff, body: m.body, at: m.at,
        })),
      },
    });
  }
);

/** Staff replies — an open ticket someone is answering moves to in-progress. */
export const POST = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string; id: string }> }) => {
    const { slug, id } = await ctx.params;
    const { project, user } = await requireProjectAccess(slug, "manage:helpdesk");
    const body = await parseBody(req, ticketMessageSchema);

    const ticket = await Ticket.findOne({ _id: id, projectId: project._id });
    if (!ticket) return jsonError(404, "Ticket not found");

    const now = new Date();
    ticket.messages.push({
      authorId: new Types.ObjectId(user.id), authorName: user.name,
      staff: true, body: body.body, at: now,
    });
    ticket.lastMessageAt = now;
    if (ticket.status === "open") ticket.status = "in_progress";
    await ticket.save();

    await notifyUsers(
      [ticket.createdBy],
      `${user.name} replied on your ticket "${ticket.subject}"`,
      `/me/support?ticket=${ticket._id.toString()}`,
      { projectId: project._id, excludeUserId: user.id }
    );
    return NextResponse.json({ ok: true, status: ticket.status });
  }
);

/** Staff changes the ticket status. */
export const PATCH = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string; id: string }> }) => {
    const { slug, id } = await ctx.params;
    const { project, user, role } = await requireProjectAccess(slug, "manage:helpdesk");
    const body = await parseBody(req, ticketStatusSchema);

    const ticket = await Ticket.findOne({ _id: id, projectId: project._id });
    if (!ticket) return jsonError(404, "Ticket not found");

    ticket.status = body.status;
    await ticket.save();

    await notifyUsers(
      [ticket.createdBy],
      `Your ticket "${ticket.subject}" is now ${TICKET_STATUS_LABELS[body.status].toLowerCase()}`,
      `/me/support?ticket=${ticket._id.toString()}`,
      { projectId: project._id, excludeUserId: user.id }
    );
    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name,
      actorRole: role, action: "ticket.status", entity: "ticket",
      entityId: ticket._id.toString(),
      summary: `Ticket "${ticket.subject}" → ${body.status}`,
      ip: clientIp(req),
    });
    return NextResponse.json({ ok: true });
  }
);
