import { NextResponse } from "next/server";
import { Types } from "mongoose";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, parseBody, jsonError, clientIp } from "@/lib/api-helpers";
import { controlSchema } from "@/lib/validators";
import { ComplianceControl } from "@/lib/models";
import { logAudit } from "@/lib/audit";

export const POST = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project, user, role } = await requireProjectAccess(slug, "manage:controls");
    const body = await parseBody(req, controlSchema);

    const exists = await ComplianceControl.findOne({ projectId: project._id, key: body.key });
    if (exists) return jsonError(409, `Control key ${body.key} already exists`);

    const control = await ComplianceControl.create({
      ...body,
      projectId: project._id,
      createdBy: new Types.ObjectId(user.id),
    });

    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name,
      actorRole: role, action: "control.create", entity: "control",
      entityId: control._id.toString(),
      summary: `Created compliance control ${control.name} (every ${control.frequencyDays} days)`,
      ip: clientIp(req),
    });
    return NextResponse.json({ id: control._id.toString() }, { status: 201 });
  }
);
