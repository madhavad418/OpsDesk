import { NextResponse } from "next/server";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, parseBody, clientIp } from "@/lib/api-helpers";
import { rosterGenerateSchema } from "@/lib/validators";
import { generateAllGroups, generateRosterPlan } from "@/lib/roster-store";
import { logAudit } from "@/lib/audit";

/** Build a group's plan from scratch, or repair the current one with the
 *  smallest possible number of changes. No group → every group, drivers first
 *  so the ride-along cap reads a fresh driver plan. */
export const POST = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project, user, role } = await requireProjectAccess(slug, "manage:roster");
    const body = await parseBody(req, rosterGenerateSchema);
    const actor = { id: user.id };

    const results = body.group
      ? [await generateRosterPlan(project, body.group, body.from, body.weeks, body.mode, actor)]
      : await generateAllGroups(project, body.from, body.weeks, body.mode, actor);

    const updated = results.reduce((n, r) => n + r.updated, 0);
    const filled = results.reduce((n, r) => n + r.filled, 0);
    const needed = results.reduce((n, r) => n + r.needed, 0);
    const issues = results.reduce((n, r) => n + r.issues.length, 0);
    const scope = body.group ? `"${body.group}"` : `${results.length} groups`;

    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name, actorRole: role,
      action: body.mode === "fresh" ? "roster.generate" : "roster.repair",
      entity: "project", entityId: project._id.toString(),
      summary: `${body.mode === "fresh" ? "Generated" : "Repaired"} the shift plan for ${scope}, ${body.from} +${body.weeks}w: ${updated} person-days, ${filled}/${needed} slots filled, ${issues} rule break(s)`,
      meta: { from: body.from, weeks: body.weeks, mode: body.mode, group: body.group, updated, filled, needed, issues },
      ip: clientIp(req),
    });

    return NextResponse.json({ ok: true, results, updated, filled, needed, issues });
  }
);
