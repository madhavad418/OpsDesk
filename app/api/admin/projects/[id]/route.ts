import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/authz";
import { withApi, parseBody, jsonError, clientIp } from "@/lib/api-helpers";
import { updateProjectSchema } from "@/lib/validators";
import { Project, Employee } from "@/lib/models";
import { logAudit } from "@/lib/audit";

export const dynamic = "force-dynamic";

export const PATCH = withApi(
  async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
    const { session } = await requireAdmin();
    const { id } = await ctx.params;
    const { shiftRenames, ...fields } = await parseBody(req, updateProjectSchema);

    const project = await Project.findById(id);
    if (!project) return jsonError(404, "Project not found");

    if (fields.slug && fields.slug !== project.slug) {
      const exists = await Project.findOne({ slug: fields.slug });
      if (exists) return jsonError(409, "Slug already in use");
    }

    Object.assign(project, fields);
    await project.save();

    // A shift template's time range changed in place — every roster row still
    // showing the old string moves to the new one, so nobody's shift silently
    // goes stale on the roster/timeline views.
    let rosterUpdated = 0;
    if (shiftRenames?.length) {
      for (const { from, to } of shiftRenames) {
        if (from === to) continue;
        const res = await Employee.updateMany(
          { projectId: project._id, shiftTiming: from },
          { $set: { shiftTiming: to } }
        );
        rosterUpdated += res.modifiedCount;
      }
    }

    await logAudit({
      projectId: project._id, actorId: session.id, actorName: session.name,
      action: "project.update", entity: "project", entityId: project._id.toString(),
      summary: `Updated project ${project.name}${fields.status ? ` (status: ${fields.status})` : ""}`
        + (rosterUpdated ? ` — ${rosterUpdated} roster row(s) moved to renamed shift(s)` : ""),
      ip: clientIp(req),
    });
    return NextResponse.json({ ok: true, rosterUpdated });
  }
);
