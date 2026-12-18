import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { Types } from "mongoose";
import { requireAdmin } from "@/lib/authz";
import { withApi, parseBody, jsonError, clientIp } from "@/lib/api-helpers";
import { createUserSchema } from "@/lib/validators";
import { User, Membership, Project } from "@/lib/models";
import { logAudit } from "@/lib/audit";

export const GET = withApi(async () => {
  await requireAdmin();
  const users = await User.find().sort({ createdAt: -1 }).select("-passwordHash").lean();
  const memberships = await Membership.find().lean();
  const projects = await Project.find().select("name slug").lean();
  const projectById = new Map(projects.map((p) => [p._id.toString(), p]));
  const byUser = new Map<string, { projectId: string; projectName: string; slug: string; role: string; membershipId: string }[]>();
  for (const m of memberships) {
    const arr = byUser.get(m.userId.toString()) ?? [];
    const proj = projectById.get(m.projectId.toString());
    if (proj) {
      arr.push({
        projectId: m.projectId.toString(),
        projectName: proj.name,
        slug: proj.slug,
        role: m.role,
        membershipId: m._id.toString(),
      });
    }
    byUser.set(m.userId.toString(), arr);
  }
  return NextResponse.json({
    users: users.map((u) => ({
      id: u._id.toString(),
      name: u.name,
      email: u.email,
      globalRole: u.globalRole,
      status: u.status,
      mustChangePassword: u.mustChangePassword,
      lastLoginAt: u.lastLoginAt,
      createdAt: u.createdAt,
      memberships: byUser.get(u._id.toString()) ?? [],
    })),
  });
});

export const POST = withApi(async (req: Request) => {
  const { session } = await requireAdmin();
  const body = await parseBody(req, createUserSchema);

  const existing = await User.findOne({ email: body.email.toLowerCase() });
  if (existing) return jsonError(409, "A user with this email already exists");

  const user = await User.create({
    name: body.name,
    email: body.email.toLowerCase(),
    passwordHash: await bcrypt.hash(body.password, 12),
    globalRole: body.globalRole,
    mustChangePassword: body.mustChangePassword,
    createdBy: new Types.ObjectId(session.id),
  });

  for (const m of body.memberships) {
    await Membership.updateOne(
      { userId: user._id, projectId: new Types.ObjectId(m.projectId) },
      { $set: { role: m.role, addedBy: new Types.ObjectId(session.id) } },
      { upsert: true }
    );
  }

  await logAudit({
    actorId: session.id, actorName: session.name, action: "user.create",
    entity: "user", entityId: user._id.toString(),
    summary: `Created user ${user.name} (${user.email})${body.memberships.length ? ` with ${body.memberships.length} project assignment(s)` : ""}`,
    ip: clientIp(req),
  });
  return NextResponse.json({ id: user._id.toString() }, { status: 201 });
});
