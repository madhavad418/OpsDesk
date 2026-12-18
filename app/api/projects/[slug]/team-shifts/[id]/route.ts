import { NextResponse } from "next/server";
import { Types } from "mongoose";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, parseBody, jsonError, clientIp } from "@/lib/api-helpers";
import { updateTeamShiftSchema } from "@/lib/validators";
import { TeamShift } from "@/lib/models";
import { logAudit } from "@/lib/audit";

export const PATCH = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string; id: string }> }) => {
    const { slug, id } = await ctx.params;
    const { project, user, role } = await requireProjectAccess(slug, "manage:roster");
    const body = await parseBody(req, updateTeamShiftSchema);

    const ts = await TeamShift.findOne({ _id: id, projectId: project._id });
    if (!ts) return jsonError(404, "Team-shift not found");

    const nextStatus = body.completionStatus ?? ts.completionStatus;
    const nextPlannedHours = body.plannedHours ?? ts.plannedHours;
    const nextDelivered = body.deliveredHours ?? ts.deliveredHours;
    const nextReason = body.lostReason ?? ts.lostReason;
    // Lost capacity cannot close without a controlled root cause — the
    // lost-hours panel is only as good as this rule.
    const short = nextStatus === "cancelled" || (nextStatus === "completed" && nextDelivered !== undefined && nextDelivered < nextPlannedHours);
    if (short && !nextReason) {
      return jsonError(400, "Cancelled or short shifts need a reason code (employee absence, vehicle maintenance, client issue, training, other)");
    }

    const was = ts.completionStatus;
    Object.assign(ts, {
      ...body,
      vehicleId: body.vehicleId === null ? undefined : body.vehicleId ? new Types.ObjectId(body.vehicleId) : ts.vehicleId,
      crew: body.crew ? body.crew.map((c) => ({ employeeId: new Types.ObjectId(c.employeeId), role: c.role })) : ts.crew,
      deliveredHours: nextStatus === "completed" ? (nextDelivered ?? nextPlannedHours) : nextStatus === "cancelled" ? 0 : nextDelivered,
    });
    await ts.save();

    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name, actorRole: role,
      action: "team_shift.update", entity: "project", entityId: id,
      summary: nextStatus !== was
        ? `${ts.code} on ${ts.date}: ${was} → ${nextStatus}${nextReason && short ? ` (${nextReason.replace(/_/g, " ")})` : ""}`
        : `Updated ${ts.code} on ${ts.date}`,
      ip: clientIp(req),
    });
    return NextResponse.json({ ok: true });
  }
);
