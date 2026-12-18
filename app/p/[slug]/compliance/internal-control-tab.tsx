"use client";

import { useState } from "react";
import { toast } from "sonner";
import {
  ClipboardCheck, Loader2, CheckCircle2, Flag, Clock3, AlertTriangle, Paperclip, Settings2, Upload,
} from "lucide-react";
import { useApi, apiSend } from "@/hooks/use-api";
import { EmptyState } from "@/components/shared/empty-state";
import { PageSkeleton, LoadError } from "@/components/shared/loading";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { BlurFade } from "@/components/ui/blur-fade";
import { fmtDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { RecordCheckDialog, type RecordTarget } from "./record-dialog";
import { HintLabel } from "./control-dialog";
import { InfoHint } from "@/components/shared/info-hint";

type ItemStatus = "pending" | "validated" | "flagged";

type AuditKind = "compliance" | "attendance" | "leave";

interface AuditItem {
  kind: AuditKind;
  recordId: string; controlId?: string; controlName: string;
  employeeId: string; employeeName: string;
  detail: string;
  completedAt?: string; result?: string; documentId?: string;
  auditDocumentId?: string;
  status: ItemStatus; validatedByName?: string; validatedAt?: string; note?: string;
}

interface AuditState {
  config: { enabled: boolean; percent: number; weekday: number };
  nextDueOn: string | null;
  batch: null | {
    id: string; drawnOn: string; dueBy: string; poolSize: number;
    automatic: boolean; overdue: boolean; items: AuditItem[];
    counts: Record<ItemStatus, number>;
  };
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** Blue/green/violet — validated colourblind-safe (worst adjacent deutan
 *  ΔE 23.6). Each badge also carries its word, so hue is never alone. */
const KIND_META: Record<AuditKind, { label: string; cls: string }> = {
  compliance: { label: "Compliance", cls: "border-[#2a78d6]/40 bg-[#2a78d6]/10 text-[#1f5ea8] dark:text-[#7fb2f0]" },
  attendance: { label: "Attendance", cls: "border-[#0ca30c]/40 bg-[#0ca30c]/10 text-[#0a7a0a] dark:text-[#5fd35f]" },
  leave: { label: "Leave", cls: "border-[#a855c7]/40 bg-[#a855c7]/10 text-[#8134a0] dark:text-[#cf9ce4]" },
};

const STATUS_META: Record<ItemStatus, { label: string; icon: typeof Clock3; cls: string }> = {
  pending: { label: "Awaiting review", icon: Clock3, cls: "text-amber-600 dark:text-amber-400" },
  validated: { label: "Validated", icon: CheckCircle2, cls: "text-emerald-600 dark:text-emerald-400" },
  flagged: { label: "Flagged", icon: Flag, cls: "text-destructive" },
};

export function InternalControlTab({ slug, canRecord }: { slug: string; canRecord: boolean }) {
  const { data, error, loading, refresh } = useApi<AuditState>(`/api/projects/${slug}/compliance-audit`);
  const [savingSettings, setSavingSettings] = useState(false);
  const [drawing, setDrawing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [flagging, setFlagging] = useState<AuditItem | null>(null);
  const [flagNote, setFlagNote] = useState("");
  /** Same dialog the compliance matrix opens: full history, the evidence
   *  document, and an upload if the sampled record needs replacing. */
  const [inspecting, setInspecting] = useState<RecordTarget | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [percent, setPercent] = useState(20);
  const [weekday, setWeekday] = useState(1);

  function openSettings() {
    setPercent(data?.config.percent ?? 20);
    setWeekday(data?.config.weekday ?? 1);
    setSettingsOpen(true);
  }

  async function saveSettings(enabled: boolean) {
    setSavingSettings(true);
    try {
      await apiSend(`/api/projects/${slug}/compliance-audit/settings`, "PATCH", { enabled, percent, weekday });
      toast.success(enabled ? "Internal control tests enabled" : "Internal control tests disabled");
      setSettingsOpen(false);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save");
    } finally {
      setSavingSettings(false);
    }
  }

  async function drawNow() {
    if (!confirm("Draw this week's internal control round now? A random sample across compliance, attendance and leave will need re-checking.")) return;
    setDrawing(true);
    try {
      await apiSend(`/api/projects/${slug}/compliance-audit`, "POST");
      toast.success("Internal control round drawn");
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to draw");
    } finally {
      setDrawing(false);
    }
  }

  /** Manual evidence for one sampled row: upload the file, then attach it to
   *  the audit item. Deliberately independent of validate/flag so a reviewer
   *  can file the document first and decide afterwards. */
  async function uploadFor(item: AuditItem, file: File) {
    if (!data?.batch) return;
    setBusyId(item.recordId);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("title", `Internal control — ${item.controlName} — ${item.employeeName}`);
      fd.append("employeeId", item.employeeId);
      if (item.controlId) fd.append("controlId", item.controlId);
      const res = await fetch(`/api/projects/${slug}/documents`, { method: "POST", body: fd });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.error ?? "Upload failed");
      await apiSend(`/api/projects/${slug}/compliance-audit`, "PATCH", {
        batchId: data.batch.id, recordId: item.recordId, action: "attach",
        documentId: body.id ?? body.documentId,
      });
      toast.success(`Attached to ${item.employeeName} — ${item.controlName}`);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setBusyId(null);
    }
  }

  async function validate(item: AuditItem) {
    if (!data?.batch) return;
    setBusyId(item.recordId);
    try {
      await apiSend(`/api/projects/${slug}/compliance-audit`, "PATCH", {
        batchId: data.batch.id, recordId: item.recordId, action: "validate",
      });
      toast.success(`${item.employeeName} — ${item.controlName} checks out`);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed");
    } finally {
      setBusyId(null);
    }
  }

  /** Confirm everything still pending, one call at a time so a failure
   *  stops at that item instead of half-applying the round. */
  async function validateAll() {
    if (!data?.batch) return;
    const pending = data.batch.items.filter((i) => i.status === "pending");
    if (!pending.length) return;
    if (!confirm(`Confirm all ${pending.length} remaining record${pending.length === 1 ? "" : "s"} as genuine? Check them first — this signs them off in your name.`)) return;
    setBusyId("all");
    let ok = 0;
    const failed: string[] = [];
    for (const item of pending) {
      try {
        await apiSend(`/api/projects/${slug}/compliance-audit`, "PATCH", {
          batchId: data.batch.id, recordId: item.recordId, action: "validate",
        });
        ok++;
      } catch (err) {
        failed.push(`${item.employeeName} — ${err instanceof Error ? err.message : "failed"}`);
      }
    }
    setBusyId(null);
    refresh();
    if (ok) toast.success(`${ok} record${ok === 1 ? "" : "s"} confirmed genuine`);
    if (failed.length) toast.error(`${failed.length} couldn't be confirmed`, { description: failed.slice(0, 3).join(" · ") });
  }

  async function submitFlag(e: React.FormEvent) {
    e.preventDefault();
    if (!data?.batch || !flagging) return;
    setBusyId(flagging.recordId);
    try {
      await apiSend(`/api/projects/${slug}/compliance-audit`, "PATCH", {
        batchId: data.batch.id, recordId: flagging.recordId, action: "flag", note: flagNote || undefined,
      });
      toast.success(`Flagged — sent back for senior review`);
      setFlagging(null);
      setFlagNote("");
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed");
    } finally {
      setBusyId(null);
    }
  }

  if (loading) return <PageSkeleton />;
  if (error || !data) return <LoadError message={error ?? "Failed to load"} onRetry={refresh} />;

  const settingsCard = canRecord ? (
    <Card className="p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-1.5 text-sm font-semibold">
            <ClipboardCheck className="size-4 text-primary" /> Internal control tests
            <InfoHint title="Internal control tests">
              <p>A weekly spot-check of records <b>already on file</b>, drawn on the chosen weekday. Each round is due 7 days after it is drawn; no cooldown.</p>
            </InfoHint>
          </div>
          <p className="text-xs text-muted-foreground">
            Every week, managers re-check a random {data.config.percent}% of everything on file — compliance
            records, attendance and decided leave, drawn from one pool so the sample is random across all of
            them. Confirm each row is genuine, and upload supporting evidence where you have it.
            {data.config.enabled && data.nextDueOn ? ` Next round: ${fmtDate(data.nextDueOn)} (${WEEKDAYS[data.config.weekday]}s).` : ""}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {data.config.enabled && canRecord ? (
            <Button variant="outline" size="sm" disabled={drawing} onClick={drawNow}>
              {drawing ? <Loader2 className="size-3.5 animate-spin" /> : <ClipboardCheck className="size-3.5" />}
              Draw now
            </Button>
          ) : null}
          <Button variant="outline" size="sm" onClick={openSettings}>
            <Settings2 className="size-3.5" /> {data.config.enabled ? "Settings" : "Enable"}
          </Button>
        </div>
      </div>
    </Card>
  ) : null;

  if (!data.config.enabled) {
    return (
      <div className="space-y-4">
        {settingsCard}
        <EmptyState icon={ClipboardCheck} title="Internal control tests are off"
          description={canRecord
            ? "Turn them on above to start weekly QA sampling of compliance records."
            : "Ask a compliance manager to enable weekly internal control tests."} />
        {settingsDialog()}
      </div>
    );
  }

  const batch = data.batch;

  return (
    <div className="space-y-4">
      {settingsCard}

      {!batch ? (
        <EmptyState icon={ClipboardCheck} title="No round drawn yet"
          description="The weekly sweep will draw one automatically, or draw one now above." />
      ) : (
        <BlurFade>
          <Card className="p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 text-xs text-muted-foreground">
                <span>
                  Round drawn {fmtDate(batch.drawnOn)} {batch.automatic ? "automatically" : "by hand"} ·{" "}
                  {batch.items.length} of {batch.poolSize} records sampled · due {fmtDate(batch.dueBy)}
                </span>
                <InfoHint title="This round">
                  <p><b>{batch.poolSize}</b> = everything sampleable for active members (latest compliance records, 90 days of attendance, decided leave). <b>{batch.items.length}</b> = the weekly % of that, rounded up, picked at random.</p>
                </InfoHint>
              </div>
              {batch.overdue ? (
                <span className="flex items-center gap-1">
                  <Badge variant="destructive" className="gap-1">
                    <AlertTriangle className="size-3" /> Overdue
                  </Badge>
                  <InfoHint title="Overdue">
                    <p>The due date has passed and some rows are still awaiting review.</p>
                  </InfoHint>
                </span>
              ) : null}
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
              {(["pending", "validated", "flagged"] as const).map((s) => (
                <span key={s} className={cn(
                  "flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-semibold",
                  batch.counts[s] ? STATUS_META[s].cls : "text-muted-foreground/60"
                )}>
                  {STATUS_META[s].label} <span className="tabular-nums">{batch.counts[s]}</span>
                </span>
              ))}
              <InfoHint title="Round progress">
                <p><b>Awaiting review</b> — not checked yet; <b>Validated</b> — confirmed genuine; <b>Flagged</b> — reported as not genuine.</p>
              </InfoHint>
              {canRecord && batch.counts.pending ? (
                <Button size="sm" className="press-scale ml-auto h-7 bg-emerald-600 text-white hover:bg-emerald-700"
                  disabled={busyId === "all"} onClick={validateAll}>
                  {busyId === "all" ? <Loader2 className="size-3.5 animate-spin" /> : <CheckCircle2 className="size-3.5" />}
                  Confirm all {batch.counts.pending} genuine
                </Button>
              ) : null}
            </div>
            {canRecord && batch.items.length ? (
              <p className="mt-2 text-[11px] text-muted-foreground">
                Every row is a real record already on file — compliance, attendance or leave, drawn at random across all of them.
                Check it, upload evidence if you have it, then confirm or flag. Compliance rows also open in full when clicked.
                <InfoHint title="Row buttons" className="ml-1 align-middle">
                  <p><b>On file</b> is the record&rsquo;s document; <b>My upload</b> is evidence added in this check. <b>Checks out</b> confirms it is genuine; <b>Flag</b> says it isn&rsquo;t.</p>
                </InfoHint>
              </p>
            ) : null}

            {batch.items.length === 0 ? (
              <p className="mt-3 text-xs text-muted-foreground">Nothing was on file to sample this round.</p>
            ) : (
              <div className="mt-3 space-y-2">
                {batch.items.map((item, i) => {
                  const meta = STATUS_META[item.status];
                  const Icon = meta.icon;
                  return (
                    <BlurFade key={item.recordId} delay={Math.min(i * 0.03, 0.24)}>
                      <div className={cn(
                        "flex flex-wrap items-center gap-3 rounded-lg border px-3 py-2.5 transition-colors",
                        canRecord && item.kind === "compliance" && "cursor-pointer hover:bg-muted/30"
                      )}
                        onClick={canRecord && item.kind === "compliance" && item.controlId ? () => setInspecting({
                          controlId: item.controlId!, controlName: item.controlName,
                          employeeId: item.employeeId, employeeName: item.employeeName,
                        }) : undefined}
                        title={canRecord && item.kind === "compliance"
                          ? "Open to check the record and upload a replacement if needed" : undefined}
                      >
                        <div className={cn("flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted", meta.cls)}>
                          <Icon className="size-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2 text-sm">
                            {/* Which protocol this row came from — the word carries
                                it, the colour only reinforces. */}
                            <Badge variant="outline" className={cn("h-5 px-1.5 text-[10px] font-semibold", KIND_META[item.kind].cls)}>
                              {KIND_META[item.kind].label}
                            </Badge>
                            <span className="font-semibold">{item.employeeName}</span>
                          </div>
                          <div className="text-xs text-muted-foreground">{item.detail}</div>
                          {item.status !== "pending" ? (
                            <div className="text-xs text-muted-foreground">
                              {item.status === "flagged" ? "Flagged" : "Validated"} by {item.validatedByName ?? "—"}
                              {item.validatedAt ? ` · ${fmtDate(item.validatedAt)}` : ""}
                              {item.note ? ` · “${item.note}”` : ""}
                            </div>
                          ) : null}
                        </div>
                        {/* Buttons act on their own — the row click behind
                            them opens the record instead. */}
                        <div className="flex shrink-0 flex-wrap items-center gap-1.5"
                          onClick={(ev) => ev.stopPropagation()}>
                          {item.documentId ? (
                            <Button asChild variant="outline" size="sm" className="h-7">
                              <a href={`/api/projects/${slug}/documents/${item.documentId}`} target="_blank" rel="noreferrer">
                                <Paperclip className="size-3.5" /> On file
                              </a>
                            </Button>
                          ) : null}
                          {item.auditDocumentId ? (
                            <Button asChild variant="outline" size="sm" className="h-7 border-primary/40 text-primary">
                              <a href={`/api/projects/${slug}/documents/${item.auditDocumentId}`} target="_blank" rel="noreferrer">
                                <Paperclip className="size-3.5" /> My upload
                              </a>
                            </Button>
                          ) : null}
                          {!item.documentId && !item.auditDocumentId ? (
                            <span className="text-[11px] text-muted-foreground">No document</span>
                          ) : null}
                          {/* Manual upload — works on any row, any protocol, and
                              stays available after the row has been decided. */}
                          {canRecord ? (
                            <Button asChild size="sm" variant="outline" className="h-7 cursor-pointer"
                              disabled={busyId === item.recordId}>
                              <label>
                                {busyId === item.recordId
                                  ? <Loader2 className="size-3.5 animate-spin" />
                                  : <Upload className="size-3.5" />}
                                {item.auditDocumentId ? "Replace" : "Upload"}
                                <input type="file" className="hidden"
                                  accept=".pdf,.png,.jpg,.jpeg,.webp,.heic,.doc,.docx"
                                  onChange={(ev) => {
                                    const f = ev.target.files?.[0];
                                    ev.target.value = "";
                                    if (f) uploadFor(item, f);
                                  }} />
                              </label>
                            </Button>
                          ) : null}
                          {canRecord && item.status === "pending" ? (
                            <>
                              <Button size="sm" className="h-7 press-scale bg-emerald-600 text-white hover:bg-emerald-700"
                                disabled={busyId === item.recordId} onClick={() => validate(item)}>
                                {busyId === item.recordId ? <Loader2 className="size-3.5 animate-spin" /> : <CheckCircle2 className="size-3.5" />}
                                Checks out
                              </Button>
                              <Button size="sm" variant="outline" className="h-7 text-destructive hover:bg-destructive/10"
                                disabled={busyId === item.recordId} onClick={() => setFlagging(item)}>
                                <Flag className="size-3.5" /> Flag
                              </Button>
                            </>
                          ) : null}
                        </div>
                      </div>
                    </BlurFade>
                  );
                })}
              </div>
            )}
          </Card>
        </BlurFade>
      )}

      {settingsDialog()}

      <RecordCheckDialog slug={slug} target={inspecting}
        onOpenChange={(o) => !o && setInspecting(null)} onSaved={refresh} />

      <Dialog open={!!flagging} onOpenChange={(o) => !o && setFlagging(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Flag this document</DialogTitle>
            <DialogDescription>
              {flagging ? <>{flagging.employeeName} — {flagging.controlName}</> : null}. The record is sent back to
              senior review, same as any other compliance anomaly.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={submitFlag} className="space-y-3">
            <div className="space-y-1.5">
              <HintLabel label="What's wrong with it?">
                <p>Optional; saved on the round and in the audit log. Flagged compliance and attendance go back to review; flagged leave keeps its approval.</p>
              </HintLabel>
              <Textarea rows={3} value={flagNote} onChange={(e) => setFlagNote(e.target.value)}
                placeholder="e.g. Document doesn't match our lab's format, name/date don't line up, looks altered…" />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setFlagging(null)}>Cancel</Button>
              <Button type="submit" variant="destructive" disabled={busyId === flagging?.recordId} className="press-scale">
                {busyId === flagging?.recordId ? <Loader2 className="size-4 animate-spin" /> : <Flag className="size-4" />}
                Flag &amp; send for review
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );

  function settingsDialog() {
    return (
      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Internal control tests</DialogTitle>
            <DialogDescription>
              Weekly QA sample drawn at random across everything on file — compliance records, attendance
              and decided leave — for every team member.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <HintLabel label="% sampled per week" className="text-xs">
                  <p>Share of everything on file picked each round, rounded up, at least 1. E.g. {percent}% of 200 records = {Math.max(1, Math.ceil((200 * percent) / 100))}.</p>
                </HintLabel>
                <Input type="number" min={1} max={100} value={percent}
                  onChange={(e) => setPercent(Math.min(100, Math.max(1, Number(e.target.value) || 1)))} />
              </div>
              <div className="space-y-1.5">
                <HintLabel label="Draws on" className="text-xs">
                  <p>The weekday the daily sweep draws the automatic round.</p>
                </HintLabel>
                <select className="h-9 w-full rounded-md border bg-background px-2 text-sm"
                  value={weekday} onChange={(e) => setWeekday(Number(e.target.value))}>
                  {WEEKDAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}
                </select>
              </div>
            </div>
            <p className="text-[11px] text-muted-foreground">
              Each round is due back in a week. No cooldown — the same record can come up again next week; this is
              a spot-check, not a rotation.
            </p>
          </div>
          <DialogFooter className="gap-2 sm:justify-between">
            {data?.config.enabled ? (
              <Button type="button" variant="ghost" className="text-destructive hover:bg-destructive/10"
                disabled={savingSettings} onClick={() => saveSettings(false)}>
                Turn off
              </Button>
            ) : <span />}
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={() => setSettingsOpen(false)}>Cancel</Button>
              <Button type="button" disabled={savingSettings} className="press-scale" onClick={() => saveSettings(true)}>
                {savingSettings ? <Loader2 className="size-4 animate-spin" /> : null}
                {data?.config.enabled ? "Save" : "Enable"}
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }
}
