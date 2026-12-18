import { NextResponse } from "next/server";
import { Types } from "mongoose";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, parseBody, jsonError, clientIp } from "@/lib/api-helpers";
import { bulkShiftSchema } from "@/lib/validators";
import { Employee } from "@/lib/models";
import { logAudit } from "@/lib/audit";

/** Set the shift on many people at once — the roster's answer to editing 40
 *  drivers one dialog at a time. One bulkWrite and one audit entry, so a
 *  re-shuffle reads as a single event in the log rather than 40 unrelated
 *  edits. An empty `shiftTiming` clears the shift instead of setting one. */
export const PATCH = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project, user, role } = await requireProjectAccess(slug, "manage:roster");
    const { employeeIds, shiftTiming } = await parseBody(req, bulkShiftSchema);

    const ids = employeeIds.map((id) => new Types.ObjectId(id));
    // Scoped to this project so an id from another project can't be written
    // through this route.
    const targets = await Employee.find({ projectId: project._id, _id: { $in: ids } })
      .select("name shiftTiming");
    if (!targets.length) return jsonError(404, "None of those team members are on this roster");

    const clearing = !shiftTiming;
    const result = await Employee.updateMany(
      { projectId: project._id, _id: { $in: targets.map((t) => t._id) } },
      clearing ? { $unset: { shiftTiming: "" } } : { $set: { shiftTiming } }
    );

    const names = targets.slice(0, 5).map((t) => t.name).join(", ");
    const more = targets.length > 5 ? ` +${targets.length - 5} more` : "";
    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name,
      actorRole: role, action: "employee.bulk_shift", entity: "employee",
      summary: clearing
        ? `Cleared the shift for ${targets.length} team member(s): ${names}${more}`
        : `Set shift ${shiftTiming} for ${targets.length} team member(s): ${names}${more}`,
      ip: clientIp(req),
    });

    return NextResponse.json({
      ok: true,
      matched: targets.length,
      updated: result.modifiedCount,
      shiftTiming: clearing ? null : shiftTiming,
    });
  }
);
