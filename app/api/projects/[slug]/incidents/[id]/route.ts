import { NextResponse } from "next/server";
import { Types } from "mongoose";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, parseBody, jsonError, clientIp } from "@/lib/api-helpers";
import { updateIncidentSchema } from "@/lib/validators";
import { Incident } from "@/lib/models";
import { logAudit } from "@/lib/audit";

export const PATCH = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string; id: string }> }) => {
    const { slug, id } = await ctx.params;
    const { project, user, role } = await requireProjectAccess(slug, "manage:roster");
    const body = await parseBody(req, updateIncidentSchema);

    const incident = await Incident.findOne({ _id: id, projectId: project._id });
    if (!incident) return jsonError(404, "Incident not found");

    const was = incident.status;
    Object.assign(incident, {
      ...body,
      vehicleId: body.vehicleId === null ? undefined : body.vehicleId ? new Types.ObjectId(body.vehicleId) : incident.vehicleId,
      employeeId: body.employeeId === null ? undefined : body.employeeId ? new Types.ObjectId(body.employeeId) : incident.employeeId,
    });
    if (body.status && body.status !== was) {
      incident.closedAt = body.status === "closed" ? new Date() : undefined;
    }
    await incident.save();

    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name, actorRole: role,
      action: "incident.update", entity: "project", entityId: id,
      summary: body.status && body.status !== was
        ? `Incident "${incident.title}": ${was} → ${body.status}`
        : `Updated incident "${incident.title}"`,
      ip: clientIp(req),
    });
    return NextResponse.json({ ok: true });
  }
);
