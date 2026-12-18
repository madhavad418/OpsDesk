import { NextResponse } from "next/server";
import { Types } from "mongoose";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, parseBody, jsonError, clientIp } from "@/lib/api-helpers";
import { updateVehicleSchema } from "@/lib/validators";
import { Vehicle } from "@/lib/models";
import { logAudit } from "@/lib/audit";

export const PATCH = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string; id: string }> }) => {
    const { slug, id } = await ctx.params;
    const { project, user, role } = await requireProjectAccess(slug, "manage:roster");
    const body = await parseBody(req, updateVehicleSchema);

    const vehicle = await Vehicle.findOne({ _id: id, projectId: project._id });
    if (!vehicle) return jsonError(404, "Vehicle not found");

    if (body.code && body.code.trim() !== vehicle.code) {
      const clash = await Vehicle.findOne({ projectId: project._id, code: body.code.trim() });
      if (clash) return jsonError(409, `${body.code} already exists in this fleet`);
    }

    const wasStatus = vehicle.status;
    Object.assign(vehicle, {
      ...body,
      code: body.code?.trim() ?? vehicle.code,
      // null explicitly unassigns; undefined leaves the driver alone.
      assignedTo: body.assignedTo === null
        ? undefined
        : body.assignedTo
          ? new Types.ObjectId(body.assignedTo)
          : vehicle.assignedTo,
    });
    if (body.status && body.status !== wasStatus) {
      // Only start the clock on a NEW fault — editing the note of a car that
      // has been down for a week must not reset "down since".
      vehicle.issueSince = body.status === "operational" ? undefined : new Date();
      if (body.status === "operational") vehicle.issue = undefined;
    }
    await vehicle.save();

    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name, actorRole: role,
      action: "vehicle.update", entity: "employee", entityId: id,
      summary: body.status && body.status !== wasStatus
        ? `${vehicle.code}: ${wasStatus.replace(/_/g, " ")} → ${body.status.replace(/_/g, " ")}${body.issue ? ` (${body.issue})` : ""}`
        : `Updated vehicle ${vehicle.code}`,
      ip: clientIp(req),
    });
    return NextResponse.json({ ok: true });
  }
);
