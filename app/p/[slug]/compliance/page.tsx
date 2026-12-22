"use client";

import { use, useMemo, useState } from "react";
import { toast } from "sonner";
import { Plus, ShieldCheck, Pencil, Power, Download, Clock3, Sparkles, Paperclip, Dices, ClipboardCheck, X } from "lucide-react";
import { useApi, apiSend } from "@/hooks/use-api";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { PageSkeleton, LoadError } from "@/components/shared/loading";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { BlurFade } from "@/components/ui/blur-fade";
import { CsvImportDialog, type ImportResult } from "@/components/shared/csv-import-dialog";
import { cn } from "@/lib/utils";
import { fmtDate } from "@/lib/format";
import { InfoHint } from "@/components/shared/info-hint";
import { useFocusRow, FOCUS_RING } from "@/hooks/use-focus-row";
import { downloadCsv } from "@/lib/csv";
import { surpriseCadence, surpriseSummary } from "@/lib/surprise-label";
import { RecordCheckDialog, type RecordTarget } from "./record-dialog";
import { ControlDialog, type ControlRow } from "./control-dialog";
import { OcrTab } from "./ocr-tab";
import { SurpriseTab } from "./surprise-tab";
import { InternalControlTab } from "./internal-control-tab";
import { CompliancePending } from "./pending-dialog";

interface Matrix {
  employees: { id: string; name: string; ldap?: string; jobRole: string; status: string }[];
  controls: ControlRow[];
  allControls: ControlRow[];
  cells: Record<string, {
    status: string; lastCompletedAt?: string; lastResult?: string; nextDueAt?: string; daysLeft?: number; expiresAt?: string;
    hasPendingReview?: boolean; pendingCompletedAt?: string;
    documentId?: string; documentIsOlder?: boolean; documentAt?: string;
    surprisePending?: boolean; surpriseDrawnOn?: string; needsBaseline?: boolean; baselineOnly?: boolean;
    aiRule?: { result: string; comment?: string };
    pendingAiRule?: { result: string; comment?: string };
  }>;
  totals: Record<string, number>;
}

const STATUS_WORD: Record<string, string> = {
  valid: "valid", due_soon: "due-soon", overdue: "overdue", missing: "never-done",
};

/** Plain-English "how is this column worked out" for one control — mirrors
 *  the branches of computeCellStatus in lib/compliance.ts. */
function ControlHowItWorks({ c }: { c: ControlRow }) {
  return (
    <p>
      {c.adHoc ? (
        <><b>As needed</b>: nothing is ever due; the cell shows Done (or Failed) once a record is filed.</>
      ) : c.surprise?.enabled ? (
        <><b>Random</b>: {c.surprise.percent}% of the rotation drawn {surpriseCadence({ ...c.surprise, anchorDay: c.surprise.anchorDay ?? 1 })}; only those drawn owe a test, then can&rsquo;t be redrawn for {c.surprise.cooldownDays} days.</>
      ) : c.expiryBased ? (
        <><b>Expiry from document</b>: red within {c.dueSoonDays} days of the printed expiry, Expired after it.</>
      ) : c.oneTime ? (
        <><b>One-time</b>: one approved check stays valid for good; a fail shows Failed until redone.</>
      ) : (
        <><b>Every {c.frequencyDays} days</b> after the last approved check; amber from {c.dueSoonDays} days before, overdue after it or on a fail.</>
      )}{" "}
      Applies to {c.appliesToJobRoles.length ? `${c.appliesToJobRoles.join(", ")} only.` : "everyone on the active roster."}
    </p>
  );
}

/** ⓘ for a column of the "Totals by check" table. */
const TOTAL_HINTS: Record<string, React.ReactNode> = {
  Check: <p>One row per active control, most overdue or never done first. &ldquo;Need action&rdquo; = overdue + missing.</p>,
  Valid: <p>People whose latest approved check is in date — or, for a random check, who are tested/cleared.</p>,
  "Due soon": <p>Still valid but inside the control&rsquo;s warning window. For a random check: drawn, result not in, not yet due.</p>,
  Overdue: <p>Past the due date or expiry, or the latest approved result was a <b>fail</b>. For a random check: drawn and past due.</p>,
  Missing: <p>No approved record at all (Never done / Not on file / First-time test needed). Records awaiting review don&rsquo;t count yet.</p>,
  "N/A": <p>People the check doesn&rsquo;t cover, as-needed checks with nothing filed, and random checks where the person wasn&rsquo;t drawn.</p>,
  Tracked: <p>Valid + Due soon + Overdue + Missing — the people this check counts for.</p>,
  "% valid": <p>Valid ÷ Tracked, rounded to a whole number.</p>,
};

