import { NextResponse } from "next/server";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, parseBody, jsonError, clientIp } from "@/lib/api-helpers";
import { roleTargetsSchema } from "@/lib/validators";
import { Project } from "@/lib/models";
import { logAudit } from "@/lib/audit";

/** Demand (target headcount) per job role — what the roster is measured
 *  against. Written project-wide, or for one cohort when `cohort` is given.
 *  A role set to 0 is dropped rather than stored, so "no demand" and
 *  "demand of zero" don't end up meaning different things. */
export const PATCH = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project: ctxProject, user, role } = await requireProjectAccess(slug, "manage:roster");
    const { targets, cohort } = await parseBody(req, roleTargetsSchema);

    const project = await Project.findById(ctxProject._id);
    if (!project) return jsonError(404, "Project not found");

    const cleaned = Object.fromEntries(Object.entries(targets).filter(([, n]) => n > 0));
    let before: Record<string, number>;
    if (cohort) {
      const all = { ...(project.cohortTargets ?? {}) };
      before = all[cohort] ?? {};
      // A cohort with no demand left is dropped entirely rather than stored
      // as an empty object, so "no demand set" has one representation.
      if (Object.keys(cleaned).length) all[cohort] = cleaned;
      else delete all[cohort];
      project.cohortTargets = all;
      project.markModified("cohortTargets");
    } else {
      before = project.roleTargets ?? {};
      project.roleTargets = cleaned;
      project.markModified("roleTargets");
    }
    await project.save();

    const changed = Object.keys({ ...before, ...cleaned }).filter(
      (k) => (before[k] ?? 0) !== (cleaned[k] ?? 0)
    );
    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name,
      actorRole: role, action: "project.role_targets", entity: "project",
      entityId: project._id.toString(),
      summary: changed.length
        ? `Set demand for ${cohort ?? "all cohorts"}: ${changed.map((k) => `${k} ${cleaned[k] ?? 0}`).join(", ")}`
        : `Updated demand for ${cohort ?? "all cohorts"}`,
      ip: clientIp(req),
    });
    return NextResponse.json({
      ok: true, targets: project.roleTargets ?? {}, cohortTargets: project.cohortTargets ?? {},
    });
  }
);
