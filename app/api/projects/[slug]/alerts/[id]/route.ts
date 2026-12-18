import { NextResponse } from "next/server";
import { Types } from "mongoose";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, parseBody, clientIp } from "@/lib/api-helpers";
import { alertStatusSchema } from "@/lib/validators";
import { AlertState } from "@/lib/models";
import { logAudit } from "@/lib/audit";

/** Lifecycle of one dashboard alert (wireframe: Open / Planned / In progress /
 *  Done). The alert itself is the audit entry `id`; this only records where
 *  the team is with it. */
export const PATCH = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string; id: string }> }) => {
    const { slug, id } = await ctx.params;
    const { project, user, role } = await requireProjectAccess(slug, "manage:roster");
    const { status, note } = await parseBody(req, alertStatusSchema);

    await AlertState.updateOne(
      { projectId: project._id, alertId: new Types.ObjectId(id) },
      { $set: { status, note: note ?? "", updatedBy: new Types.ObjectId(user.id), updatedAt: new Date() } },
      { upsert: true }
    );
    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name, actorRole: role,
      action: "alert.status", entity: "alert", entityId: id,
      summary: `Alert marked ${status.replace("_", " ")}${note ? ` — ${note}` : ""}`,
      ip: clientIp(req),
    });
    return NextResponse.json({ ok: true, status });
  }
);
