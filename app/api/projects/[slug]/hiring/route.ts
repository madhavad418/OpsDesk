import { NextResponse } from "next/server";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, parseBody, jsonError, clientIp } from "@/lib/api-helpers";
import { hiringNumbersSchema } from "@/lib/validators";
import { DocumentModel, Employee, Project, User } from "@/lib/models";
import { HIRING_PREFIX } from "@/lib/constants";
import { applyHiring, hiringRows, type ParsedChange } from "@/lib/hiring";
import { logAudit } from "@/lib/audit";

/** Hiring numbers for every scope × role, the published reports, and what this caller may do. */
export const GET = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project, can } = await requireProjectAccess(slug, "view:roster");

    const canDocs = can("view:documents");
    const [people, docs, users] = await Promise.all([
      Employee.find({ projectId: project._id }).select("jobRole cohort status").lean(),
      canDocs
        ? DocumentModel.find({ projectId: project._id, title: { $regex: `^${HIRING_PREFIX}` } }).sort({ createdAt: -1 }).limit(50).lean()
        : Promise.resolve([]),
      User.find().select("name").lean(),
    ]);
    const userName = new Map(users.map((u) => [u._id.toString(), u.name]));

    return NextResponse.json({
      ...hiringRows(project, people),
      reports: docs.map((d) => ({
        id: d._id.toString(), title: d.title, note: d.note, filename: d.filename,
        sharedWithClient: !!d.sharedWithClient, createdAt: d.createdAt,
        uploadedByName: userName.get(d.uploadedBy.toString()) ?? "—",
      })),
      can: { manage: can("manage:roster"), share: can("manage:documents"), export: can("export:data"), docs: canDocs },
    });
  }
);

/** Saves typed numbers for one scope. Only the roles sent are changed; 0 clears one. */
export const PATCH = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project: ctxProject, user, role } = await requireProjectAccess(slug, "manage:roster");
    const body = await parseBody(req, hiringNumbersSchema);

    const project = await Project.findById(ctxProject._id);
    if (!project) return jsonError(404, "Project not found");
    const people = await Employee.find({ projectId: project._id }).select("jobRole cohort status").lean();
    if (!hiringRows(project, people).scopes.includes(body.scope)) return jsonError(400, `Unknown cohort "${body.scope}"`);

    const roles = new Set([...Object.keys(body.demand ?? {}), ...Object.keys(body.pipeline ?? {})]);
    const changes: ParsedChange[] = [...roles].map((r) => ({ scope: body.scope, role: r, demand: body.demand?.[r], pipeline: body.pipeline?.[r] }));
    applyHiring(project, changes);
    await project.save();

    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name,
      actorRole: role, action: "hiring.update", entity: "project", entityId: project._id.toString(),
      summary: `Hiring numbers for ${body.scope}: ${changes.map((c) =>
        `${c.role}${c.demand !== undefined ? ` demand ${c.demand}` : ""}${c.pipeline !== undefined ? ` pipeline ${c.pipeline}` : ""}`).join(", ")}`,
      ip: clientIp(req),
    });
    return NextResponse.json({ ok: true });
  }
);
