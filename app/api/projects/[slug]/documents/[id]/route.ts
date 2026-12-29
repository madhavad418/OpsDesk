import { NextResponse } from "next/server";
import { Types } from "mongoose";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, parseBody, jsonError, clientIp } from "@/lib/api-helpers";
import { verifyDocumentSchema, editDocumentSchema } from "@/lib/validators";
import { DocumentModel, Employee } from "@/lib/models";
import { downloadFromGridFS } from "@/lib/gridfs";
import { logAudit } from "@/lib/audit";

/** Private download — requires view:documents on the project, or manage:leave
 *  for the evidence attached to a leave request. */
export const GET = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string; id: string }> }) => {
    const { slug, id } = await ctx.params;
    const { project, user, role, can } = await requireProjectAccess(slug);
    if (!can("view:documents") && !can("manage:leave")) return jsonError(403, "Missing permission: view:documents");

    const doc = await DocumentModel.findOne({ _id: id, projectId: project._id });
    if (!can("view:documents") && doc?.attachedTo !== "leave") return jsonError(403, "Missing permission: view:documents");
    if (!doc) return jsonError(404, "Document not found");

    const buffer = await downloadFromGridFS(doc.gridId as Types.ObjectId);
    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name,
      actorRole: role, action: "document.download", entity: "document",
      entityId: doc._id.toString(),
      summary: `Downloaded "${doc.title}" (${doc.filename})`,
      ip: clientIp(req),
    });
    // Only PDFs and images open in the browser; every other type (.eml, .docx…) downloads.
    const inline = doc.mime === "application/pdf" || doc.mime.startsWith("image/");
    const ascii = doc.filename.replace(/[^\x20-\x7e]|["\\]/g, "_");
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": doc.mime,
        "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(doc.filename)}`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    });
  }
);

/** HR verification decision. */
export const PATCH = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string; id: string }> }) => {
    const { slug, id } = await ctx.params;
    const { project, user, role } = await requireProjectAccess(slug, "manage:documents");
    const body = await parseBody(req, verifyDocumentSchema);

    const doc = await DocumentModel.findOne({ _id: id, projectId: project._id });
    if (!doc) return jsonError(404, "Document not found");

    doc.status = body.action === "verify" ? "verified" : "rejected";
    doc.verifiedBy = new Types.ObjectId(user.id);
    doc.verifiedAt = new Date();
    doc.note = body.note;
    await doc.save();

    const employee = doc.employeeId ? await Employee.findById(doc.employeeId) : null;
    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name,
      actorRole: role, action: `document.${body.action}`, entity: "document",
      entityId: doc._id.toString(),
      summary: `${body.action === "verify" ? "Verified" : "Rejected"} "${doc.title}"${employee ? ` of ${employee.name}` : ""}${body.note ? ` — ${body.note}` : ""}`,
      ip: clientIp(req),
    });
    return NextResponse.json({ ok: true, status: doc.status });
  }
);

/** Edit a document's details — its title and who it is about (the file itself can't change). */
export const PUT = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string; id: string }> }) => {
    const { slug, id } = await ctx.params;
    const { project, user, role } = await requireProjectAccess(slug, "manage:documents");
    const body = await parseBody(req, editDocumentSchema);

    const doc = await DocumentModel.findOne({ _id: id, projectId: project._id });
    if (!doc) return jsonError(404, "Document not found");
    const employee = body.employeeId ? await Employee.findOne({ _id: body.employeeId, projectId: project._id }) : null;
    if (body.employeeId && !employee) return jsonError(404, "Team member not found");

    const before = `"${doc.title}"`;
    doc.title = body.title;
    doc.employeeId = employee?._id;
    await doc.save();

    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name,
      actorRole: role, action: "document.edit", entity: "document",
      entityId: doc._id.toString(),
      summary: `Edited ${before} → "${doc.title}" (${employee ? employee.name : "Company-wide"})`,
      ip: clientIp(req),
    });
    return NextResponse.json({ ok: true });
  }
);

/** Delete (document managers: admins, Program Head, and roles granted
 *  manage:documents such as Ops Lead). The document leaves every list and the
 *  client's view at once, but is kept (deletedAt) with its file for the audit
 *  trail. Evidence for a leave request or compliance check can't be deleted —
 *  it belongs to that decision. */
export const DELETE = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string; id: string }> }) => {
    const { slug, id } = await ctx.params;
    const { project, user, role } = await requireProjectAccess(slug, "manage:documents");

    const doc = await DocumentModel.findOne({ _id: id, projectId: project._id });
    if (!doc) return jsonError(404, "Document not found");
    if (doc.attachedTo === "leave" || doc.attachedTo === "record") {
      return jsonError(409, `This file is evidence for a ${doc.attachedTo === "leave" ? "leave request" : "compliance check"} and can't be deleted`);
    }

    doc.deletedAt = new Date();
    doc.deletedBy = new Types.ObjectId(user.id);
    doc.sharedWithClient = false;
    await doc.save();

    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name,
      actorRole: role, action: "document.delete", entity: "document",
      entityId: doc._id.toString(),
      summary: `Deleted "${doc.title}" (${doc.filename}) — removed from OpsDesk and the client view; file kept in the audit trail`,
      ip: clientIp(req),
    });
    return NextResponse.json({ ok: true });
  }
);
