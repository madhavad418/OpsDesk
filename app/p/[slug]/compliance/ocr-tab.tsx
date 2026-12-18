"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  Sparkles, Loader2, UploadCloud, FileText, AlertTriangle, CheckCircle2, Clock3,
  XCircle, RotateCw, UserSearch, Trash2, ChevronRight,
} from "lucide-react";
import { useApi, apiSend, apiUpload } from "@/hooks/use-api";
import { shrinkToFit } from "@/lib/shrink";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { BlurFade } from "@/components/ui/blur-fade";
import { cn } from "@/lib/utils";
import { fmtBytes, fmtDate, titleCase } from "@/lib/format";
import { InfoHint } from "@/components/shared/info-hint";
import { HintLabel, type ControlRow } from "./control-dialog";

export interface OcrJobRow {
  id: string; batchId: string; filename: string; mime: string; size: number;
  status: "queued" | "processing" | "done" | "needs_review" | "error" | "dismissed";
  controlId: string; controlName?: string;
  employeeId?: string; employeeName?: string; matchScore?: number;
  candidates: { employeeId: string; name: string; score: number }[];
  recordId?: string; documentId?: string; approvalStatus?: string;
  completedAt?: string; expiresAt?: string; result?: string; anomalies: string[];
  error?: string; model?: string;
  extraction: {
    documentType: string | null; subjectName: string | null; performedAt: string | null;
    issuedAt: string | null; referenceNumber: string | null; confidence: string | null; notes: string | null;
    rule?: { passed: boolean | null; evidence: string | null; comment: string | null } | null;
  } | null;
  createdAt: string;
}

const MAX_FILE_BYTES = 10 * 1024 * 1024; // mirrors MAX_UPLOAD_BYTES server-side
const MAX_BATCH = 50;
/** Files read in parallel. 3 is the measured ceiling: at 6 the provider
 *  starts returning 429 and jobs come back "reader is busy". */
const CONCURRENCY = 3;
const ACCEPTED = ["application/pdf", "image/jpeg", "image/png", "image/webp"];

const LANES = [
  { key: "active", label: "In progress" },
  { key: "done", label: "Filed" },
  { key: "attention", label: "Needs attention" },
  { key: "all", label: "All" },
] as const;

const STATUS_META: Record<OcrJobRow["status"], { label: string; icon: typeof Clock3; cls: string }> = {
  queued: { label: "Queued", icon: Clock3, cls: "text-muted-foreground" },
  processing: { label: "Reading…", icon: Loader2, cls: "text-primary" },
  done: { label: "Filed", icon: CheckCircle2, cls: "text-emerald-600 dark:text-emerald-400" },
  needs_review: { label: "No match", icon: UserSearch, cls: "text-amber-600 dark:text-amber-400" },
  error: { label: "Couldn't read", icon: XCircle, cls: "text-destructive" },
  dismissed: { label: "Dismissed", icon: Trash2, cls: "text-muted-foreground" },
};

