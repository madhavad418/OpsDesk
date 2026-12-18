import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/authz";
import { withApi } from "@/lib/api-helpers";
import { Membership, User, Project } from "@/lib/models";

/** Cross-project view of who has which role where — the "who" half of RBAC,
 *  complementing the static role→permission matrix. Role changes are made
 *  from each project's Settings → Members (reuses that existing endpoint);
 *  this page is the consolidated read surface for auditing assignments. */
export const GET = withApi(async () => {
  await requireAdmin();
  const [memberships, users, projects] = await Promise.all([
    Membership.find().sort({ createdAt: -1 }).lean(),
    User.find().select("name email status globalRole").lean(),
    Project.find().select("name slug status").lean(),
  ]);
  const userById = new Map(users.map((u) => [u._id.toString(), u]));
  const projectById = new Map(projects.map((p) => [p._id.toString(), p]));

  return NextResponse.json({
    memberships: memberships
      .map((m) => {
        const user = userById.get(m.userId.toString());
        const project = projectById.get(m.projectId.toString());
        if (!user || !project) return null;
        return {
          id: m._id.toString(),
          userId: m.userId.toString(),
          userName: user.name,
          userEmail: user.email,
          userStatus: user.status,
          projectId: m.projectId.toString(),
          projectName: project.name,
          projectSlug: project.slug,
          projectStatus: project.status,
          role: m.role,
        };
      })
      .filter((m): m is NonNullable<typeof m> => m !== null),
    admins: users
      .filter((u) => u.globalRole === "ADMIN")
      .map((u) => ({ id: u._id.toString(), name: u.name, email: u.email, status: u.status })),
  });
});
