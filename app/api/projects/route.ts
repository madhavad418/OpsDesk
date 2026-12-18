import { NextResponse } from "next/server";
import { Types } from "mongoose";
import { requireUser } from "@/lib/authz";
import { withApi } from "@/lib/api-helpers";
import { Membership, Project, Employee } from "@/lib/models";

/** Projects visible to the signed-in user (management memberships or all for admin). */
export const GET = withApi(async () => {
  const { session } = await requireUser();

  let projects;
  let roleBySlug = new Map<string, string>();
  if (session.globalRole === "ADMIN") {
    projects = await Project.find({ status: "active" }).sort({ createdAt: 1 });
    roleBySlug = new Map(projects.map((p) => [p.slug, "ADMIN"]));
  } else {
    const memberships = await Membership.find({
      userId: new Types.ObjectId(session.id),
      role: { $ne: "DRIVER" },
    });
    projects = await Project.find({
      _id: { $in: memberships.map((m) => m.projectId) },
      status: "active",
    }).sort({ createdAt: 1 });
    const roleByProject = new Map(memberships.map((m) => [m.projectId.toString(), m.role]));
    roleBySlug = new Map(projects.map((p) => [p.slug, roleByProject.get(p._id.toString()) ?? ""]));
  }

  const result = [];
  for (const p of projects) {
    const headcount = await Employee.countDocuments({ projectId: p._id, status: "active" });
    result.push({
      id: p._id.toString(), name: p.name, slug: p.slug, client: p.client,
      country: p.country, city: p.city, description: p.description,
      role: roleBySlug.get(p.slug), headcount,
    });
  }
  return NextResponse.json({ projects: result });
});
