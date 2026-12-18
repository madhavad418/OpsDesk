import { NextResponse } from "next/server";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, parseBody, jsonError, clientIp } from "@/lib/api-helpers";
import { surpriseDrawSchema } from "@/lib/validators";
import { ComplianceControl, SurpriseDraw, type IComplianceControl, type ISurpriseDraw } from "@/lib/models";
import {
  surpriseConfig, runSurpriseDraw, drawRows, nextRunOn, SurpriseError,
} from "@/lib/surprise";
import { logAudit } from "@/lib/audit";

/** Latest round for one control, plus who still owes a result. */
async function serialize(control: IComplianceControl, draw: ISurpriseDraw | null) {
  const cfg = surpriseConfig(control);
  const rows = draw ? await drawRows(draw) : [];
  const counts = { pending: 0, submitted: 0, cleared: 0, failed: 0 };
  for (const r of rows) counts[r.status]++;
  return {
    id: control._id.toString(),
    name: control.name,
    key: control.key,
    config: cfg,
    nextDueOn: nextRunOn(draw, cfg),
    draw: draw
      ? {
          id: draw._id.toString(),
          drawnOn: draw.drawnOn,
          dueBy: draw.dueBy,
          poolSize: draw.poolSize,
          automatic: !draw.drawnBy,
          eligibleCount: draw.eligibleCount ?? 0,
          rows,
          counts,
        }
      : null,
  };
}

async function latestDraws(controls: IComplianceControl[]) {
  return Promise.all(
    controls.map(async (c) =>
      serialize(c, await SurpriseDraw.findOne({ controlId: c._id }).sort({ drawnAt: -1 }))
    )
  );
}

export const GET = withApi(
  async (_req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project } = await requireProjectAccess(slug, "view:compliance");
    const controls = await ComplianceControl.find({ projectId: project._id, active: true }).sort({ createdAt: 1 });
    const enabled = controls.filter((c) => surpriseConfig(c).enabled);
    return NextResponse.json({ controls: await latestDraws(enabled) });
  }
);

/** Draw a round now, without waiting for the daily sweep. Same permission as
 *  recording a check — this creates work for people, so it is not a view. */
export const POST = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project, user, role } = await requireProjectAccess(slug, "manage:compliance");
    const { controlId } = await parseBody(req, surpriseDrawSchema);

    const control = await ComplianceControl.findOne({ _id: controlId, projectId: project._id, active: true });
    if (!control) return jsonError(404, "Control not found");
    if (!surpriseConfig(control).enabled) {
      return jsonError(400, `Random testing is switched off for ${control.name}`);
    }

    let draw;
    try {
      draw = await runSurpriseDraw(control, { force: true, drawnBy: user.id });
    } catch (err) {
      if (err instanceof SurpriseError) return jsonError(409, err.message);
      throw err;
    }
    if (!draw) return jsonError(409, "Nothing to draw for this control");

    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name,
      actorRole: role, action: "surprise.draw", entity: "control",
      entityId: control._id.toString(),
      summary: `Drew ${draw.employeeIds.length} of ${draw.poolSize} for a random ${control.name}, due ${draw.dueBy}`,
      ip: clientIp(req),
    });
    return NextResponse.json(await serialize(control, draw), { status: 201 });
  }
);
