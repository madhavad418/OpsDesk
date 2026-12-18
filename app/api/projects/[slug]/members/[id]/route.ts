import { NextResponse } from "next/server";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, parseBody, jsonError, clientIp } from "@/lib/api-helpers";
import { updateMemberSchema } from "@/lib/validators";
import { Membership, User } from "@/lib/models";
import { logAudit } from "@/lib/audit";

export const PATCH = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string; id: string }> }) => {
    const { slug, id } = await ctx.params;
    const { project, user, role } = await requireProjectAccess(slug, "manage:members");
    const body = await parseBody(req, updateMemberSchema);

    const membership = await Membership.findOne({ _id: id, projectId: project._id });
    if (!membership) return jsonError(404, "Membership not found");
    if (membership.userId.toString() === user.id) {
      return jsonError(400, "You cannot change your own role");
    }

    membership.role = body.role;
    await membership.save();

    const target = await User.findById(membership.userId);
    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name,
      actorRole: role, action: "member.update", entity: "member",
      entityId: membership._id.toString(),
      summary: `Changed ${target?.name ?? "member"}'s role to ${body.role}`,
      ip: clientIp(req),
    });
    return NextResponse.json({ ok: true });
  }
);

export const DELETE = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string; id: string }> }) => {
    const { slug, id } = await ctx.params;
    const { project, user, role } = await requireProjectAccess(slug, "manage:members");

    const membership = await Membership.findOne({ _id: id, projectId: project._id });
    if (!membership) return jsonError(404, "Membership not found");
    if (membership.userId.toString() === user.id) {
      return jsonError(400, "You cannot remove yourself from the project");
    }

    const target = await User.findById(membership.userId);
    await membership.deleteOne();

    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name,
      actorRole: role, action: "member.remove", entity: "member",
      entityId: id,
      summary: `Removed ${target?.name ?? "member"} from the project`,
      ip: clientIp(req),
    });
    return NextResponse.json({ ok: true });
  }
);
