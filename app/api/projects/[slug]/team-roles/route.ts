import { NextResponse } from "next/server";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, parseBody, jsonError, clientIp } from "@/lib/api-helpers";
import { teamRolesSchema } from "@/lib/validators";
import { Project } from "@/lib/models";
import { logAudit } from "@/lib/audit";

/** What one deployable team is made of — the crew the readiness engine
 *  checks every planned team-shift against. */
export const PATCH = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project: ctxProject, user, role } = await requireProjectAccess(slug, "manage:project");
    const { roles } = await parseBody(req, teamRolesSchema);

    const project = await Project.findById(ctxProject._id);
    if (!project) return jsonError(404, "Project not found");
    project.teamRoles = roles;
    project.markModified("teamRoles");
    await project.save();

    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name, actorRole: role,
      action: "project.team_roles", entity: "project", entityId: project._id.toString(),
      summary: `Team template set to ${roles.map((r) => `${r.count}× ${r.role}`).join(" + ") || "default (1× Driver)"}`,
      ip: clientIp(req),
    });
    return NextResponse.json({ ok: true, roles });
  }
);
