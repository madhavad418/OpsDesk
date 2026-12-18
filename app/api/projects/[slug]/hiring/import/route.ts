import { NextResponse } from "next/server";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, jsonError, clientIp } from "@/lib/api-helpers";
import { Employee, Project } from "@/lib/models";
import { applyHiring, diffHiring, hiringRows, parseHiringSheet } from "@/lib/hiring";
import { logAudit } from "@/lib/audit";

/** Import a hiring sheet (.xlsx / .xls / .csv). `?dryRun=1` only reports what would change — the UI shows that before anything is saved. */
export const POST = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project: ctxProject, user, role } = await requireProjectAccess(slug, "manage:roster");
    const dryRun = new URL(req.url).searchParams.get("dryRun") === "1";

    let form: FormData;
    try { form = await req.formData(); } catch { return jsonError(413, "Upload too large — sheets must be 5 MB or smaller"); }
    const file = form.get("file");
    if (!(file instanceof File)) return jsonError(400, "file is required");
    if (!/\.(xlsx|xls|csv)$/i.test(file.name)) return jsonError(415, "Use an .xlsx, .xls or .csv file");
    if (file.size > 5 * 1024 * 1024) return jsonError(413, "Sheet exceeds 5 MB");

    const project = await Project.findById(ctxProject._id);
    if (!project) return jsonError(404, "Project not found");
    const people = await Employee.find({ projectId: project._id }).select("jobRole cohort status").lean();
    const { scopes, roles, rows } = hiringRows(project, people);

    const parsed = parseHiringSheet(Buffer.from(await file.arrayBuffer()), { scopes, roles });
    const changes = diffHiring(rows, parsed.changes);

    if (dryRun) {
      return NextResponse.json({
        mode: parsed.mode, rowsRead: parsed.rowsRead, changes,
        errors: parsed.errors.slice(0, 50), errorCount: parsed.errors.length,
      });
    }
    if (!changes.length) return jsonError(400, parsed.errors[0] ?? "Nothing to change — the sheet matches what is already saved");

    applyHiring(project, parsed.changes);
    await project.save();
    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name,
      actorRole: role, action: "hiring.import", entity: "project", entityId: project._id.toString(),
      summary: `Imported hiring sheet "${file.name}": ${changes.length} change${changes.length === 1 ? "" : "s"}${parsed.errors.length ? `, ${parsed.errors.length} row(s) skipped` : ""}`,
      ip: clientIp(req),
    });
    return NextResponse.json({ ok: true, applied: changes.length, skipped: parsed.errors.length });
  }
);
