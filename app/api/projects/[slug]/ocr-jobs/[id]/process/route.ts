import { NextResponse } from "next/server";
import { Types } from "mongoose";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, jsonError, clientIp } from "@/lib/api-helpers";
import { ComplianceControl, Employee, OcrJob } from "@/lib/models";
import { downloadFromGridFS } from "@/lib/gridfs";
import { extractComplianceDocument, matchEmployee, OcrError } from "@/lib/ocr";
import { fileComplianceRecord, serializeOcrJob } from "@/lib/ocr-file";

// Free-tier vision models are slow and rate-limited; lib/ocr.ts budgets its
// own retries to finish inside this window rather than being killed mid-read.
export const maxDuration = 300;
const STALE_PROCESSING_MS = 2 * 60_000;

/** Reads ONE queued (or errored) job: AI extraction → fuzzy roster match →
 *  file the record. Never throws for AI problems — the job records them so
 *  the tab can show them and offer a retry. */
export const POST = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string; id: string }> }) => {
    const { slug, id } = await ctx.params;
    const { project, user, role, can } = await requireProjectAccess(slug, "manage:compliance");

    const job = await OcrJob.findOne({ _id: id, projectId: project._id });
    if (!job) return jsonError(404, "Job not found");
    if (job.status === "processing" && Date.now() - job.updatedAt.getTime() < STALE_PROCESSING_MS) {
      return jsonError(409, "This file is already being read");
    }
    // needs_review is retryable: the usual fix is adding the missing person to
    // the roster and re-running the match. Only "done"/"dismissed" are final.
    if (!["queued", "error", "processing", "needs_review"].includes(job.status)) {
      return jsonError(400, `Job is already ${job.status}`);
    }

    job.status = "processing";
    job.error = undefined;
    job.anomalies = [];
    await job.save();

    try {
      const [control, employees] = await Promise.all([
        ComplianceControl.findOne({ _id: job.controlId, projectId: project._id }),
        Employee.find({ projectId: project._id }).select("name jobRole"),
      ]);
      if (!control) throw new OcrError("The control this batch was uploaded for no longer exists", 404);

      const buffer = await downloadFromGridFS(job.gridId);
      const extraction = await extractComplianceDocument({
        buffer, mime: job.mime, filename: job.filename, controlName: control.name,
        aiRule: control.aiRule?.trim() || undefined,
      });
      job.extraction = extraction as unknown as Record<string, unknown>;
      job.aiModel = extraction.model;

      const pinned = job.pinnedEmployeeId
        ? employees.find((e) => e._id.toString() === job.pinnedEmployeeId!.toString())
        : undefined;
      // Match against the WHOLE roster, not just the roles the control
      // covers: a real MVR for a Depot Ops member would otherwise report
      // "no person's name could be read" when the name read perfectly. A
      // role the control doesn't normally cover becomes an anomaly below,
      // so a human decides instead of the document silently vanishing.
      const pool = employees;
      // Uploaded for one specific person from the matrix: no name matching —
      // their choice is the review, so a differing name is context, not an anomaly.
      const match = pinned
        ? { status: "matched" as const, best: { id: pinned._id.toString(), name: pinned.name, score: 1 }, candidates: [] }
        : matchEmployee(extraction.subjectName, pool.map((e) => ({ id: e._id.toString(), name: e.name })));
      job.candidates = match.candidates.map((c) => ({ employeeId: new Types.ObjectId(c.id), name: c.name, score: c.score }));

      if (match.status !== "matched" || !match.best) {
        job.status = "needs_review";
        job.anomalies = [
          match.status === "ambiguous"
            ? `Ambiguous — could be ${match.candidates.slice(0, 2).map((c) => c.name).join(" or ")}`
            : extraction.subjectName
              ? `No team member matches "${extraction.subjectName}"`
              : "No person's name could be read on the document",
        ];
      } else {
        const employee = employees.find((e) => e._id.toString() === match.best!.id)!;
        const filed = await fileComplianceRecord({
          projectId: project._id, control, employee, extraction,
          file: { filename: job.filename, mime: job.mime, size: job.size, gridId: job.gridId },
          user, role, canApprove: can("approve:compliance"),
          skipNameCheck: match.best.score >= 0.85,
          manualAssign: !!pinned,
          ip: clientIp(req),
        });
        job.status = "done";
        job.employeeId = employee._id;
        job.employeeName = employee.name;
        job.matchScore = pinned ? undefined : match.best.score;
        job.recordId = filed.recordId;
        job.documentId = filed.documentId;
        job.approvalStatus = filed.approvalStatus;
        job.completedAt = filed.completedAt;
        job.expiresAt = filed.expiresAt;
        job.result = filed.result;
        job.anomalies = filed.anomalies;
      }
    } catch (err) {
      job.status = "error";
      job.error = err instanceof Error ? err.message : "Failed to read this file";
      if (!(err instanceof OcrError)) console.error("[ocr-job]", job._id.toString(), err);
    }

    job.processedAt = new Date();
    await job.save();
    return NextResponse.json(serializeOcrJob(job));
  }
);
