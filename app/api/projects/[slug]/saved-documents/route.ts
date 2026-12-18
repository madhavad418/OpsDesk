import { NextResponse } from "next/server";
import { Types } from "mongoose";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, jsonError, clientIp } from "@/lib/api-helpers";
import { DocumentModel, User } from "@/lib/models";
import { uploadToGridFS } from "@/lib/gridfs";
import { MAX_UPLOAD_BYTES, SAVED_FILE_TYPES, MOM_PREFIX } from "@/lib/constants";
import { parseEmlHeaders } from "@/lib/eml";
import { logAudit } from "@/lib/audit";

const extOf = (name: string) => name.split(".").pop()?.toLowerCase() ?? "";

/** Everything on the Saved Docs / Emails / MOM page: items saved here, plus MOM filed from the Documents tab. */
export const GET = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project } = await requireProjectAccess(slug, "view:documents");

    const [docs, users] = await Promise.all([
      DocumentModel.find({
        projectId: project._id,
        $or: [{ attachedTo: "saved" }, { title: { $regex: `^${MOM_PREFIX}` } }],
      }).sort({ createdAt: -1 }).limit(1000).lean(),
      User.find().select("name").lean(),
    ]);
    const userName = new Map(users.map((u) => [u._id.toString(), u.name]));

    return NextResponse.json({
      items: docs.map((d) => {
        const ext = extOf(d.filename);
        return {
          id: d._id.toString(),
          title: d.title,
          filename: d.filename,
          mime: d.mime,
          size: d.size,
          note: d.note,
          createdAt: d.createdAt,
          uploadedByName: userName.get(d.uploadedBy.toString()) ?? "—",
          category: d.title.startsWith(MOM_PREFIX) ? "mom" : ext === "eml" || ext === "msg" ? "email" : "document",
        };
      }),
    });
  }
);

/** Save a file (multipart). category=mom + momDate files it as that day's MOM; an .eml is titled from its subject. */
export const POST = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project, user, role } = await requireProjectAccess(slug, "manage:compliance");

    // Next cuts request bodies at 10 MB, so an oversize upload fails to parse rather than reaching the size check.
    let form: FormData;
    try { form = await req.formData(); } catch { return jsonError(413, "Upload too large — files must be 10 MB or smaller"); }
    const file = form.get("file");
    if (!(file instanceof File)) return jsonError(400, "file is required");
    const ext = extOf(file.name);
    const mime = SAVED_FILE_TYPES[ext];
    if (!mime) return jsonError(415, `.${ext || "?"} files aren't accepted — allowed: ${Object.keys(SAVED_FILE_TYPES).join(", ")}`);
    if (file.size > MAX_UPLOAD_BYTES) return jsonError(413, "File exceeds 10 MB limit");

    const isMom = form.get("category") === "mom";
    const momDate = String(form.get("momDate") ?? "");
    if (isMom && !/^\d{4}-\d{2}-\d{2}$/.test(momDate)) return jsonError(400, "MOM date is required");

    let title = isMom ? `${MOM_PREFIX}${momDate}` : String(form.get("title") ?? "").trim();
    let note = String(form.get("note") ?? "").trim();
    if (ext === "eml") {
      const h = parseEmlHeaders(Buffer.from(await file.arrayBuffer()));
      if (!title) title = h.subject?.trim() || "";
      const headers = [h.from && `From: ${h.from}`, h.to && `To: ${h.to}`, h.date && `Date: ${h.date}`].filter(Boolean).join(" · ");
      note = [note, headers].filter(Boolean).join(" — ");
    }
    if (!title) title = file.name;

    const { gridId, size } = await uploadToGridFS(file, { projectId: project._id.toString(), uploadedBy: user.id });
    const uid = new Types.ObjectId(user.id);
    // Nothing here awaits sign-off, so it is created settled: never a pending item in Approvals or the alerts.
    const doc = await DocumentModel.create({
      projectId: project._id, title, filename: file.name, mime, size, gridId,
      note: note || undefined,
      status: "verified", verifiedBy: uid, verifiedAt: new Date(), uploadedBy: uid,
      ...(isMom ? {} : { attachedTo: "saved" as const }),
    });

    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name,
      actorRole: role, action: "document.save", entity: "document",
      entityId: doc._id.toString(),
      summary: `Saved ${isMom ? "MOM" : ext === "eml" || ext === "msg" ? "email" : "document"} "${title}" (${file.name})`,
      ip: clientIp(req),
    });
    return NextResponse.json({ id: doc._id.toString() }, { status: 201 });
  }
);
