import { NextResponse } from "next/server";
import { Types } from "mongoose";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, jsonError, clientIp } from "@/lib/api-helpers";
import { ComplianceControl, Employee, OcrJob } from "@/lib/models";
import { uploadToGridFS } from "@/lib/gridfs";
import { MAX_UPLOAD_BYTES } from "@/lib/constants";
import { serializeOcrJob } from "@/lib/ocr-file";
import { logAudit } from "@/lib/audit";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const OCR_MIMES = ["application/pdf", "image/jpeg", "image/png", "image/webp"];
const MAX_FILES = 50;

export const GET = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project } = await requireProjectAccess(slug, "view:compliance");
    const url = new URL(req.url);
    const status = url.searchParams.get("status");

    const query: Record<string, unknown> = { projectId: project._id };
    if (status && status !== "all") query.status = status;

    const [jobs, controls, countRows] = await Promise.all([
      OcrJob.find(query).sort({ createdAt: -1 }).limit(200),
      ComplianceControl.find({ projectId: project._id }).select("name").lean(),
      OcrJob.aggregate<{ _id: string; n: number }>([
        { $match: { projectId: project._id } },
        { $group: { _id: "$status", n: { $sum: 1 } } },
      ]),
    ]);
    const ctrlName = new Map(controls.map((c) => [c._id.toString(), c.name]));
    const counts: Record<string, number> = {};
    for (const r of countRows) counts[r._id] = r.n;

    return NextResponse.json({
      jobs: jobs.map((j) => serializeOcrJob(j, ctrlName.get(j.controlId.toString()))),
      counts,
    });
  }
);

/** Bulk upload: one control, many files. Files are stored and queued here;
 *  reading happens per job via /ocr-jobs/[id]/process so a 40-file batch
 *  never has to fit inside one serverless invocation. */
export const POST = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project, user, role } = await requireProjectAccess(slug, "manage:compliance");

    const form = await req.formData();
    const controlId = String(form.get("controlId") ?? "");
    const files = form.getAll("files").filter((f): f is File => f instanceof File);
    // The browser uploads one file per request (a 30-file batch in a single
    // multipart body exceeds the platform request-size limit and 413s), and
    // passes the batch id so the parts still group into one run.
    const givenBatch = String(form.get("batchId") ?? "");

    if (!/^[a-f0-9]{24}$/i.test(controlId)) return jsonError(400, "controlId is required");
    if (!files.length) return jsonError(400, "Attach at least one file");
    if (files.length > MAX_FILES) return jsonError(400, `Upload at most ${MAX_FILES} files per batch`);

    const control = await ComplianceControl.findOne({ _id: controlId, projectId: project._id, active: true });
    if (!control) return jsonError(404, "Control not found");

    // Optional: the matrix's "upload for this person" path pins the employee,
    // so no name matching runs and their choice counts as the review.
    const pinnedId = String(form.get("employeeId") ?? "");
    if (pinnedId && !/^[a-f0-9]{24}$/i.test(pinnedId)) return jsonError(400, "Invalid employeeId");
    const pinned = pinnedId ? await Employee.findOne({ _id: pinnedId, projectId: project._id }) : null;
    if (pinnedId && !pinned) return jsonError(404, "Team member not found");

    const batchId = /^[a-f0-9]{24}$/i.test(givenBatch) ? givenBatch : new Types.ObjectId().toString();
    const isFirstOfBatch = (await OcrJob.countDocuments({ projectId: project._id, batchId })) === 0;
    const rejected: { filename: string; reason: string }[] = [];
    const jobs = [];
    for (const file of files) {
      if (file.size > MAX_UPLOAD_BYTES) { rejected.push({ filename: file.name, reason: "over 10 MB" }); continue; }
      if (!OCR_MIMES.includes(file.type)) { rejected.push({ filename: file.name, reason: "not a PDF/JPG/PNG/WEBP" }); continue; }
      const { gridId, size } = await uploadToGridFS(file, {
        projectId: project._id.toString(), uploadedBy: user.id, source: "ocr", batchId,
      });
      const job = await OcrJob.create({
        projectId: project._id, controlId: control._id, batchId,
        filename: file.name, mime: file.type, size, gridId,
        status: "queued", uploadedBy: new Types.ObjectId(user.id),
        pinnedEmployeeId: pinned?._id, employeeId: pinned?._id, employeeName: pinned?.name,
      });
      jobs.push(job);
    }

    // One audit line per batch, not per file — the browser sends each file as
    // its own request, so only the request that opened the batch logs.
    if (jobs.length && isFirstOfBatch) {
      await logAudit({
        projectId: project._id, actorId: user.id, actorName: user.name,
        actorRole: role, action: "ocr.batch_upload", entity: "record", entityId: batchId,
        summary: `Started an AI upload batch against ${control.name}`,
        ip: clientIp(req),
      });
    }
    return NextResponse.json({
      batchId,
      jobs: jobs.map((j) => serializeOcrJob(j, control.name)),
      rejected,
    }, { status: 201 });
  }
);
