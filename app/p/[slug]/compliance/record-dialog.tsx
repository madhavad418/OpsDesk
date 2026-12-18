"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Loader2, Sparkles, User, FileSpreadsheet, Paperclip, CheckCircle2, Clock3, XCircle } from "lucide-react";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { useApi, apiSend, apiUpload } from "@/hooks/use-api";
import { shrinkToFit } from "@/lib/shrink";
import { fmtDate, fmtDateTime, titleCase } from "@/lib/format";
import { cn } from "@/lib/utils";
import { InfoHint } from "@/components/shared/info-hint";
import { HintLabel } from "./control-dialog";

const MAX_UPLOAD = 10 * 1024 * 1024; // mirrors MAX_UPLOAD_BYTES server-side
const AI_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp"];

export interface RecordTarget {
  controlId: string;
  controlName: string;
  employeeId: string;
  employeeName: string;
  /** The document carries its own expiry — the form asks for it. */
  expiryBased?: boolean;
}

interface HistoryRow {
  id: string; completedAt: string; issuedAt?: string; expiresAt?: string; result: string; note?: string;
  approvalStatus: string; rejectionNote?: string; source?: string;
  anomaly?: string; ocrSummary?: string; documentId?: string;
  aiRuleResult?: "pass" | "fail" | "unknown"; aiRuleComment?: string;
  recordedByName?: string; approvedByName?: string; approvedAt?: string; createdAt: string;
}

const SOURCE_META: Record<string, { label: string; icon: typeof User; cls: string }> = {
  ocr: { label: "AI auto-detected", icon: Sparkles, cls: "border-violet-500/40 text-violet-700 dark:text-violet-300" },
  csv: { label: "CSV import", icon: FileSpreadsheet, cls: "border-sky-500/40 text-sky-700 dark:text-sky-300" },
  manual: { label: "Recorded manually", icon: User, cls: "border-border text-muted-foreground" },
};

const APPROVAL_META: Record<string, { icon: typeof Clock3; cls: string; label: string }> = {
  approved: { icon: CheckCircle2, cls: "text-emerald-600 dark:text-emerald-400", label: "Approved" },
  pending: { icon: Clock3, cls: "text-amber-600 dark:text-amber-400", label: "Pending review" },
  rejected: { icon: XCircle, cls: "text-destructive", label: "Rejected" },
};

function CheckHistory({ slug, target, version }: { slug: string; target: RecordTarget; version: number }) {
  // `version` bumps after an upload from this dialog so the list refetches.
  const { data, loading } = useApi<{ records: HistoryRow[] }>(
    `/api/projects/${slug}/records?employeeId=${target.employeeId}&controlId=${target.controlId}&approvalStatus=all&v=${version}`
  );
  const rows = data?.records ?? [];

  if (loading && !data) return <div className="py-2 text-xs text-muted-foreground">Loading history…</div>;
  if (!rows.length) {
    return (
      <p className="rounded-md border border-dashed px-3 py-2 text-xs text-muted-foreground">
        No previous {target.controlName} checks recorded for {target.employeeName}.
      </p>
    );
  }

  return (
    <div className="max-h-52 space-y-1.5 overflow-y-auto pr-1">
      {rows.map((r) => {
        const src = SOURCE_META[r.source ?? "manual"] ?? SOURCE_META.manual!;
        const SrcIcon = src.icon;
        const ap = APPROVAL_META[r.approvalStatus] ?? APPROVAL_META.pending!;
        const ApIcon = ap.icon;
        return (
          <div key={r.id} className="rounded-md border bg-muted/20 px-2.5 py-2 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-semibold tabular-nums">{fmtDate(r.completedAt)}</span>
              {r.expiresAt ? (
                <span className="text-[11px] text-muted-foreground">
                  expires <b className="tabular-nums">{fmtDate(r.expiresAt)}</b>
                </span>
              ) : null}
              <Badge variant="secondary" className="font-normal">{titleCase(r.result)}</Badge>
              <Badge variant="outline" className={cn("gap-1 font-normal", src.cls)}>
                <SrcIcon className="size-3" /> {src.label}
              </Badge>
              <span className={cn("flex items-center gap-1 font-medium", ap.cls)}>
                <ApIcon className="size-3" /> {ap.label}
              </span>
              {r.documentId ? (
                <a href={`/api/projects/${slug}/documents/${r.documentId}`} target="_blank" rel="noreferrer"
                  className="ml-auto flex items-center gap-1 font-medium text-primary hover:underline">
                  <Paperclip className="size-3" /> Document
                </a>
              ) : (
                <span className="ml-auto text-[11px] text-muted-foreground">No document</span>
              )}
            </div>
            <div className="mt-1 text-[11px] text-muted-foreground">
              {r.recordedByName ? `By ${r.recordedByName}` : "By —"}
              {" · logged "}{fmtDateTime(r.createdAt)}
              {r.approvedByName ? ` · ${r.approvalStatus === "rejected" ? "rejected" : "approved"} by ${r.approvedByName}` : ""}
            </div>
            {r.ocrSummary ? <div className="mt-0.5 text-[11px] text-muted-foreground">{r.ocrSummary}</div> : null}
            {r.note && !r.ocrSummary ? <div className="mt-0.5 text-[11px] text-muted-foreground">&ldquo;{r.note}&rdquo;</div> : null}
            {r.aiRuleResult === "fail" ? (
              <div className="mt-0.5 flex items-start gap-1 text-[11px] font-semibold text-destructive">
                <Sparkles className="mt-0.5 size-3 shrink-0" /> AI rule NOT met{r.aiRuleComment ? `: ${r.aiRuleComment}` : ""}
              </div>
            ) : r.aiRuleResult === "pass" ? (
              <div className="mt-0.5 flex items-start gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                <Sparkles className="mt-0.5 size-3 shrink-0" /> AI rule met{r.aiRuleComment ? `: ${r.aiRuleComment}` : ""}
              </div>
            ) : r.aiRuleResult === "unknown" ? (
              <div className="mt-0.5 flex items-start gap-1 text-[11px] font-medium text-amber-700 dark:text-amber-400">
                <Sparkles className="mt-0.5 size-3 shrink-0" /> AI could not verify the rule{r.aiRuleComment ? `: ${r.aiRuleComment}` : ""}
              </div>
            ) : null}
            {r.anomaly ? <div className="mt-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-400">Anomaly: {r.anomaly}</div> : null}
            {r.rejectionNote ? <div className="mt-0.5 text-[11px] font-medium text-destructive">Rejected: {r.rejectionNote}</div> : null}
          </div>
        );
      })}
    </div>
  );
}

