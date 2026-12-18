import { NextResponse } from "next/server";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, parseBody, clientIp } from "@/lib/api-helpers";
import { rosterChangeRequestSchema } from "@/lib/validators";
import { Project } from "@/lib/models";
import { loadRosterContext, generateRosterPlan } from "@/lib/roster-store";
import { addDays, mondayOf } from "@/lib/roster-plan";
import { AiAnalystError } from "@/lib/ai-analyst";
import { interpretRosterChanges, applyRosterChanges, type AiRosterContext } from "@/lib/roster-ai";
import { logAudit } from "@/lib/audit";

/** Plain-English change request → standing pins/overrides → minimal repair.
 *  The AI is given only this project's people, groups and shifts; every id,
 *  shift and date it returns is re-validated before anything is saved. */
export const POST = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project, user, role } = await requireProjectAccess(slug, "manage:roster");
    const body = await parseBody(req, rosterChangeRequestSchema);

    const from = mondayOf(body.from);
    const to = addDays(from, body.weeks * 7 - 1);
    const view = await loadRosterContext(project, from, to);
    const aiCtx: AiRosterContext = {
      from, to,
      groups: view.groups.map((g) => ({
        key: g.key, shifts: g.shifts, rideAlong: g.rideAlong,
        people: g.people.map((p) => ({
          id: p.id, name: p.name, relief: p.relief,
          ...(p.currentShift ? { currentShift: p.currentShift } : {}),
        })),
      })),
    };

    let interpretation;
    try {
      interpretation = await interpretRosterChanges(body.text, aiCtx);
    } catch (err) {
      if (err instanceof AiAnalystError) {
        return NextResponse.json(
          { error: `Couldn't read the change request: ${err.message}`, understood: "", changes: [], unsupported: [] },
          { status: err.status }
        );
      }
      throw err;
    }

    const applied = await applyRosterChanges(project, interpretation.changes, user.name);
    const fresh = (await Project.findById(project._id)) ?? project;
    const results = [];
    for (const key of applied.groups) {
      if (!view.groups.some((g) => g.key === key)) continue;
      results.push(await generateRosterPlan(fresh, key, from, body.weeks, "repair", { id: user.id }));
    }

    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name, actorRole: role,
      action: "roster.change_request", entity: "project", entityId: project._id.toString(),
      summary: `AI roster change: "${body.text.slice(0, 200)}" — ${applied.applied.length} change(s) applied${interpretation.unsupported.length ? `, ${interpretation.unsupported.length} unsupported` : ""}`,
      meta: {
        understood: interpretation.understood,
        applied: applied.applied.map((c) => c.label),
        unsupported: interpretation.unsupported,
        from, weeks: body.weeks,
      },
      ip: clientIp(req),
    });

    return NextResponse.json({
      ok: true,
      understood: interpretation.understood,
      changes: interpretation.changes,
      applied: applied.applied,
      unsupported: interpretation.unsupported,
      results,
    });
  }
);
