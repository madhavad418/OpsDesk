import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { Types } from "mongoose";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, jsonError, clientIp } from "@/lib/api-helpers";
import { DocumentModel, Employee, User } from "@/lib/models";
import { uploadToGridFS } from "@/lib/gridfs";
import { MAX_UPLOAD_BYTES, ALLOWED_UPLOAD_MIMES } from "@/lib/constants";
import { logAudit } from "@/lib/audit";
import { resolveRecipients } from "@/lib/client-share";

export const GET = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project } = await requireProjectAccess(slug, "view:documents");
    const url = new URL(req.url);
    const status = url.searchParams.get("status");
    const employeeId = url.searchParams.get("employeeId");

    // Saved Docs / Emails items live on their own page, not in compliance evidence.
    const query: Record<string, unknown> = { projectId: project._id, attachedTo: { $ne: "saved" } };
    if (status && status !== "all") query.status = status;
    if (employeeId) query.employeeId = employeeId;

    const [allDocs, employees, users] = await Promise.all([
      DocumentModel.find(query).sort({ createdAt: -1 }).limit(300).lean(),
      Employee.find({ projectId: project._id }).select("name").lean(),
      User.find().select("name").lean(),
    ]);
    // Approvals asks for ?status=pending: only documents that need their own
    // decision. Evidence attached to a leave request or compliance check is
    // decided with that item (see attachedTo on the model).
    const docs = status === "pending" ? allDocs.filter((d) => !d.attachedTo) : allDocs;

    const empName = new Map(employees.map((e) => [e._id.toString(), e.name]));
    const userName = new Map(users.map((u) => [u._id.toString(), u.name]));

    return NextResponse.json({
      documents: docs.map((d) => ({
        id: d._id.toString(),
        employeeId: d.employeeId?.toString(),
        employeeName: d.employeeId ? (empName.get(d.employeeId.toString()) ?? "Unknown") : "Company-wide",
        controlId: d.controlId?.toString(),
        title: d.title,
        filename: d.filename,
        mime: d.mime,
        size: d.size,
        status: d.status,
        uploadedByName: userName.get(d.uploadedBy.toString()) ?? "—",
        verifiedByName: d.verifiedBy ? userName.get(d.verifiedBy.toString()) : undefined,
        verifiedAt: d.verifiedAt,
        note: d.note,
        createdAt: d.createdAt,
        sharedWithClient: !!d.sharedWithClient,
        // Empty = every client login (see lib/client-share.ts).
        sharedWithUserIds: (d.sharedWithUserIds ?? []).map(String),
        sharedWithNames: (d.sharedWithUserIds ?? []).map((u) => userName.get(u.toString()) ?? "Unknown"),
        attachedTo: d.attachedTo,
        passwordProtected: !!d.shareAccessHash,
      })),
    });
  }
);

/** Management-side upload on behalf of an employee (multipart form). */
export const POST = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project, user, role, can } = await requireProjectAccess(slug);
    if (!can("manage:compliance") && !can("manage:leave")) return jsonError(403, "Missing permission: manage:compliance");

    const form = await req.formData();
    const file = form.get("file");
    const employeeId = String(form.get("employeeId") ?? "");
    const title = String(form.get("title") ?? "").trim();
    const controlId = String(form.get("controlId") ?? "");
    // "Share with the client now": one step instead of upload → verify → share.
    const share = form.get("shareWithClient") === "1";
    const sharePassword = String(form.get("sharePassword") ?? "");

    // Leave managers may upload one thing: the evidence for a person's leave.
    if (!can("manage:compliance") && (form.get("purpose") !== "leave" || !employeeId || controlId || share)) {
      return jsonError(403, "Missing permission: manage:compliance");
    }

    if (!(file instanceof File)) return jsonError(400, "file is required");
    if (!title) return jsonError(400, "title is required");
    if (share && !can("manage:documents")) return jsonError(403, "Only senior managers can share documents with the client");
    if (sharePassword && (sharePassword.length < 4 || sharePassword.length > 100)) {
      return jsonError(400, "Share password must be 4–100 characters");
    }
    if (file.size > MAX_UPLOAD_BYTES) return jsonError(413, "File exceeds 10 MB limit");
    if (!ALLOWED_UPLOAD_MIMES.includes(file.type)) {
      return jsonError(415, "Only PDF, JPG, PNG, WEBP or XLSX files are allowed");
    }
    // Recipients are checked before the file is stored, so a bad pick never leaves an orphan upload.
    let recipients: { ids?: Types.ObjectId[]; names: readonly string[] } | null = null;
    if (share) {
      let picked: unknown;
      try { picked = JSON.parse(String(form.get("shareWith") ?? "[]")); } catch { picked = null; }
      if (!Array.isArray(picked) || !picked.every((x) => typeof x === "string" && /^[a-f0-9]{24}$/i.test(x))) {
        return jsonError(400, "Invalid client selection");
      }
      const r = await resolveRecipients(project._id, picked);
      if ("error" in r) return jsonError(400, r.error!);
      recipients = r;
    }

    // Blank employeeId = a company-wide document, not tied to one person
    // (e.g. a full driver register).
    let employee: { _id: Types.ObjectId; name: string } | null = null;
    if (employeeId) {
      if (!/^[a-f0-9]{24}$/i.test(employeeId)) return jsonError(400, "Invalid employeeId");
      employee = await Employee.findOne({ _id: employeeId, projectId: project._id });
      if (!employee) return jsonError(404, "Employee not found");
    }

    const { gridId, size } = await uploadToGridFS(file, {
      projectId: project._id.toString(),
      employeeId: employee?._id.toString(),
      uploadedBy: user.id,
    });

    const doc = await DocumentModel.create({
      projectId: project._id,
      employeeId: employee?._id,
      controlId: /^[a-f0-9]{24}$/i.test(controlId) ? new Types.ObjectId(controlId) : undefined,
      title,
      filename: file.name,
      mime: file.type,
      size,
      gridId,
      uploadedBy: new Types.ObjectId(user.id),
      // A senior manager sharing their own upload has already checked it, so
      // it never sits in Approvals as "pending".
      ...(share
        ? {
            status: "verified", verifiedBy: new Types.ObjectId(user.id), verifiedAt: new Date(),
            sharedWithClient: true,
            sharedWithUserIds: recipients?.ids,
            shareAccessHash: sharePassword ? bcrypt.hashSync(sharePassword, 10) : undefined,
          }
        : { status: "pending" }),
    });

    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name,
      actorRole: role, action: "document.upload", entity: "document",
      entityId: doc._id.toString(),
      summary: `Uploaded "${title}"${employee ? ` for ${employee.name}` : " (company-wide)"}${share ? ` and shared it with ${recipients?.names.join(", ")}${sharePassword ? " (password protected)" : ""}` : ""}`,
      ip: clientIp(req),
    });
    return NextResponse.json({ id: doc._id.toString() }, { status: 201 });
  }
);
