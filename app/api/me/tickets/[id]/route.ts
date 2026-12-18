import { NextResponse } from "next/server";
import { Types } from "mongoose";
import { requireUser } from "@/lib/authz";
import { withApi, parseBody, jsonError } from "@/lib/api-helpers";
import { ticketMessageSchema } from "@/lib/validators";
import { Ticket, Project, type ITicket } from "@/lib/models";
import { helpdeskStaffIds, notifyUsers } from "@/lib/notify";

function serialize(t: ITicket) {
  return {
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
  };
}

/** Driver reads their own ticket thread. */
export const GET = withApi(
  async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
    const { session } = await requireUser();
    const { id } = await ctx.params;
    const ticket = await Ticket.findOne({ _id: id, createdBy: new Types.ObjectId(session.id) });
    if (!ticket) return jsonError(404, "Ticket not found");
    return NextResponse.json({ ticket: serialize(ticket) });
  }
);

/** Driver replies on their own ticket. Replying to a resolved ticket
 *  reopens it. */
export const POST = withApi(
  async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
    const { session } = await requireUser();
    const { id } = await ctx.params;
    const body = await parseBody(req, ticketMessageSchema);

    const ticket = await Ticket.findOne({ _id: id, createdBy: new Types.ObjectId(session.id) });
    if (!ticket) return jsonError(404, "Ticket not found");

    const now = new Date();
    ticket.messages.push({
      authorId: new Types.ObjectId(session.id), authorName: session.name,
      staff: false, body: body.body, at: now,
    });
    ticket.lastMessageAt = now;
    if (ticket.status === "resolved") ticket.status = "open";
    await ticket.save();

    // Notify the staff member(s) already in the conversation; fall back to
    // the whole helpdesk crew if no one has replied yet.
    const staffAuthors = [...new Set(
      ticket.messages.filter((m) => m.staff).map((m) => m.authorId.toString())
    )];
    const targets = staffAuthors.length ? staffAuthors : await helpdeskStaffIds(ticket.projectId);
    const project = await Project.findById(ticket.projectId).select("slug");
    await notifyUsers(
      targets,
      `${session.name} replied on "${ticket.subject}"`,
      `/p/${project?.slug}/helpdesk?ticket=${ticket._id.toString()}`,
      { projectId: ticket.projectId, excludeUserId: session.id }
    );
    return NextResponse.json({ ok: true });
  }
);
