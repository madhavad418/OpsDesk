import { NextResponse } from "next/server";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, parseBody, clientIp, jsonError } from "@/lib/api-helpers";
import { complianceAuditSettingsSchema } from "@/lib/validators";
import { Project } from "@/lib/models";
import { logAudit } from "@/lib/audit";

/** Enable/configure the weekly internal-control sweep. Same permission as
 *  creating/editing compliance controls — this is program configuration,
 *  not a day-to-day record action. */
export const PATCH = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project: projectCtx, user, role } = await requireProjectAccess(slug, "manage:controls");
    const body = await parseBody(req, complianceAuditSettingsSchema);

    const project = await Project.findById(projectCtx._id);
    if (!project) return jsonError(404, "Project not found");
    project.complianceAudit = body;
    await project.save();

    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name,
      actorRole: role, action: "compliance_audit.settings", entity: "project",
      entityId: project._id.toString(),
      summary: body.enabled
        ? `Internal control tests enabled — ${body.percent}% weekly`
        : "Internal control tests disabled",
      ip: clientIp(req),
    });
    return NextResponse.json({ ok: true, config: body });
  }
);