export function OcrTab({
  slug, canRecord, controls, employees, onFiled,
}: {
  slug: string;
  canRecord: boolean;
  controls: ControlRow[];
  employees: { id: string; name: string; jobRole: string }[];
  onFiled: () => void;
}) {
  const { data, refresh } = useApi<{ jobs: OcrJobRow[]; counts: Record<string, number> }>(
    `/api/projects/${slug}/ocr-jobs`
  );
  const [jobs, setJobs] = useState<OcrJobRow[]>([]);
  const [lane, setLane] = useState<(typeof LANES)[number]["key"]>("active");
  const [controlId, setControlId] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploaded, setUploaded] = useState(0);
  const [running, setRunning] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [shrinking, setShrinking] = useState<string | null>(null);
  const [busyJob, setBusyJob] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  // The queue runs in this component; refs keep the loop reading live state
  // (the `running` state is stale inside an already-running closure).
  const queueRef = useRef<string[]>([]);
  const runningRef = useRef(false);
  const enqueuedRef = useRef(new Set<string>());

  // The server list is the source of truth; local state layers in-flight
  // progress on top of it and re-syncs whenever it refreshes.
  useEffect(() => { if (data?.jobs) setJobs(data.jobs); }, [data]);

  const upsert = useCallback((job: OcrJobRow) => {
    setJobs((prev) => {
      const i = prev.findIndex((j) => j.id === job.id);
      if (i === -1) return [job, ...prev];
      const next = [...prev]; next[i] = job; return next;
    });
  }, []);

  /** Reads CONCURRENCY files at once. The paid model has no meaningful rate
   *  limit at this volume, so a 60-file batch finishes in about a minute
   *  instead of six. Workers pull from the shared queue ref, so a slow
   *  document never blocks the others. */
  const drain = useCallback(async () => {
    if (runningRef.current) return;
    runningRef.current = true;
    setRunning(true);

    const worker = async () => {
      for (;;) {
        const id = queueRef.current[0];
        if (!id) return;
        queueRef.current = queueRef.current.slice(1); // claim it before awaiting
        setJobs((prev) => prev.map((j) => (j.id === id ? { ...j, status: "processing" } : j)));
        try {
          const res = (await apiSend(`/api/projects/${slug}/ocr-jobs/${id}/process`, "POST")) as unknown as OcrJobRow;
          upsert(res);
          if (res.status === "done") onFiled();
        } catch (err) {
          setJobs((prev) => prev.map((j) => (j.id === id
            ? { ...j, status: "error", error: err instanceof Error ? err.message : "Failed" } : j)));
        }
      }
    };

    try {
      await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    } finally {
      runningRef.current = false;
      setRunning(false);
      refresh();
    }
  }, [slug, upsert, onFiled, refresh]);

  /** Every job still sitting in "queued" belongs in the drain queue — the ones
   *  just uploaded, and any orphaned by a reload or a tab closed mid-batch.
   *  Without this they stay queued forever and the progress bar stalls. */
  useEffect(() => {
    const fresh = jobs
      // "processing" counts too: this session never enqueued it, so it was
      // left mid-read by a closed tab. The server 409s if it really is live.
      .filter((j) => (j.status === "queued" || j.status === "processing") && !enqueuedRef.current.has(j.id))
      .map((j) => j.id);
    if (!fresh.length) return;
    for (const id of fresh) enqueuedRef.current.add(id);
    queueRef.current = [...queueRef.current, ...fresh];
    void drain();
  }, [jobs, drain]);

  /** Reject what the server would reject anyway, before anything is sent —
   *  except size. A scan over the cap gets rasterised down in the browser
   *  instead of bounced, so nobody has to go hunt for a smaller copy of the
   *  same report. */
  async function addFiles(incoming: File[]) {
    const ok: File[] = [];
    try {
      for (const f of incoming) {
        if (!ACCEPTED.some((t) => f.type === t)) {
          toast.error(`${f.name} skipped — not a PDF or photo`);
          continue;
        }
        if (f.size <= MAX_FILE_BYTES) { ok.push(f); continue; }
        setShrinking(f.name);
        let small: File | null = null;
        try {
          small = await shrinkToFit(f, MAX_FILE_BYTES);
        } catch (err) {
          console.error("compression failed", f.name, err);
        }
        if (!small) {
          toast.error(`${f.name} skipped — ${fmtBytes(f.size)}, and compressing it still left it over 10 MB`);
          continue;
        }
        toast.success(`${f.name} compressed — ${fmtBytes(f.size)} → ${fmtBytes(small.size)}`);
        ok.push(small);
      }
    } finally {
      setShrinking(null);
    }
    setFiles((prev) => {
      const merged = [...prev, ...ok];
      if (merged.length > MAX_BATCH) {
        toast.error(`Only the first ${MAX_BATCH} files were kept`);
        return merged.slice(0, MAX_BATCH);
      }
      return merged;
    });
  }

  async function startUpload() {
    if (!controlId || !files.length) return;
    setUploading(true);
    setUploaded(0);
    // One request per file: a 30-file batch in a single multipart body blows
    // past the platform's request-size limit and fails wholesale with a 413.
    // Per-file also means a bad file can't sink the rest of the batch.
    const batchId = crypto.randomUUID().replace(/-/g, "").slice(0, 24);
    const queued: OcrJobRow[] = [];
    const failures: string[] = [];
    const stuck: File[] = []; // files that failed — kept in the picker so Upload retries them
    try {
      for (const [i, f] of files.entries()) {
        try {
          const form = new FormData();
          form.set("controlId", controlId);
          form.set("batchId", batchId);
          form.append("files", f);
          const res = (await apiUpload(`/api/projects/${slug}/ocr-jobs`, form)) as unknown as {
            jobs: OcrJobRow[]; rejected: { filename: string; reason: string }[];
          };
          queued.push(...res.jobs);
          // The queue effect picks these up, so reading starts on file 1
          // while the rest are still uploading.
          setJobs((prev) => [...res.jobs, ...prev]);
          for (const r of res.rejected) failures.push(`${r.filename} — ${r.reason}`);
          if (i === 0 && res.jobs.length) setLane("active");
        } catch (err) {
          failures.push(`${f.name} — ${err instanceof Error ? err.message : "upload failed"}`);
          stuck.push(f);
        }
        setUploaded(i + 1);
      }

      setFiles(stuck);
      if (fileRef.current) fileRef.current.value = "";
      if (queued.length) {
        setLane("active");
        toast.success(`${queued.length} file(s) queued — reading now`);
      }
      if (failures.length) {
        toast.error(`${failures.length} file(s) couldn't be uploaded`, {
          description: failures.slice(0, 3).join(" · ") + (failures.length > 3 ? ` · +${failures.length - 3} more` : ""),
        });
      }
    } finally {
      setUploading(false);
    }
  }

  function retry(job: OcrJobRow) {
    enqueuedRef.current.delete(job.id);
    setJobs((prev) => prev.map((j) => (j.id === job.id ? { ...j, status: "queued", error: undefined } : j)));
  }

  /** Everything the AI couldn't read or match, back into the queue in one go
   *  — after a reader fix, nobody should have to click Retry fifty times. */
  const retryable = jobs.filter((j) => j.status === "error" || j.status === "needs_review");
  function retryAll() {
    for (const j of retryable) enqueuedRef.current.delete(j.id);
    const ids = new Set(retryable.map((j) => j.id));
    setJobs((prev) => prev.map((j) => (ids.has(j.id) ? { ...j, status: "queued", error: undefined } : j)));
    setLane("active");
    toast.success(`${retryable.length} file(s) queued again`);
  }

  async function assign(job: OcrJobRow, employeeId: string) {
    setBusyJob(job.id);
    try {
      const res = (await apiSend(`/api/projects/${slug}/ocr-jobs/${job.id}`, "PATCH", { employeeId })) as unknown as OcrJobRow;
      upsert(res);
      onFiled();
      toast.success(`Filed for ${res.employeeName}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed");
    } finally { setBusyJob(null); }
  }

  async function dismiss(job: OcrJobRow) {
    setBusyJob(job.id);
    try {
      const res = (await apiSend(`/api/projects/${slug}/ocr-jobs/${job.id}`, "PATCH", { action: "dismiss" })) as unknown as OcrJobRow;
      upsert(res);
      toast.success(`${job.filename} dismissed`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed");
    } finally { setBusyJob(null); }
  }

  const visible = useMemo(() => {
    const live = jobs.filter((j) => j.status !== "dismissed");
    if (lane === "active") return live.filter((j) => j.status === "queued" || j.status === "processing");
    if (lane === "done") return live.filter((j) => j.status === "done" && !j.anomalies.length);
    if (lane === "attention") return live.filter((j) =>
      j.status === "needs_review" || j.status === "error" || (j.status === "done" && j.anomalies.length > 0));
    return jobs;
  }, [jobs, lane]);

  const counts = useMemo(() => {
    const live = jobs.filter((j) => j.status !== "dismissed");
    return {
      active: live.filter((j) => j.status === "queued" || j.status === "processing").length,
      done: live.filter((j) => j.status === "done" && !j.anomalies.length).length,
      attention: live.filter((j) => j.status === "needs_review" || j.status === "error" || (j.status === "done" && j.anomalies.length > 0)).length,
      all: jobs.length,
    };
  }, [jobs]);

  const batchTotal = jobs.filter((j) => ["queued", "processing", "done", "needs_review", "error"].includes(j.status)).length;
  const batchDone = jobs.filter((j) => ["done", "needs_review", "error"].includes(j.status)).length;
  const pct = batchTotal ? Math.round((batchDone / batchTotal) * 100) : 0;

  return (
    <div className="space-y-4">
      {canRecord ? (
        <Card className="p-4">
          <div className="grid gap-3 sm:grid-cols-[minmax(0,260px)_1fr]">
            <div className="space-y-1.5">
              <HintLabel label="Compliance category *">
                <p>Which check every file in this batch is for. For an expiry control the expiry date must be printed on the document.</p>
              </HintLabel>
              <Select value={controlId} onValueChange={setControlId}>
                <SelectTrigger><SelectValue placeholder="Which check are these?" /></SelectTrigger>
                <SelectContent>
                  {controls.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name} · {c.expiryBased ? "expiry read from document" : c.adHoc ? "as needed" : c.surprise?.enabled ? "random" : c.oneTime ? "one-time" : `every ${c.frequencyDays}d`}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-[11px] text-muted-foreground">
                The team member is found automatically from each document — you never pick names.
              </p>
            </div>

            <div
              onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault(); setDragging(false);
                void addFiles(Array.from(e.dataTransfer.files));
              }}
              className={cn(
                "flex min-h-28 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed p-4 text-center transition-colors",
                dragging ? "border-primary bg-primary/5" : "hover:bg-muted/40"
              )}
              onClick={() => fileRef.current?.click()}
            >
              {shrinking ? <Loader2 className="size-5 animate-spin text-primary" />
                : <UploadCloud className="size-5 text-muted-foreground" />}
              <div className="text-sm font-medium">
                {shrinking ? `Compressing ${shrinking}…`
                  : files.length ? `${files.length} file(s) ready`
                  : "Drop documents here, or click to browse"}
              </div>
              <div className="text-[11px] text-muted-foreground">
                PDFs and photos, up to 50 files · multi-page PDFs fine · anything
                over 10 MB is compressed here before it uploads
              </div>
              <input ref={fileRef} type="file" multiple hidden accept=".pdf,.jpg,.jpeg,.png,.webp"
                onChange={(e) => void addFiles(Array.from(e.target.files ?? []))} />
            </div>
          </div>

          {files.length ? (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {files.map((f, i) => (
                <Badge key={`${f.name}_${i}`} variant="secondary" className="gap-1 font-normal">
                  <FileText className="size-3" /> {f.name}
                  <button type="button" className="ml-1 text-muted-foreground hover:text-destructive"
                    onClick={(e) => { e.stopPropagation(); setFiles((p) => p.filter((_, j) => j !== i)); }}>×</button>
                </Badge>
              ))}
            </div>
          ) : null}

          <div className="mt-3 flex items-center gap-2">
            <Button className="press-scale" disabled={uploading || !!shrinking || !controlId || !files.length} onClick={startUpload}>
              {uploading ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
              {uploading ? `Uploading ${uploaded}/${files.length}…` : "Upload & auto-detect"}
            </Button>
            {files.length ? (
              <Button variant="ghost" onClick={() => { setFiles([]); if (fileRef.current) fileRef.current.value = ""; }}>Clear</Button>
            ) : null}
            <InfoHint title="Upload & auto-detect">
              <p>The AI reads name, date, result, expiry and AI rule, and files it when the best roster match is ≥60% and clearly ahead. Otherwise it lands in <b>Needs attention</b>.</p>
            </InfoHint>
          </div>

          {running || batchTotal > batchDone ? (
            <div className="mt-3 space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-1 font-medium">
                  Reading documents — {batchDone} of {batchTotal}
                  <InfoHint title="Reading documents">
                    <p>{batchDone} of {batchTotal} non-dismissed files finished. Reading runs in this tab, so closing it pauses the queue.</p>
                  </InfoHint>
                </span>
                <span className="tabular-nums text-muted-foreground">{pct}%</span>
              </div>
              <Progress value={pct} />
              <p className="text-[11px] text-muted-foreground">
                Reading {CONCURRENCY} files at a time. Leave this tab open until it finishes.
              </p>
            </div>
          ) : null}
        </Card>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Tabs value={lane} onValueChange={(v) => setLane(v as typeof lane)}>
            <TabsList className="h-auto flex-wrap">
              {LANES.map((l) => (
                <TabsTrigger key={l.key} value={l.key}>{l.label} ({counts[l.key]})</TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <InfoHint title="Upload lanes">
            <p><b>Needs attention</b> = no clear match, unreadable, or filed with a warning. &ldquo;Matched N%&rdquo; is the name&rsquo;s similarity to the roster.</p>
          </InfoHint>
        </div>
        {canRecord && retryable.length > 1 ? (
          <Button variant="outline" size="sm" disabled={running || uploading} onClick={retryAll}>
            <RotateCw className="size-3.5" /> Retry all {retryable.length}
          </Button>
        ) : null}
      </div>

      {visible.length === 0 ? (
        <EmptyState icon={Sparkles} title={lane === "attention" ? "Nothing needs attention" : "No AI uploads yet"}
          description={lane === "attention"
            ? "Files the AI couldn't read or match will show up here."
            : "Pick a category above and drop in the documents — the AI reads each one and files the check."} />
      ) : (
        <div className="space-y-2">
          {visible.map((job, i) => {
            const meta = STATUS_META[job.status];
            const Icon = meta.icon;
            const eligible = employees;
            return (
              <BlurFade key={job.id} delay={Math.min(i * 0.03, 0.24)}>
                <Card className={cn("px-4 py-3", job.status === "dismissed" && "opacity-50")}>
                  <div className="flex flex-wrap items-start gap-3">
                    <div className={cn("mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted", meta.cls)}>
                      <Icon className={cn("size-4", job.status === "processing" && "animate-spin")} />
                    </div>

                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold">{job.filename}</span>
                        <Badge variant="outline" className="font-normal">{job.controlName}</Badge>
                        <span className={cn("text-xs font-medium", meta.cls)}>{meta.label}</span>
                        {job.status === "done" ? (
                          job.matchScore != null ? (
                            <Badge variant="outline" className="gap-1 border-violet-500/40 font-normal text-violet-700 dark:text-violet-300">
                              <Sparkles className="size-3" /> auto-matched
                            </Badge>
                          ) : (
                            <Badge variant="outline" className="gap-1 font-normal text-muted-foreground">
                              <UserSearch className="size-3" /> AI-read · you picked the person
                            </Badge>
                          )
                        ) : null}
                      </div>

                      {job.status === "done" ? (
                        <div className="text-xs text-muted-foreground">
                          {job.employeeName}
                          {job.matchScore != null ? (
                            <span className="text-[11px]"> (matched {Math.round(job.matchScore * 100)}%
                              {job.extraction?.subjectName ? ` from "${job.extraction.subjectName}"` : ""})</span>
                          ) : job.extraction?.subjectName ? (
                            <span className="text-[11px]"> (you assigned this; document reads &ldquo;{job.extraction.subjectName}&rdquo;)</span>
                          ) : " (you assigned this)"}
                          {" · "}{titleCase(job.result ?? "")} on {fmtDate(job.completedAt)}{job.expiresAt ? <> · expires <b>{fmtDate(job.expiresAt)}</b></> : null}
                          {" · "}{job.approvalStatus === "approved" ? "approved" : "pending senior review"}
                          {job.extraction?.referenceNumber ? ` · ref ${job.extraction.referenceNumber}` : ""}
                        </div>
                      ) : (
                        <div className="text-xs text-muted-foreground">
                          {fmtBytes(job.size)}
                          {job.extraction?.subjectName ? ` · document names "${job.extraction.subjectName}"` : ""}
                          {job.extraction?.documentType ? ` · ${job.extraction.documentType}` : ""}
                        </div>
                      )}

                      {job.error ? (
                        <div className="flex items-start gap-1.5 text-xs font-medium text-destructive">
                          <XCircle className="mt-0.5 size-3.5 shrink-0" /><span>{job.error}</span>
                        </div>
                      ) : null}

                      {job.anomalies.length ? (
                        <div className="flex items-start gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-400">
                          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                          <span>
                            {job.anomalies.join(" · ")}
                            {job.status === "needs_review" ? " — nothing was filed, so no one's compliance changed." : ""}
                          </span>
                        </div>
                      ) : null}

                      {job.extraction?.rule ? (
                        <div className={cn(
                          "flex items-start gap-1.5 text-xs font-medium",
                          job.extraction.rule.passed === false ? "text-destructive"
                            : job.extraction.rule.passed ? "text-emerald-600 dark:text-emerald-400"
                            : "text-amber-700 dark:text-amber-400"
                        )}>
                          <Sparkles className="mt-0.5 size-3.5 shrink-0" />
                          <span>
                            AI rule {job.extraction.rule.passed === false ? "NOT met" : job.extraction.rule.passed ? "met" : "could not be verified"}
                            {job.extraction.rule.comment ? ` — ${job.extraction.rule.comment}` : ""}
                            {job.extraction.rule.evidence ? ` (found: ${job.extraction.rule.evidence})` : ""}
                          </span>
                        </div>
                      ) : null}

                      {job.status === "needs_review" && canRecord ? (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          {!job.candidates.length && job.extraction?.subjectName ? (
                            <span className="text-[11px] text-muted-foreground">
                              Nobody on the roster is close to this name. If they&apos;re a new joiner,{" "}
                              <Link href={`/p/${slug}/roster`} className="font-medium text-primary hover:underline">
                                add them in Team &amp; Roster
                              </Link>{" "}
                              then hit Retry — or pick the right person below.
                            </span>
                          ) : null}
                          {job.candidates.length ? (
                            <>
                              <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
                                Closest matches:
                                <InfoHint title="Closest matches">
                                  <p>Up to 3 roster names at least 45% similar to the document&rsquo;s name. None was a clear winner, so nothing was filed.</p>
                                </InfoHint>
                              </span>
                              {job.candidates.map((c) => (
                                <Button key={c.employeeId} size="sm" variant="outline" className="h-7 gap-1"
                                  disabled={busyJob === job.id}
                                  onClick={() => assign(job, c.employeeId)}>
                                  {c.name} <span className="text-[10px] text-muted-foreground">{Math.round(c.score * 100)}%</span>
                                  <ChevronRight className="size-3" />
                                </Button>
                              ))}
                            </>
                          ) : null}
                          <Select disabled={busyJob === job.id} onValueChange={(v) => assign(job, v)}>
                            <SelectTrigger className="h-7 w-52 text-xs"><SelectValue placeholder="Pick team member…" /></SelectTrigger>
                            <SelectContent>
                              {eligible.map((e) => (
                                <SelectItem key={e.id} value={e.id}>{e.name} · {e.jobRole}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                      ) : null}
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      <Button asChild variant="outline" size="sm" className="h-7">
                        <a href={`/api/projects/${slug}/ocr-jobs/${job.id}/file`} target="_blank" rel="noreferrer">
                          <FileText className="size-3.5" /> View
                        </a>
                      </Button>
                      {canRecord && (job.status === "error" || job.status === "needs_review") ? (
                        <Button variant="outline" size="sm" className="h-7" disabled={busyJob === job.id || running}
                          onClick={() => retry(job)}>
                          <RotateCw className="size-3.5" /> Retry
                        </Button>
                      ) : null}
                      {canRecord && job.status !== "done" && job.status !== "dismissed" && job.status !== "processing" ? (
                        <Button variant="ghost" size="sm" className="h-7 text-destructive hover:bg-destructive/10"
                          disabled={busyJob === job.id} onClick={() => dismiss(job)}>
                          <Trash2 className="size-3.5" />
                        </Button>
                      ) : null}
                    </div>
                  </div>
                </Card>
              </BlurFade>
            );
          })}
        </div>
      )}
    </div>
  );
}
