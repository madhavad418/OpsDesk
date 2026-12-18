import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { Types } from "mongoose";
import { requireAdmin } from "@/lib/authz";
import { withApi, parseBody, jsonError, clientIp } from "@/lib/api-helpers";
import { updateUserSchema } from "@/lib/validators";
import { User, Membership, Notification, Project } from "@/lib/models";
import { logAudit } from "@/lib/audit";

type Ctx = { params: Promise<{ id: string }> };
const validId = (id: string) => /^[a-f0-9]{24}$/i.test(id);

/** The other active admins, so the console can never be left without one. */
const otherActiveAdmins = (id: Types.ObjectId) => User.countDocuments({ _id: { $ne: id }, globalRole: "ADMIN", status: "active" });

export const PATCH = withApi(async (req: Request, ctx: Ctx) => {
  const { session } = await requireAdmin();
  const { id } = await ctx.params;
  if (!validId(id)) return jsonError(400, "Invalid id");
  const body = await parseBody(req, updateUserSchema);

  const user = await User.findById(id);
  if (!user) return jsonError(404, "User not found");
  const self = user._id.toString() === session.id;
  if (self && body.status === "disabled") return jsonError(400, "You cannot disable your own account");
  if (self && body.globalRole === "USER") return jsonError(400, "You cannot remove your own admin role");
  if (user.globalRole === "ADMIN" && (body.status === "disabled" || body.globalRole === "USER") && !(await otherActiveAdmins(user._id))) {
    return jsonError(400, "This is the last active administrator — make someone else an admin first");
  }

  // Check the projects first, so a bad request changes nothing.
  const wanted = new Map((body.memberships ?? []).map((m) => [m.projectId.toLowerCase(), m.role]));
  const known = wanted.size ? await Project.find({ _id: { $in: [...wanted.keys()].map((k) => new Types.ObjectId(k)) } }).select("name").lean() : [];
  if (known.length !== wanted.size) return jsonError(400, "One of the projects no longer exists");
  const names = new Map(known.map((p) => [p._id.toString(), p.name]));

  const changes: string[] = [];
  if (body.name !== undefined && body.name !== user.name) { user.name = body.name; changes.push("name"); }
  if (body.email !== undefined) {
    const email = body.email.trim().toLowerCase();
    if (email !== user.email) {
      if (await User.exists({ email, _id: { $ne: user._id } })) return jsonError(409, "Another user already has this email");
      changes.push(`email ${user.email}→${email}`);
      user.email = email;
    }
  }
  if (body.status !== undefined && body.status !== user.status) { user.status = body.status; changes.push(`status→${body.status}`); }
  if (body.globalRole !== undefined && body.globalRole !== user.globalRole) { user.globalRole = body.globalRole; changes.push(`role→${body.globalRole}`); }
  if (body.newPassword !== undefined) {
    user.passwordHash = await bcrypt.hash(body.newPassword, 12);
    user.mustChangePassword = body.mustChangePassword ?? true;
    changes.push("password reset");
  } else if (body.mustChangePassword !== undefined) {
    user.mustChangePassword = body.mustChangePassword;
    changes.push("mustChangePassword");
  }
  await user.save();

  if (body.memberships) {
    const current = await Membership.find({ userId: user._id }).lean();
    for (const m of current) {
      const pid = m.projectId.toString();
      if (!wanted.has(pid)) { await Membership.deleteOne({ _id: m._id }); changes.push(`removed from ${names.get(pid) ?? "a project"}`); }
    }
    for (const [pid, role] of wanted) {
      const had = current.find((m) => m.projectId.toString() === pid);
      if (had?.role === role) continue;
      await Membership.updateOne(
        { userId: user._id, projectId: new Types.ObjectId(pid) },
        { $set: { role, addedBy: new Types.ObjectId(session.id) } },
        { upsert: true },
      );
      changes.push(`${names.get(pid)}: ${had ? `${had.role}→` : ""}${role}`);
    }
  }

  await logAudit({
    actorId: session.id, actorName: session.name, action: "user.update",
    entity: "user", entityId: user._id.toString(),
    summary: `Updated user ${user.email}: ${changes.join(", ") || "no changes"}`,
    ip: clientIp(req),
  });
  return NextResponse.json({ ok: true });
});

/** Deletes the login account and its project roles. Records it made (audit log, approvals…) stay. */
export const DELETE = withApi(async (req: Request, ctx: Ctx) => {
  const { session } = await requireAdmin();
  const { id } = await ctx.params;
  if (!validId(id)) return jsonError(400, "Invalid id");
  if (id === session.id) return jsonError(400, "You cannot delete your own account");
  const user = await User.findById(id);
  if (!user) return jsonError(404, "User not found");
  if (user.globalRole === "ADMIN" && !(await otherActiveAdmins(user._id))) {
    return jsonError(400, "This is the last active administrator — make someone else an admin first");
  }
  const [roles] = await Promise.all([
    Membership.deleteMany({ userId: user._id }),
    Notification.deleteMany({ userId: user._id }),
  ]);
  await User.deleteOne({ _id: user._id });
  await logAudit({
    actorId: session.id, actorName: session.name, action: "user.delete",
    entity: "user", entityId: id,
    summary: `Deleted user ${user.name} (${user.email}) and ${roles.deletedCount} project role(s)`,
    ip: clientIp(req),
  });
  return NextResponse.json({ ok: true });
});
