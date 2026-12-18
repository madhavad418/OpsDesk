import { NextResponse } from "next/server";
import { requireProjectAccess } from "@/lib/authz";
import { withApi } from "@/lib/api-helpers";
import { Ticket } from "@/lib/models";

/** Staff view: every ticket on the project, newest activity first. */
export const GET = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project } = await requireProjectAccess(slug, "manage:helpdesk");
    const status = new URL(req.url).searchParams.get("status");
    const filter: Record<string, unknown> = { projectId: project._id };
    if (status && status !== "all") filter.status = status;
    const tickets = await Ticket.find(filter)
      .sort({ lastMessageAt: -1 })
      .select("-messages")
      .limit(200)
      .lean();
    return NextResponse.json({
      tickets: tickets.map((t) => ({
        id: t._id.toString(),
        subject: t.subject,
        category: t.category,
        status: t.status,
        createdByName: t.createdByName,
        lastMessageAt: t.lastMessageAt,
        createdAt: t.createdAt,
      })),
    });
  }
);