export function RecordCheckDialog({
  slug, target, onOpenChange, onSaved, heading = "Compliance check",
}: {
  slug: string;
  target: RecordTarget | null;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
  /** Training uses the same form; only the wording differs. */
  heading?: string;
}) {
  const [completedAt, setCompletedAt] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [result, setResult] = useState("pass");
  const [note, setNote] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [aiReading, setAiReading] = useState(false);
  const [historyVersion, setHistoryVersion] = useState(0);

  useEffect(() => {
    if (target) {
      // Intentional: re-initialize the controlled form each time the dialog opens.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setCompletedAt(new Date().toISOString().slice(0, 10));
      setExpiresAt("");
      setResult("pass");
      setNote("");
      setFile(null);
    }
  }, [target]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!target) return;
    setSaving(true);
    try {
      // Evidence first: if the upload fails there's no half-recorded check.
      let documentId: string | undefined;
      if (file) {
        // Oversized photos/PDFs get compressed in the browser, same as AI uploads.
        const small = AI_TYPES.includes(file.type) ? await shrinkToFit(file, MAX_UPLOAD) : file;
        if (!small) throw new Error("File is over 10 MB even after compression");
        const form = new FormData();
        form.set("file", small);
        form.set("employeeId", target.employeeId);
        form.set("controlId", target.controlId);
        form.set("title", `${target.controlName} — ${target.employeeName}`);
        const up = await apiUpload(`/api/projects/${slug}/documents`, form);
        documentId = up.id as string;
      }
      await apiSend(`/api/projects/${slug}/records`, "POST", {
        controlId: target.controlId,
        employeeId: target.employeeId,
        completedAt,
        expiresAt: target.expiryBased ? expiresAt || undefined : undefined,
        result,
        note: note || undefined,
        documentId,
      });
      toast.success(`${target.controlName} recorded for ${target.employeeName}${file ? " with evidence" : ""}`);
      onOpenChange(false);
      onSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to record");
    } finally {
      setSaving(false);
    }
  }

  /** Upload for THIS person and let the AI read the date/result — and judge
   *  the control's custom rule, if it has one. No name matching: clicking this
   *  cell IS the assignment, so a differing name on the document is context,
   *  not an anomaly. */
  async function aiUpload() {
    if (!target || !file) return;
    if (!AI_TYPES.includes(file.type)) {
      toast.error("The AI reads PDFs and photos — for a spreadsheet use Record check");
      return;
    }
    setAiReading(true);
    try {
      const small = await shrinkToFit(file, MAX_UPLOAD);
      if (!small) throw new Error("File is over 10 MB even after compression");
      const form = new FormData();
      form.set("controlId", target.controlId);
      form.set("employeeId", target.employeeId);
      form.append("files", small);
      const up = (await apiUpload(`/api/projects/${slug}/ocr-jobs`, form)) as unknown as {
        jobs: { id: string }[]; rejected: { filename: string; reason: string }[];
      };
      const job = up.jobs[0];
      if (!job) throw new Error(up.rejected[0]?.reason ?? "Upload rejected");
      const res = (await apiSend(`/api/projects/${slug}/ocr-jobs/${job.id}/process`, "POST")) as unknown as {
        status: string; result?: string; completedAt?: string; anomalies: string[]; error?: string;
        extraction?: { rule?: { passed: boolean | null; comment: string | null } | null } | null;
      };
      if (res.status === "error") throw new Error(res.error ?? "The AI couldn't read this file");
      const rule = res.extraction?.rule;
      if (rule?.passed === false) {
        toast.error(`Filed as FAIL — AI rule not met${rule.comment ? `: ${rule.comment}` : ""}`, { duration: 10000 });
      } else {
        toast.success(
          `AI read it: ${titleCase(res.result ?? "")} on ${fmtDate(res.completedAt)}${res.anomalies.length ? " — sent for senior review" : ""}`,
          { description: res.anomalies.length ? res.anomalies.join(" · ") : undefined, duration: 8000 }
        );
      }
      setFile(null);
      setHistoryVersion((v) => v + 1);
      onSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "AI upload failed");
    } finally {
      setAiReading(false);
    }
  }

  return (
    <Dialog open={!!target} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <div className="flex items-center gap-1.5">
            <DialogTitle>{heading}</DialogTitle>
            <InfoHint title={heading}>
              <p>One person against one check: history above, new record below. The matrix uses the newest <b>approved</b> record only.</p>
            </InfoHint>
          </div>
          <DialogDescription>
            {target ? <>{target.controlName} — <b>{target.employeeName}</b></> : null}
          </DialogDescription>
        </DialogHeader>

        {target ? (
          <div className="space-y-1.5">
            <HintLabel label="Details & history" className="text-xs text-muted-foreground">
              <p>Every record of this check for this person, any review status, latest date first.</p>
            </HintLabel>
            <CheckHistory slug={slug} target={target} version={historyVersion} />
          </div>
        ) : null}

        <form onSubmit={submit} className="space-y-3">
          <HintLabel label="Record a new check" className="text-xs text-muted-foreground">
            <p>Counts straight away if your role can approve compliance; otherwise it waits for a senior in Approvals.</p>
          </HintLabel>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <HintLabel label={target?.expiryBased ? "Issued on *" : "Completed on *"}>
                {target?.expiryBased
                  ? <p>The issue date printed on the document. Can&rsquo;t be in the future.</p>
                  : <p>The day the check was actually done, not in the future. Next due is counted from it; a random round needs a date on or after the draw day.</p>}
              </HintLabel>
              <Input type="date" required value={completedAt} max={new Date().toISOString().slice(0, 10)}
                onChange={(e) => setCompletedAt(e.target.value)} />
            </div>
            {target?.expiryBased ? (
              <div className="space-y-1.5">
                <HintLabel label="Expires on *">
                  <p>The &ldquo;valid until&rdquo; date, which decides the status: valid, then Expiring (red) inside the warning window, then Expired.</p>
                </HintLabel>
                <Input type="date" required value={expiresAt} min={completedAt}
                  onChange={(e) => setExpiresAt(e.target.value)} />
                <p className="text-[11px] text-muted-foreground">
                  Printed on the document. Turns red 60 days before, expired after.
                </p>
              </div>
            ) : null}
            <div className="space-y-1.5">
              <HintLabel label="Result">
                <p><b>Fail</b> shows overdue/Failed until a new pass is approved. <b>Result pending</b> isn&rsquo;t a fail — the check is judged on its date.</p>
              </HintLabel>
              <Select value={result} onValueChange={setResult}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="pass">Pass</SelectItem>
                  <SelectItem value="fail">Fail</SelectItem>
                  <SelectItem value="pending">Result pending</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-1.5">
            <HintLabel label="Note">
              <p>Optional free text, shown in the history above.</p>
            </HintLabel>
            <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)}
              placeholder="Lab reference, provider, remarks…" />
          </div>
          <div className="space-y-1.5">
            <HintLabel label="Evidence document">
              <p>Saved to Documents and shown as the paperclip on the matrix cell. With the AI button, anything odd (bad date, expired, rule not met) goes to senior review.</p>
            </HintLabel>
            <Input key={historyVersion} type="file" accept=".pdf,.jpg,.jpeg,.png,.webp,.xlsx"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            <p className="text-[11px] text-muted-foreground">
              <b>Upload &amp; let AI read it</b> files the check straight from the document — date, result and the
              control&apos;s AI rule, if it has one — for {target?.employeeName ?? "this person"} only. Or fill in the
              fields yourself and <b>Record check</b>; the file is attached either way.
            </p>
          </div>
          <DialogFooter className="gap-2 sm:justify-between">
            <Button type="button" variant="secondary" className="press-scale" disabled={!file || saving || aiReading}
              onClick={aiUpload}>
              {aiReading ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
              {aiReading ? "AI is reading…" : "Upload & let AI read it"}
            </Button>
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
              <Button type="submit" disabled={saving || aiReading} className="press-scale">
                {saving ? <Loader2 className="size-4 animate-spin" /> : null}
                {saving && file ? "Uploading…" : "Record check"}
              </Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
