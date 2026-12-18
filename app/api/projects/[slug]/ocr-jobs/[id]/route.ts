import { NextResponse } from "next/server";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, parseBody, jsonError, clientIp } from "@/lib/api-helpers";
import { ocrJobActionSchema } from "@/lib/validators";
import { ComplianceControl, Employee, OcrJob } from "@/lib/models";
import { deleteFromGridFS } from "@/lib/gridfs";
import type { OcrExtraction } from "@/lib/ocr";
import { fileComplianceRecord, serializeOcrJob } from "@/lib/ocr-file";
import { logAudit } from "@/lib/audit";

/** Manual follow-up on a job the AI couldn't finish:
 *   { employeeId } — assign the team member yourself and file the record
 *   { action: "dismiss" } — drop the file (never filed → blob deleted too) */
export const PATCH = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string; id: string }> }) => {
    const { slug, id } = await ctx.params;
    const { project, user, role, can } = await requireProjectAccess(slug, "manage:compliance");
    const body = await parseBody(req, ocrJobActionSchema);

    const job = await OcrJob.findOne({ _id: id, projectId: project._id });
    if (!job) return jsonError(404, "Job not found");

    if (body.action === "dismiss") {
      if (job.status === "done") return jsonError(400, "This file was already filed — reject the record from Approvals instead");
      if (job.status === "processing") return jsonError(409, "This file is being read right now");
      if (!job.documentId) await deleteFromGridFS(job.gridId);
      job.status = "dismissed";
      await job.save();
      await logAudit({
        projectId: project._id, actorId: user.id, actorName: user.name,
        actorRole: role, action: "ocr.job_dismiss", entity: "record", entityId: job._id.toString(),
        summary: `Dismissed AI upload "${job.filename}"${job.error ? ` (${job.error})` : ""}`,
        ip: clientIp(req),
      });
      return NextResponse.json(serializeOcrJob(job));
    }

    if (!body.employeeId) return jsonError(400, "employeeId or action is required");
    if (job.status === "done") return jsonError(400, "This file was already filed");
    if (!job.extraction) return jsonError(400, "Nothing was read from this file yet — retry reading it first");

    const [control, employee] = await Promise.all([
      ComplianceControl.findOne({ _id: job.controlId, projectId: project._id }),
      Employee.findOne({ _id: body.employeeId, projectId: project._id }),
    ]);
    if (!control) return jsonError(404, "Control not found");
    if (!employee) return jsonError(404, "Employee not found");

    const filed = await fileComplianceRecord({
      projectId: project._id, control, employee,
      extraction: job.extraction as unknown as OcrExtraction,
      file: { filename: job.filename, mime: job.mime, size: job.size, gridId: job.gridId },
      user, role, canApprove: can("approve:compliance"),
      manualAssign: true,
      ip: clientIp(req),
    });
    job.status = "done";
    job.employeeId = employee._id;
    job.employeeName = employee.name;
    job.matchScore = undefined;
    job.recordId = filed.recordId;
    job.documentId = filed.documentId;
    job.approvalStatus = filed.approvalStatus;
    job.completedAt = filed.completedAt;
    job.expiresAt = filed.expiresAt;
    job.result = filed.result;
    job.anomalies = filed.anomalies;
    job.error = undefined;
    await job.save();
    return NextResponse.json(serializeOcrJob(job));
  }
);