const CELL_STYLE: Record<string, string> = {
  valid: "bg-emerald-500/12 text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-300",
  due_soon: "bg-amber-500/15 text-amber-700 hover:bg-amber-500/30 dark:text-amber-300",
  overdue: "bg-red-500/15 text-red-700 hover:bg-red-500/30 dark:text-red-300",
  missing: "bg-rose-500/10 text-rose-600 hover:bg-rose-500/25 dark:text-rose-300",
  not_applicable: "bg-muted/40 text-muted-foreground/50",
};

export default function CompliancePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params);
  const { data, error, loading, refresh } = useApi<Matrix>(`/api/projects/${slug}/compliance?scope=compliance`);
  const { data: summary } = useApi<{ role: string; permissions?: string[] }>(`/api/projects/${slug}/summary`);

  const focusId = useFocusRow();
  const [tab, setTab] = useState("matrix");
  const [statusFilter, setStatusFilter] = useState("all");
  const [recording, setRecording] = useState<RecordTarget | null>(null);
  const [controlOpen, setControlOpen] = useState(false);
  const [editingControl, setEditingControl] = useState<ControlRow | null>(null);

  // Gate on the effective permission, not a hardcoded role list — so granting
  // manage:compliance to a role in /admin/rbac actually shows these controls.
  // (Falls back to the legacy role list for a stale client that predates the
  // permissions field being returned.)
  const canRecord = summary
    ? summary.permissions
      ? summary.permissions.includes("manage:compliance")
      : ["ADMIN", "PROGRAM_HEAD", "HR_COMPLIANCE"].includes(summary.role)
    : false;

  const jobRoles = useMemo(
    () => [...new Set((data?.employees ?? []).map((e) => e.jobRole))].sort(),
    [data]
  );

  const visibleEmployees = useMemo(() => {
    if (!data) return [];
    if (statusFilter === "all") return data.employees;
    return data.employees.filter((e) =>
      data.controls.some((c) => data.cells[`${c.id}_${e.id}`]?.status === statusFilter)
    );
  }, [data, statusFilter]);

  /** A selected status narrows the matrix to that status alone: rows without
   *  one drop out, checks without one drop out, and every surviving off-status
   *  cell greys out — so what's left on screen IS the filter. */
  const visibleControls = useMemo(() => {
    if (!data) return [];
    if (statusFilter === "all") return data.controls;
    return data.controls.filter((c) =>
      visibleEmployees.some((e) => data.cells[`${c.id}_${e.id}`]?.status === statusFilter)
    );
  }, [data, statusFilter, visibleEmployees]);

  const matchedCells = useMemo(() => {
    if (!data || statusFilter === "all") return 0;
    return visibleEmployees.reduce(
      (n, e) => n + visibleControls.filter((c) => data.cells[`${c.id}_${e.id}`]?.status === statusFilter).length,
      0
    );
  }, [data, statusFilter, visibleEmployees, visibleControls]);

  async function toggleControl(c: ControlRow) {
    try {
      await apiSend(`/api/projects/${slug}/controls/${c.id}`, "PATCH", { active: !c.active });
      toast.success(`${c.name} ${c.active ? "deactivated" : "activated"}`);
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed");
    }
  }

  if (loading) return <PageSkeleton />;
  if (error || !data) return <LoadError message={error ?? "Failed to load"} onRetry={refresh} />;

  const t = data.totals;
  const trackedChecks = t.valid + t.due_soon + t.overdue + t.missing;
  const compliancePct = trackedChecks ? Math.round((t.valid / trackedChecks) * 100) : 0;

  /** Per-control tally of the same cells the matrix above renders, so the two
   *  can never disagree. Worst-first: whatever needs the most work leads. */
  const byControl = data.controls
    .map((c) => {
      const counts = { valid: 0, due_soon: 0, overdue: 0, missing: 0, not_applicable: 0 };
      for (const e of data.employees) {
        const status = data.cells[`${c.id}_${e.id}`]?.status ?? "missing";
        counts[status as keyof typeof counts] = (counts[status as keyof typeof counts] ?? 0) + 1;
      }
      const applicable = counts.valid + counts.due_soon + counts.overdue + counts.missing;
      return {
        id: c.id, name: c.name, ...counts, applicable,
        needsAction: counts.overdue + counts.missing,
        pct: applicable ? Math.round((counts.valid / applicable) * 100) : 0,
      };
    })
    .sort((a, b) => b.needsAction - a.needsAction || a.name.localeCompare(b.name));

  return (
    <div>
      <PageHeader
        title="Compliance"
        description="Drug tests, MVR, BGV and custom controls — tracked per team member."
        info={<p>Each <b>control</b> is a check people must have (drug test, MVR…), tracked per active team member. A check only counts once it is <b>senior-approved</b>.</p>}
        actions={
          <>
            <CompliancePending slug={slug} data={data} canRecord={canRecord} onRecord={setRecording} />
            <Button variant="outline" onClick={() => downloadCsv(`${slug}-compliance-matrix.csv`, data.employees.map((e) => {
              const row: Record<string, string> = { Name: e.name, Role: e.jobRole };
              for (const c of data.controls) {
                const cell = data.cells[`${c.id}_${e.id}`];
                row[c.name] = cell?.status === "not_applicable" ? "N/A" : (cell?.status ?? "missing");
              }
              return row;
            }))}>
              <Download className="size-4" /> <span className="hidden sm:inline">Export CSV</span>
            </Button>
            {canRecord ? (
              <CsvImportDialog
                title="Import compliance checks"
                description="Bulk-record completed checks. Matched to team members by email or name, and to controls by key (see the Controls tab). Imports land pending senior review, same as recording one manually."
                templateHeaders={["employee", "controlKey", "completedAt", "result", "note"]}
                templateSample={{
                  employee: "jane@example.com", controlKey: "DRUG_TEST",
                  completedAt: "2026-08-01", result: "pass", note: "",
                }}
                normalizeRow={(r) => ({
                  employee: r.employee ?? r.email ?? r.name ?? "",
                  controlKey: r.controlkey ?? r.control ?? "",
                  completedAt: r.completedat ?? r.date ?? "",
                  result: r.result ?? "pass",
                  note: r.note ?? "",
                })}
                onSubmit={(rows) => apiSend(`/api/projects/${slug}/records/import`, "POST", { rows }) as unknown as Promise<ImportResult>}
                onSuccess={refresh}
              />
            ) : null}
            {canRecord ? (
              <Button variant="outline" className="press-scale" onClick={() => setTab("ai")}>
                <Sparkles className="size-4" /> <span className="hidden sm:inline">AI uploads</span>
              </Button>
            ) : null}
            {canRecord ? (
              <Button className="press-scale" onClick={() => { setEditingControl(null); setControlOpen(true); }}>
                <Plus className="size-4" /> New control
              </Button>
            ) : null}
          </>
        }
      />

      <Tabs value={tab} onValueChange={setTab} className="mb-4">
        <TabsList>
          <TabsTrigger value="matrix">Status matrix</TabsTrigger>
          <TabsTrigger value="controls">Controls ({data.allControls.length})</TabsTrigger>
          <TabsTrigger value="ai" className="gap-1"><Sparkles className="size-3.5" /> AI uploads</TabsTrigger>
          <TabsTrigger value="surprise" className="gap-1"><Dices className="size-3.5" /> Random tests</TabsTrigger>
          <TabsTrigger value="audit" className="gap-1"><ClipboardCheck className="size-3.5" /> Internal control</TabsTrigger>
        </TabsList>
      </Tabs>

      {tab === "ai" ? (
        <OcrTab slug={slug} canRecord={canRecord} controls={data.controls}
          employees={data.employees} onFiled={refresh} />
      ) : tab === "surprise" ? (
        <SurpriseTab slug={slug} canRecord={canRecord} onUpload={() => setTab("ai")} />
      ) : tab === "audit" ? (
        <InternalControlTab slug={slug} canRecord={canRecord} />
      ) : tab === "matrix" ? (
        data.controls.length === 0 ? (
          <EmptyState icon={ShieldCheck} title="No active controls"
            description="Create your first compliance control — e.g. a monthly drug test." />
        ) : (
          <>
          {/* Health strip — lives with the matrix it filters, and says plainly
              that the numbers are checks while the filter narrows people. */}
          <div className="mb-4 rounded-lg border bg-card px-3 py-2.5">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-xs font-semibold">
                {compliancePct}% of {trackedChecks} checks are valid
                <InfoHint title="Compliance health">
                  <p>Valid ÷ every applicable check (one per person per control), senior-approved records only. <b>Due soon</b> is inside the notice window; <b>Never done</b> has no record.</p>
                </InfoHint>
              </span>
              <span className="text-[11px] text-muted-foreground">
                {statusFilter === "all"
                  ? "Click a status to show only those checks"
                  : `Showing ${matchedCells} ${STATUS_WORD[statusFilter]} check${matchedCells === 1 ? "" : "s"} · ${visibleEmployees.length} of ${data.employees.length} people · ${visibleControls.length} of ${data.controls.length} checks`}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {(["valid", "due_soon", "overdue", "missing"] as const).map((s) => (
                <button key={s}
                  aria-pressed={statusFilter === s}
                  title={`${t[s] ?? 0} ${STATUS_WORD[s]} check${(t[s] ?? 0) === 1 ? "" : "s"} — click to show only those`}
                  onClick={() => setStatusFilter(statusFilter === s ? "all" : s)}
                  className={cn(
                    "press-scale flex items-center gap-1.5 rounded-full border px-3 py-1.5 font-semibold transition-colors",
                    statusFilter === s ? "border-primary bg-primary/10 ring-1 ring-primary/40" : "bg-card hover:bg-accent"
                  )}>
                  <StatusBadge status={s} />
                  <span className="tabular-nums">{t[s] ?? 0}</span>
                  <span className="font-normal text-muted-foreground">checks</span>
                </button>
              ))}
              {statusFilter !== "all" ? (
                <Button variant="ghost" size="sm" onClick={() => setStatusFilter("all")}>
                  <X className="size-3.5" /> Show everyone
                </Button>
              ) : null}
            </div>
          </div>
          <BlurFade>
            <Card className="overflow-hidden py-0">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] border-collapse text-sm">
                  <thead>
                    <tr className="border-b bg-muted/40">
                      <th className="sticky left-0 z-10 bg-muted/40 px-3 py-2.5 text-left font-semibold backdrop-blur">
                        <span className="inline-flex items-center gap-1">
                          Team member
                          <InfoHint title="Team member">
                            <p>Active roster members. A status filter hides people with no check in that status.</p>
                          </InfoHint>
                        </span>
                      </th>
                      {visibleControls.map((c) => (
                        <th key={c.id} className="px-2 py-2.5 text-center font-semibold">
                          <div className="flex items-center justify-center gap-1">
                            {c.name}
                            {c.aiRule ? (
                              <span title={`AI check on upload: ${c.aiRule}`}>
                                <Sparkles className="size-3 text-violet-500" />
                              </span>
                            ) : null}
                            <InfoHint title={c.name}><ControlHowItWorks c={c} /></InfoHint>
                          </div>
                          <div className="text-[10px] font-normal text-muted-foreground">
                            {c.adHoc ? "as needed"
                              : c.surprise?.enabled
                              ? `random · ${c.surprise.percent}% ${surpriseCadence({ ...c.surprise, anchorDay: c.surprise.anchorDay ?? 1 })}`
                              : c.expiryBased ? `expiry from document · red ${c.dueSoonDays}d before`
                              : c.oneTime ? "one-time" : `every ${c.frequencyDays}d`}
                          </div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {visibleEmployees.map((e) => (
                      <tr key={e.id} id={`focus-${e.id}`}
                        className={cn("border-b last:border-0 hover:bg-muted/20", focusId === e.id && FOCUS_RING)}>
                        <td className="sticky left-0 z-10 bg-card px-3 py-1.5">
                          <div className="text-[13px] font-medium">{e.name}</div>
                          {e.ldap ? <div className="text-[10px] text-muted-foreground">{e.ldap}</div> : null}
                          <div className="text-[10px] text-muted-foreground">{e.jobRole}</div>
                        </td>
                        {visibleControls.map((c) => {
                          const cell = data.cells[`${c.id}_${e.id}`];
                          // Every cell stays recordable for anyone who may record —
                          // a "—" means nothing is due, never that nothing may be filed.
                          const covers = !c.appliesToJobRoles.length || c.appliesToJobRoles.includes(e.jobRole);
                          const clickable = canRecord;
                          const hint = [
                            c.expiryBased && cell?.expiresAt
                              ? `Issued ${fmtDate(cell.lastCompletedAt)} · expires ${fmtDate(cell.expiresAt)}${(cell.daysLeft ?? 0) < 0 ? ` — EXPIRED ${Math.abs(cell.daysLeft ?? 0)} days ago` : ` — ${cell.daysLeft} days left`}`
                              : c.expiryBased ? "No document with an expiry date on file"
                              : cell?.surprisePending
                              ? `Drawn ${fmtDate(cell.surpriseDrawnOn)} · result due ${fmtDate(cell.nextDueAt)}${cell.lastCompletedAt ? ` · last tested ${fmtDate(cell.lastCompletedAt)}` : " · never tested before"}`
                              : cell?.lastCompletedAt
                              ? c.surprise?.enabled
                                ? cell.baselineOnly
                                  ? `Test on file ${fmtDate(cell.lastCompletedAt)} · in the random rotation, not drawn this round`
                                  : `Random test cleared ${fmtDate(cell.lastCompletedAt)}`
                                : c.oneTime
                                  ? `Completed ${fmtDate(cell.lastCompletedAt)} · one-time, never expires`
                                  : `Last: ${fmtDate(cell.lastCompletedAt)} · Next: ${fmtDate(cell.nextDueAt)}`
                              : c.adHoc && covers ? "Recorded only when it happens (collision, reasonable suspicion) — nothing is ever due"
                              : !covers ? `Scoped to ${c.appliesToJobRoles.join(", ")} so nothing is due for a ${e.jobRole} — you can still record one`
                              : c.surprise?.enabled && cell?.status === "not_applicable" ? "Nothing on file and not in the current random draw"
                              : cell?.needsBaseline ? "No first-time test on file — upload one and they join the random rotation"
                              : "No approved record yet",
                            cell?.aiRule
                              ? `AI rule ${cell.aiRule.result === "fail" ? "NOT met" : cell.aiRule.result === "pass" ? "met" : "unverified"}${cell.aiRule.comment ? `: ${cell.aiRule.comment}` : ""}`
                              : null,
                            cell?.hasPendingReview
                              ? cell.pendingAiRule?.result === "fail"
                                ? `Newest upload (${fmtDate(cell.pendingCompletedAt)}) did NOT meet the AI rule${cell.pendingAiRule.comment ? `: ${cell.pendingAiRule.comment}` : ""} — awaiting senior review`
                                : `A check on ${fmtDate(cell.pendingCompletedAt)} is awaiting senior review`
                              : null,
                            canRecord ? "Click to view details, record or upload" : "Click to view details",
                          ].filter(Boolean).join(" · ");
                          return (
                            <td key={c.id} className="relative px-1.5 py-1.5 text-center">
                              <button
                                disabled={!clickable}
                                title={hint}
                                onClick={() => setRecording({
                                  controlId: c.id, controlName: c.name,
                                  employeeId: e.id, employeeName: e.name,
                                  expiryBased: !!c.expiryBased,
                                })}
                                className={cn(
                                  "press-scale w-full min-w-24 rounded-md px-2 py-1.5 text-[11px] font-bold transition-colors",
                                  CELL_STYLE[c.expiryBased && cell?.status === "due_soon" ? "overdue" : (cell?.status ?? "missing")],
                                  !clickable && "cursor-default",
                                  // Off-status cells recede so the filtered status is all that reads.
                                  statusFilter !== "all" && cell?.status !== statusFilter
                                    && "opacity-20 saturate-0 hover:opacity-60"
                                )}
                              >
                                <span className="block">
                                  {cell?.status === "not_applicable" ? (c.surprise?.enabled ? "Not drawn" : "—")
                                    : cell?.needsBaseline ? (cell.hasPendingReview ? "First test · awaiting review" : "First-time test needed")
                                    : cell?.surprisePending ? (cell.status === "overdue"
                                      ? `Random overdue ${Math.abs(cell.daysLeft ?? 0)}d`
                                      : `Random pending · ${fmtDate(cell.nextDueAt)}`)
                                    : c.expiryBased ? (
                                        cell?.status === "missing" ? "Not on file"
                                        : cell?.status === "overdue" ? (cell.lastResult === "fail" ? "Failed" : `Expired ${Math.abs(cell.daysLeft ?? 0)}d ago`)
                                        : cell?.status === "due_soon" ? `Expiring · ${cell.daysLeft}d left`
                                        : `Valid · exp ${fmtDate(cell?.expiresAt)}`)
                                    : cell?.status === "missing" ? "Never done"
                                    : cell?.status === "overdue" ? ((c.oneTime || c.adHoc || c.surprise?.enabled) ? "Failed" : `Overdue ${Math.abs(cell.daysLeft ?? 0)}d`)
                                    : cell?.status === "due_soon" ? `Due ${fmtDate(cell.nextDueAt)}`
                                    : c.surprise?.enabled ? `${cell?.baselineOnly ? "Tested" : "Cleared"} · ${fmtDate(cell?.lastCompletedAt)}`
                                    : (c.oneTime || c.adHoc) ? `Done · ${fmtDate(cell?.lastCompletedAt)}`
                                    : `OK · ${fmtDate(cell?.nextDueAt)}`}
                                </span>
                                {/* A failed AI rule outranks the date line — the comment is the point. */}
                                {cell?.aiRule?.result === "fail" ? (
                                  <span className="line-clamp-2 block text-[9.5px] font-semibold leading-tight">
                                    AI: {cell.aiRule.comment ?? "rule not met"}
                                  </span>
                                ) : cell?.lastCompletedAt && (
                                  cell.status === "overdue" || cell.status === "due_soon"
                                  || (cell.status === "valid" && !c.oneTime && !c.surprise?.enabled)
                                ) ? (
                                  <span className="block text-[9.5px] font-medium opacity-75">
                                    {c.expiryBased ? "issued" : "last"} {fmtDate(cell.lastCompletedAt)}
                                  </span>
                                ) : null}
                              </button>
                              {cell?.hasPendingReview ? (
                                cell.pendingAiRule?.result === "fail" ? (
                                  <span
                                    className="absolute right-1 top-1 flex size-3.5 items-center justify-center rounded-full bg-red-600 text-white"
                                    title={`AI rule not met${cell.pendingAiRule.comment ? `: ${cell.pendingAiRule.comment}` : ""} — awaiting senior review`}
                                  >
                                    <Sparkles className="size-2.5" />
                                  </span>
                                ) : (
                                  <span
                                    className="absolute right-1 top-1 flex size-3.5 items-center justify-center rounded-full bg-amber-500 text-white"
                                    title="A newer check is awaiting senior review"
                                  >
                                    <Clock3 className="size-2.5" />
                                  </span>
                                )
                              ) : null}
                              {/* Solid clip = the file belongs to THIS check.
                                  Hollow clip = the current check was filed with no
                                  file and this is an older report still on record. */}
                              {cell?.documentId ? (
                                <a
                                  href={`/api/projects/${slug}/documents/${cell.documentId}`}
                                  target="_blank" rel="noreferrer"
                                  className={cn(
                                    "absolute left-1 top-1 flex size-3.5 items-center justify-center rounded-full",
                                    cell.documentIsOlder
                                      ? "border border-dashed border-muted-foreground/70 bg-card text-muted-foreground hover:border-solid hover:text-foreground"
                                      : "bg-primary/80 text-white hover:bg-primary"
                                  )}
                                  title={cell.documentIsOlder
                                    ? `Older document — from the ${fmtDate(cell.documentAt)} check, not this one. The current check was filed without a file.`
                                    : `Evidence document for this check (${fmtDate(cell.documentAt)})`}
                                  onClick={(ev) => ev.stopPropagation()}
                                >
                                  <Paperclip className="size-2.5" />
                                </a>
                              ) : null}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t px-4 py-2 text-[11px] text-muted-foreground">
                <span className="inline-flex items-center gap-1.5">
                  <span className="flex size-3.5 items-center justify-center rounded-full bg-primary/80 text-white">
                    <Paperclip className="size-2.5" />
                  </span>
                  document for this check
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="flex size-3.5 items-center justify-center rounded-full border border-dashed border-muted-foreground/70 text-muted-foreground">
                    <Paperclip className="size-2.5" />
                  </span>
                  older document on file — this check was filed without one
                </span>
                <span className="inline-flex items-center gap-1">
                  How to read a cell
                  <InfoHint title="How to read a cell">
                    <p>One person × one control, from their latest <b>approved</b> record. Green valid, amber due soon, red overdue/expired/failed, pink never done; — means nothing owed.</p>
                  </InfoHint>
                </span>
              </p>
            </Card>
          </BlurFade>

          {/* Totals per check — the matrix answers "who", this answers
              "which check is short, and by how much". */}
          <BlurFade delay={0.1}>
            <Card className="mt-4 overflow-hidden py-0">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/40 px-4 py-2.5">
                <span className="flex items-center gap-1 text-sm font-bold">
                  Totals by check
                  <InfoHint title="Totals by check">
                    <p>The matrix cells counted per control, always covering everyone regardless of the status filter.</p>
                  </InfoHint>
                </span>
                <Button variant="outline" size="sm" className="h-8 text-xs"
                  onClick={() => downloadCsv(`${slug}-compliance-by-check.csv`, byControl.map((c) => ({
                    Check: c.name, Valid: c.valid, "Due soon": c.due_soon, Overdue: c.overdue,
                    Missing: c.missing, "Not applicable": c.not_applicable,
                    "People tracked": c.applicable, "% valid": c.pct,
                  })))}>
                  <Download className="size-3.5" /> Export
                </Button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] border-collapse text-sm">
                  <thead>
                    <tr className="border-b bg-muted/20 text-[11px] text-muted-foreground">
                      <th className="sticky left-0 z-10 bg-card px-4 py-2 text-left font-semibold">
                        <span className="inline-flex items-center gap-1">Check<InfoHint title="Check">{TOTAL_HINTS.Check}</InfoHint></span>
                      </th>
                      {(["Valid", "Due soon", "Overdue", "Missing", "N/A", "Tracked"] as const).map((h) => (
                        <th key={h} className="px-3 py-2 text-right font-semibold">
                          <span className="inline-flex items-center justify-end gap-1">{h}<InfoHint title={h}>{TOTAL_HINTS[h]}</InfoHint></span>
                        </th>
                      ))}
                      <th className="px-4 py-2 text-right font-semibold">
                        <span className="inline-flex items-center justify-end gap-1">% valid<InfoHint title="% valid">{TOTAL_HINTS["% valid"]}</InfoHint></span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {byControl.map((c) => (
                      <tr key={c.id} className="border-b last:border-0 hover:bg-muted/20">
                        <td className="sticky left-0 z-10 bg-card px-4 py-2">
                          <div className="font-medium">{c.name}</div>
                          {c.needsAction === 0 ? (
                            <div className="text-[10px] font-semibold text-[#0ca30c]">nothing outstanding</div>
                          ) : (
                            <div className="text-[10px] text-muted-foreground">{c.needsAction} need action</div>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right font-semibold tabular-nums text-[#0ca30c]">{c.valid || "—"}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-[#b07800] dark:text-[#fab219]">{c.due_soon || "—"}</td>
                        <td className={cn("px-3 py-2 text-right tabular-nums", c.overdue && "font-semibold text-[#ec835a]")}>{c.overdue || "—"}</td>
                        <td className={cn("px-3 py-2 text-right tabular-nums", c.missing && "font-semibold text-[#d03b3b]")}>{c.missing || "—"}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">{c.not_applicable || "—"}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{c.applicable}</td>
                        <td className="px-4 py-2 text-right font-bold tabular-nums">{c.pct}%</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t bg-muted/30 text-xs">
                      <td className="sticky left-0 z-10 bg-muted/30 px-4 py-2 font-bold">All {byControl.length} checks</td>
                      <td className="px-3 py-2 text-right font-bold tabular-nums text-[#0ca30c]">{t.valid}</td>
                      <td className="px-3 py-2 text-right font-bold tabular-nums text-[#b07800] dark:text-[#fab219]">{t.due_soon}</td>
                      <td className="px-3 py-2 text-right font-bold tabular-nums text-[#ec835a]">{t.overdue}</td>
                      <td className="px-3 py-2 text-right font-bold tabular-nums text-[#d03b3b]">{t.missing}</td>
                      <td className="px-3 py-2 text-right font-bold tabular-nums text-muted-foreground">{t.not_applicable ?? 0}</td>
                      <td className="px-3 py-2 text-right font-bold tabular-nums">{trackedChecks}</td>
                      <td className="px-4 py-2 text-right font-bold tabular-nums">{compliancePct}%</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
              <p className="border-t px-4 py-2 text-[11px] text-muted-foreground">
                One row per active check, worst first. <b>Tracked</b> is how many people the check applies to;
                N/A is everyone it doesn&apos;t cover.{" "}
                {statusFilter === "all"
                  ? "Totals match the status matrix above."
                  : "These totals always cover everyone — the filter above narrows only the matrix."}
              </p>
            </Card>
          </BlurFade>
          </>
        )
      ) : (
        <div className="space-y-2">
          {data.allControls.map((c, i) => (
            <BlurFade key={c.id} delay={i * 0.05}>
              <Card className={cn("px-4 py-3", !c.active && "opacity-60")}>
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex size-9 items-center justify-center rounded-lg bg-primary/10">
                    <ShieldCheck className="size-4 text-primary" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold">{c.name}</span>
                      <Badge variant="outline" className="font-mono text-[10px]">{c.key}</Badge>
                      {!c.active ? <Badge variant="secondary">Inactive</Badge> : null}
                      <InfoHint title={c.name}>
                        <ControlHowItWorks c={c} />
                      </InfoHint>
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {c.adHoc ? "As needed — recorded only when the event happens, nothing is ever due"
                        : c.surprise?.enabled
                        ? surpriseSummary({ ...c.surprise, anchorDay: c.surprise.anchorDay ?? 1 })
                        : c.oneTime ? "One-time — never expires" : `Every ${c.frequencyDays} days · warn ${c.dueSoonDays}d before`}
                      {c.appliesToJobRoles.length ? ` · ${c.appliesToJobRoles.join(", ")} only` : " · everyone"}
                      {c.requiresEvidence ? " · evidence required" : ""}
                      {c.description ? ` — ${c.description}` : ""}
                      {c.aiRule ? <span className="text-violet-700 dark:text-violet-300"> · AI check: &ldquo;{c.aiRule}&rdquo;</span> : null}
                    </div>
                  </div>
                  {canRecord ? (
                    <div className="flex gap-1">
                      <Button variant="ghost" size="icon" className="size-8" aria-label={`Edit ${c.name}`}
                        onClick={() => { setEditingControl(c); setControlOpen(true); }}>
                        <Pencil className="size-3.5" />
                      </Button>
                      <Button variant="ghost" size="icon" aria-label={`Toggle ${c.name}`}
                        className={cn("size-8", c.active ? "text-destructive" : "text-emerald-600")}
                        onClick={() => toggleControl(c)}>
                        <Power className="size-3.5" />
                      </Button>
                    </div>
                  ) : null}
                </div>
              </Card>
            </BlurFade>
          ))}
        </div>
      )}

      <RecordCheckDialog slug={slug} target={recording}
        onOpenChange={(o) => !o && setRecording(null)} onSaved={refresh} />
      <ControlDialog slug={slug} open={controlOpen} onOpenChange={setControlOpen}
        control={editingControl} jobRoles={jobRoles} onSaved={refresh} />
    </div>
  );
}
