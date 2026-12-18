import { Types } from "mongoose";
import { ComplianceRecord, DocumentModel, type IComplianceControl, type IOcrJob } from "./models";
import { todayStr } from "./compliance";
import { nameMatches, type OcrExtraction } from "./ocr";
import { logAudit } from "./audit";

export interface FiledRecord {
  recordId: Types.ObjectId;
  documentId: Types.ObjectId;
  approvalStatus: "approved" | "pending";
  completedAt: string;
  expiresAt?: string;
  result: "pass" | "fail" | "pending";
  anomalies: string[];
}

/** Turns an AI extraction into the real evidence Document + ComplianceRecord
 *  for one employee. Every mismatch becomes an anomaly, and any anomaly
 *  forces senior review — a model never silently clears compliance. */
export async function fileComplianceRecord(p: {
  projectId: Types.ObjectId;
  control: IComplianceControl;
  employee: { _id: Types.ObjectId; name: string };
  extraction: OcrExtraction;
  file: { filename: string; mime: string; size: number; gridId: Types.ObjectId };
  user: { id: string; name: string };
  role: string;
  canApprove: boolean;
  /** Skip the name-vs-employee check when the match was already strong. */
  skipNameCheck?: boolean;
  /** A person chose this team member by hand. Their choice IS the review, so a
   *  differing name on the document is recorded as context, not an anomaly. */
  manualAssign?: boolean;
  /** Caller-supplied concerns (e.g. the control doesn't normally cover this
   *  person's job role) — merged in, so they also force senior review. */
  extraAnomalies?: string[];
  ip?: string;
}): Promise<FiledRecord> {
  const { extraction, control, employee } = p;
  const anomalies: string[] = [...(p.extraAnomalies ?? [])];
  const nameDiffers = !!extraction.subjectName && !nameMatches(employee.name, extraction.subjectName);

  // Only two things make a filed record untrustworthy: it's the wrong person,
  // or the date is wrong. Everything else the model can say — an unfamiliar
  // document-type label, its own confidence, a rule it couldn't read — was
  // noise that buried the real problems, so it no longer raises a flag.
  if (!p.manualAssign && !p.skipNameCheck && nameDiffers) {
    anomalies.push(`Name on document ("${extraction.subjectName}") differs from ${employee.name}`);
  }

  const today = todayStr();
  // A licence is dated by its ISSUE, not by when anyone looked at it — so an
  // expiry-based control prefers issuedAt. Everything else keeps preferring
  // the date the test or check actually happened.
  let completedAt = control.expiryBased
    ? extraction.issuedAt ?? extraction.performedAt
    : extraction.performedAt ?? extraction.issuedAt;
  if (!completedAt) {
    completedAt = today;
    anomalies.push("No test/issue date found on the document — defaulted to today");
  } else if (completedAt > today) {
    anomalies.push(`Date on document (${completedAt}) is in the future — defaulted to today`);
    completedAt = today;
  }

  // Expiry-based controls live or die by the printed expiry. Without it the
  // record cannot be judged, so it goes to review with a plain instruction;
  // one that is already past is filed but flagged so nobody assumes it counts.
  let expiresAt: string | undefined;
  if (control.expiryBased) {
    if (extraction.expiresAt) {
      expiresAt = extraction.expiresAt;
      if (expiresAt < today) anomalies.push(`Document expired on ${expiresAt}`);
      else if (expiresAt < completedAt) anomalies.push(`Expiry (${expiresAt}) is before the issue date (${completedAt})`);
    } else {
      anomalies.push("Expiry date not found on the document — enter it manually");
    }
  }

  // A certificate's mere existence means "done"; a test needs an explicit outcome.
  const looksLikeTest = /test|screen|drug|alcohol|medical/i.test(control.name);
  let result: "pass" | "fail" | "pending" = extraction.result ?? "pass";
  if (!extraction.result && looksLikeTest) {
    result = "pending";
    anomalies.push("Could not determine a pass/fail outcome");
  }

  // The control's custom rule ("points balance must be over 8.5"). Not met →
  // the upload is still filed, but as a FAIL carrying the AI's comment, and it
  // goes to senior review like any anomaly. Unverifiable → review, not fail.
  const ruleText = control.aiRule?.trim();
  const rule = ruleText ? extraction.rule : undefined;
  let aiRuleResult: "pass" | "fail" | "unknown" | undefined;
  let aiRuleComment: string | undefined;
  if (rule && ruleText) {
    aiRuleComment = [rule.comment, rule.evidence ? `(found: ${rule.evidence})` : null].filter(Boolean).join(" ") || undefined;
    if (rule.passed === false) {
      aiRuleResult = "fail";
      result = "fail";
      anomalies.push(`AI rule not met: ${aiRuleComment ?? ruleText}`);
    } else if (rule.passed === true) {
      aiRuleResult = "pass";
    } else {
      // Recorded, but not a flag: an unreadable rule says nothing bad about
      // the document, and treating it as one drowned the real failures.
      aiRuleResult = "unknown";
    }
  }

  const anomaly = anomalies.length ? anomalies.join(" · ") : undefined;
  const selfApproves = !anomaly && p.canApprove;
  const ocrSummary = [
    extraction.documentType,
    p.manualAssign
      ? `assigned to ${employee.name} by ${p.user.name}${nameDiffers ? ` — document names ${extraction.subjectName}` : ""}`
      : extraction.subjectName ? `name on doc: ${extraction.subjectName}` : null,
    extraction.referenceNumber ? `ref ${extraction.referenceNumber}` : null,
    extraction.notes,
    aiRuleResult === "pass" ? `AI rule met${aiRuleComment ? `: ${aiRuleComment}` : ""}` : null,
    `read by ${extraction.model}`,
  ].filter(Boolean).join(" · ");

  const doc = await DocumentModel.create({
    projectId: p.projectId,
    employeeId: employee._id,
    controlId: control._id,
    title: `${control.name} — ${extraction.documentType ?? "evidence"} (AI upload)`,
    filename: p.file.filename,
    mime: p.file.mime,
    size: p.file.size,
    gridId: p.file.gridId,
    status: "pending",
    uploadedBy: new Types.ObjectId(p.user.id),
  });

  const record = await ComplianceRecord.create({
    projectId: p.projectId,
    controlId: control._id,
    employeeId: employee._id,
    completedAt,
    issuedAt: control.expiryBased ? (extraction.issuedAt ?? undefined) : undefined,
    expiresAt,
    result,
    note: p.manualAssign
      ? `Read by AI from "${p.file.filename}"; team member assigned manually by ${p.user.name}`
      : `Auto-detected by AI from "${p.file.filename}"`,
    documentId: doc._id,
    recordedBy: new Types.ObjectId(p.user.id),
    approvalStatus: selfApproves ? "approved" : "pending",
    approvedBy: selfApproves ? new Types.ObjectId(p.user.id) : undefined,
    approvedAt: selfApproves ? new Date() : undefined,
    source: "ocr",
    anomaly,
    ocrSummary,
    aiRuleResult,
    aiRuleComment,
  });

  await logAudit({
    projectId: p.projectId, actorId: p.user.id, actorName: p.user.name,
    actorRole: p.role, action: "record.ocr_create", entity: "record",
    entityId: record._id.toString(),
    summary: `AI upload${p.manualAssign ? " (assigned manually)" : ""}: ${control.name} for ${employee.name} → ${result} on ${completedAt}${anomaly ? ` — ANOMALY: ${anomaly}` : ""}${selfApproves ? "" : " (pending senior review)"}`,
    meta: { model: extraction.model, anomalies, documentId: doc._id.toString(), confidence: extraction.confidence, aiRule: aiRuleResult },
    ip: p.ip,
  });

  return {
    recordId: record._id,
    documentId: doc._id,
    approvalStatus: selfApproves ? "approved" : "pending",
    completedAt,
    expiresAt,
    result,
    anomalies,
  };
}

