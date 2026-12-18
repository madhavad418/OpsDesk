import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, parseBody, jsonError, clientIp } from "@/lib/api-helpers";
import { shareDocumentSchema } from "@/lib/validators";
import { DocumentModel } from "@/lib/models";
import { logAudit } from "@/lib/audit";
import { resolveRecipients } from "@/lib/client-share";

/** Senior manager toggles client visibility and sets/resets/removes the
 *  optional access password. Same permission as final verification. */
export const PATCH = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string; id: string }> }) => {
    const { slug, id } = await ctx.params;
    const { project, user, role } = await requireProjectAccess(slug, "manage:documents");
    const body = await parseBody(req, shareDocumentSchema);

    const doc = await DocumentModel.findOne({ _id: id, projectId: project._id });
    if (!doc) return jsonError(404, "Document not found");

    let names: readonly string[] | null = null;
    // Turning sharing on always names recipients; only an already-shared file may omit them (e.g. a password reset).
    if (body.shared && (body.userIds || !doc.sharedWithClient)) {
      const r = await resolveRecipients(project._id, body.userIds ?? []);
      if ("error" in r) return jsonError(400, r.error!);
      doc.sharedWithUserIds = r.ids;
      names = r.names;
    }
    // Un-sharing forgets the recipients, so a later re-share can't silently reuse them.
    if (!body.shared) doc.sharedWithUserIds = undefined;
    doc.sharedWithClient = body.shared;
    if (body.password === null) doc.shareAccessHash = undefined;
    else if (body.password) doc.shareAccessHash = bcrypt.hashSync(body.password, 10);
    await doc.save();

    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name,
      actorRole: role, action: "document.share", entity: "document",
      entityId: doc._id.toString(),
      summary: `${body.shared ? "Shared" : "Unshared"} "${doc.title}" with ${names ? names.join(", ") : "client"}${body.password ? " (password reset)" : ""}`,
      ip: clientIp(req),
    });
    return NextResponse.json({
      ok: true,
      sharedWithClient: doc.sharedWithClient,
      passwordProtected: !!doc.shareAccessHash,
    });
  }
);
