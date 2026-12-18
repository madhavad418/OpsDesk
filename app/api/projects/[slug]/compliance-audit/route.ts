import { NextResponse } from "next/server";
import { Types } from "mongoose";
import { requireProjectAccess } from "@/lib/authz";
import { withApi, parseBody, jsonError, clientIp } from "@/lib/api-helpers";
import { validateAuditItemSchema } from "@/lib/validators";
import { ComplianceAuditBatch, ComplianceRecord, Attendance, DocumentModel } from "@/lib/models";
import {
  auditConfig, runComplianceAudit, serializeAuditItems, nextAuditRunOn, auditOverdue, AuditError,
} from "@/lib/compliance-audit";
import { logAudit } from "@/lib/audit";

/** Weekly internal-control QA sweep — managers re-verify a random slice of
 *  EVERYTHING already on file: compliance records, attendance and decided
 *  leave, drawn from one flat pool so the sample is random across protocols
 *  rather than random within compliance alone.
 *  Distinct from /surprise, which draws untested PEOPLE for a fresh test;
 *  this audits rows that already exist. */
export const GET = withApi(
  async (_req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project } = await requireProjectAccess(slug, "view:compliance");
    const cfg = auditConfig(project);

    const batch = await ComplianceAuditBatch.findOne({ projectId: project._id }).sort({ drawnAt: -1 });
    const items = batch ? await serializeAuditItems(batch) : [];
    const counts = { pending: 0, validated: 0, flagged: 0 };
    for (const i of items) counts[i.status]++;

    return NextResponse.json({
      config: cfg,
      nextDueOn: cfg.enabled ? nextAuditRunOn(batch, cfg.weekday) : null,
      batch: batch
        ? {
            id: batch._id.toString(),
            drawnOn: batch.drawnOn,
            dueBy: batch.dueBy,
            poolSize: batch.poolSize,
            automatic: !batch.drawnBy,
            overdue: auditOverdue(batch),
            items,
            counts,
          }
        : null,
    });
  }
);

/** Draw a round now, without waiting for the weekly sweep. */
export const POST = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project, user, role } = await requireProjectAccess(slug, "manage:compliance");
    if (!auditConfig(project).enabled) {
      return jsonError(400, "Internal control tests are switched off for this project");
    }

    let batch;
    try {
      batch = await runComplianceAudit(project, { force: true, drawnBy: user.id });
    } catch (err) {
      if (err instanceof AuditError) return jsonError(409, err.message);
      throw err;
    }
    if (!batch) return jsonError(409, "Nothing to draw");

    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name,
      actorRole: role, action: "compliance_audit.draw", entity: "record",
      entityId: batch._id.toString(),
      summary: `Drew ${batch.items.length} of ${batch.poolSize} records (compliance, attendance and leave) for internal control, due ${batch.dueBy}`,
      ip: clientIp(req),
    });
    return NextResponse.json({ id: batch._id.toString() }, { status: 201 });
  }
);

/** Act on one sampled row: "validate" (checks out), "flag" (does not — the
 *  underlying row is reopened for senior review where it has a review chain),
 *  or "attach" (file a document against the check without deciding it). */
export const PATCH = withApi(
  async (req: Request, ctx: { params: Promise<{ slug: string }> }) => {
    const { slug } = await ctx.params;
    const { project, user, role } = await requireProjectAccess(slug, "manage:compliance");
    const body = await parseBody(req, validateAuditItemSchema);

    const batch = await ComplianceAuditBatch.findOne({ _id: body.batchId, projectId: project._id });
    if (!batch) return jsonError(404, "Batch not found");
    const item = batch.items.find((i) => i.recordId.toString() === body.recordId);
    if (!item) return jsonError(404, "This record is not in the batch");

    const kind = item.kind ?? "compliance";

    // Attaching evidence is not a decision — it stays allowed on an item that
    // has already been marked, and never changes its status.
    if (body.action === "attach") {
      if (!body.documentId) return jsonError(400, "No document to attach");
      const doc = await DocumentModel.findOne({ _id: body.documentId, projectId: project._id });
      if (!doc) return jsonError(404, "Document not found");
      item.documentId = new Types.ObjectId(body.documentId);
      await batch.save();
      await logAudit({
        projectId: project._id, actorId: user.id, actorName: user.name,
        actorRole: role, action: "compliance_audit.attach", entity: "record", entityId: body.recordId,
        summary: `Internal control: attached ${doc.filename} to a ${kind} check`,
        ip: clientIp(req),
      });
      return NextResponse.json({ ok: true, status: item.status });
    }

    if (item.status !== "pending") return jsonError(400, `Already ${item.status}`);

    item.status = body.action === "flag" ? "flagged" : "validated";
    item.validatedBy = new Types.ObjectId(user.id);
    item.note = body.note;
    item.validatedAt = new Date();
    if (body.documentId) item.documentId = new Types.ObjectId(body.documentId);
    await batch.save();

    // A flag reopens the underlying row wherever there IS a review chain to
    // reopen. Leave is deliberately excluded: retracting an approval people
    // have already scheduled around causes more harm than the flag fixes, so
    // it is recorded against the batch and the audit log instead.
    if (body.action === "flag") {
      const why = `Internal control: did not check out${body.note ? ` — ${body.note}` : ""} (flagged by ${user.name})`;
      if (kind === "compliance") {
        const record = await ComplianceRecord.findOne({ _id: body.recordId, projectId: project._id });
        if (record) {
          record.approvalStatus = "pending";
          record.anomaly = [record.anomaly, why].filter(Boolean).join(" · ");
          await record.save();
        }
      } else if (kind === "attendance") {
        const row = await Attendance.findOne({ _id: body.recordId, projectId: project._id });
        if (row) {
          row.approvalStatus = "pending";
          row.notes = [row.notes, why].filter(Boolean).join(" · ");
          await row.save();
        }
      }
    }

    await logAudit({
      projectId: project._id, actorId: user.id, actorName: user.name,
      actorRole: role, action: "compliance_audit.review", entity: "record",
      entityId: body.recordId,
      summary: `Internal control: ${body.action === "flag" ? "FLAGGED" : "validated"} a ${kind} record${body.note ? ` — ${body.note}` : ""}`,
      ip: clientIp(req),
    });
    return NextResponse.json({ ok: true, status: item.status });
  }
);