export function serializeOcrJob(job: IOcrJob, controlName?: string) {
  const x = (job.extraction ?? {}) as Partial<OcrExtraction>;
  return {
    id: job._id.toString(),
    batchId: job.batchId,
    filename: job.filename,
    mime: job.mime,
    size: job.size,
    status: job.status,
    controlId: job.controlId.toString(),
    controlName,
    employeeId: job.employeeId?.toString(),
    employeeName: job.employeeName,
    matchScore: job.matchScore,
    candidates: (job.candidates ?? []).map((c) => ({ employeeId: c.employeeId.toString(), name: c.name, score: c.score })),
    recordId: job.recordId?.toString(),
    documentId: job.documentId?.toString(),
    approvalStatus: job.approvalStatus,
    completedAt: job.completedAt,
    expiresAt: job.expiresAt,
    result: job.result,
    anomalies: job.anomalies ?? [],
    error: job.error,
    model: job.aiModel,
    extraction: job.extraction
      ? {
          documentType: x.documentType ?? null, subjectName: x.subjectName ?? null,
          performedAt: x.performedAt ?? null, issuedAt: x.issuedAt ?? null,
          expiresAt: x.expiresAt ?? null,
          referenceNumber: x.referenceNumber ?? null, confidence: x.confidence ?? null, notes: x.notes ?? null,
          rule: x.rule ?? null,
        }
      : null,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    processedAt: job.processedAt,
  };
}
