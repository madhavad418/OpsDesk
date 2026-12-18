import { NextResponse } from "next/server";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, parseBody, jsonError, clientIp } from "@/lib/api-helpers";
import { rosterCellsSchema } from "@/lib/validators";
import { Employee } from "@/lib/models";
import { saveRosterCells, type CellEdit } from "@/lib/roster-store";
import { logAudit } from "@/lib/audit";

/** Manual grid edits: one person, one day at a time (the UI sends one, a bulk
 *  paste may send many). Days not belonging to this project are rejected. */
export const PATCH = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project, user, role } = await requireProjectAccess(slug, "manage:roster");
    const body = await parseBody(req, rosterCellsSchema);

    const ids = [...new Set(body.edits.map((e) => e.employeeId))];
    const found = await Employee.find({ projectId: project._id, _id: { $in: ids } }).select("_id").lean();
    if (found.length !== ids.length) return jsonError(400, "One or more people are not on this project");

    const result = await saveRosterCells(project, body.edits as CellEdit[], { id: user.id });
    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name, actorRole: role,
      action: "roster.cells", entity: "project", entityId: project._id.toString(),
      summary: `Edited the shift roster: ${result.updated} day(s) saved${result.deleted ? `, ${result.deleted} cleared` : ""}`,
      meta: { edits: body.edits.length, ...result },
      ip: clientIp(req),
    });
    return NextResponse.json({ ok: true, ...result });
  }
);
