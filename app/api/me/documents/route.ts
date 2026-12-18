import { NextResponse } from "next/server";
import { requireSelf } from "@/lib/driver-auth";
import { Types } from "mongoose";
import { withApi, jsonError, clientIp } from "@/lib/api-helpers";
import { DocumentModel, ComplianceControl } from "@/lib/models";
import { uploadToGridFS } from "@/lib/gridfs";
import { MAX_UPLOAD_BYTES, ALLOWED_UPLOAD_MIMES } from "@/lib/constants";
import { logAudit } from "@/lib/audit";

/** Driver uploads their own evidence document (multipart form).
 *  employeeId must be one of the caller's OWN employee records. */
export const POST = withApi(async (req: Request) => {
  const form = await req.formData();
  const file = form.get("file");
  const employeeId = String(form.get("employeeId") ?? "");
  const title = String(form.get("title") ?? "").trim();
  const controlId = String(form.get("controlId") ?? "");

  if (!/^[a-f0-9]{24}$/i.test(employeeId)) return jsonError(400, "employeeId is required");
  const { user, employee } = await requireSelf(employeeId);

  if (!(file instanceof File)) return jsonError(400, "file is required");
  if (!title) return jsonError(400, "title is required");
  if (file.size > MAX_UPLOAD_BYTES) return jsonError(413, "File exceeds 10 MB limit");
  if (!ALLOWED_UPLOAD_MIMES.includes(file.type)) {
    return jsonError(415, "Only PDF, JPG, PNG or WEBP files are allowed");
  }

  let control: Types.ObjectId | undefined;
  if (/^[a-f0-9]{24}$/i.test(controlId)) {
    const c = await ComplianceControl.findOne({
      _id: controlId,
      projectId: employee.projectId,
    });
    if (c) control = c._id;
  }

  const { gridId, size } = await uploadToGridFS(file, {
    projectId: employee.projectId.toString(),
    employeeId,
    uploadedBy: user.id,
    selfUpload: true,
  });

  const doc = await DocumentModel.create({
    projectId: employee.projectId,
    employeeId: employee._id,
    controlId: control,
    title,
    filename: file.name,
    mime: file.type,
    size,
    gridId,
    status: "pending",
    uploadedBy: new Types.ObjectId(user.id),
  });

  await logAudit({
    projectId: employee.projectId, actorId: user.id, actorName: user.name,
    actorRole: "DRIVER", action: "document.upload", entity: "document",
    entityId: doc._id.toString(),
    summary: `${employee.name} uploaded "${title}" for HR verification`,
    ip: clientIp(req),
  });
  return NextResponse.json({ id: doc._id.toString() }, { status: 201 });
});
