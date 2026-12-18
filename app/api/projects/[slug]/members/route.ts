import { NextResponse } from "next/server";
import { Types } from "mongoose";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, parseBody, jsonError, clientIp } from "@/lib/api-helpers";
import { addMemberSchema } from "@/lib/validators";
import { Membership, User } from "@/lib/models";
import { logAudit } from "@/lib/audit";

export const GET = withApi(
  async (_req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project } = await requireProjectAccess(slug, "view:dashboard");
    const memberships = await Membership.find({ projectId: project._id }).lean();
    const users = await User.find({
      _id: { $in: memberships.map((m) => m.userId) },
    }).select("name email status lastLoginAt").lean();
    const byId = new Map(users.map((u) => [u._id.toString(), u]));
    return NextResponse.json({
      members: memberships.map((m) => {
        const u = byId.get(m.userId.toString());
        return {
          membershipId: m._id.toString(),
          userId: m.userId.toString(),
          name: u?.name ?? "Unknown",
          email: u?.email ?? "",
          role: m.role,
          userStatus: u?.status ?? "unknown",
          lastLoginAt: u?.lastLoginAt,
        };
      }),
    });
  }
);

/** Add an existing user to this project. New accounts are created by the
 *  Admin in the admin console — project leads assign roles to existing users. */
export const POST = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project, user, role } = await requireProjectAccess(slug, "manage:members");
    const body = await parseBody(req, addMemberSchema);

    const target = await User.findOne({ email: body.email.toLowerCase() });
    if (!target) {
      return jsonError(404, "No user account with that email. Ask an Admin to create it first.");
    }

    const existing = await Membership.findOne({ userId: target._id, projectId: project._id });
    if (existing) return jsonError(409, "User is already a member of this project");

    const membership = await Membership.create({
      userId: target._id,
      projectId: project._id,
      role: body.role,
      addedBy: new Types.ObjectId(user.id),
    });

    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name,
      actorRole: role, action: "member.add", entity: "member",
      entityId: membership._id.toString(),
      summary: `Added ${target.name} (${target.email}) as ${body.role}`,
      ip: clientIp(req),
    });
    return NextResponse.json({ id: membership._id.toString() }, { status: 201 });
  }
);
