import { NextResponse } from "next/server";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, parseBody, jsonError, clientIp } from "@/lib/api-helpers";
import { updateControlSchema } from "@/lib/validators";
import { ComplianceControl } from "@/lib/models";
import { logAudit } from "@/lib/audit";

export const PATCH = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string; id: string }> }) => {
    const { slug, id } = await ctx.params;
    const { project, user, role } = await requireProjectAccess(slug, "manage:controls");
    const body = await parseBody(req, updateControlSchema);

    const control = await ComplianceControl.findOne({ _id: id, projectId: project._id });
    if (!control) return jsonError(404, "Control not found");

    if (body.key && body.key !== control.key) {
      const dup = await ComplianceControl.findOne({ projectId: project._id, key: body.key });
      if (dup) return jsonError(409, "Control key already in use");
    }

    Object.assign(control, body);
    await control.save();

    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name,
      actorRole: role, action: "control.update", entity: "control",
      entityId: control._id.toString(),
      summary: `Updated control ${control.name}${body.active === false ? " (deactivated)" : ""}`,
      ip: clientIp(req),
    });
    return NextResponse.json({ ok: true });
  }
);
