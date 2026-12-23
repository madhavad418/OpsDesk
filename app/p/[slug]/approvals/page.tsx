"use client";

import { use, useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";
import {
  Check, X, Plane, FileText, Download, Loader2, ClipboardCheck,
  CalendarClock, ShieldCheck, Sparkles, AlertTriangle,
} from "lucide-react";
import { useApi, apiSend } from "@/hooks/use-api";
import { PageHeader } from "@/components/shared/page-header";
import { InfoHint } from "@/components/shared/info-hint";
import { LeaveApproveDialog, type LeaveApproveTarget } from "@/components/shared/leave-approve-dialog";
import { UserAvatar } from "@/components/shared/user-avatar";
import { PageSkeleton, LoadError } from "@/components/shared/loading";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { BlurFade } from "@/components/ui/blur-fade";
import { fmtDate, titleCase } from "@/lib/format";
import { cn } from "@/lib/utils";
import { PortalCheckLine } from "@/components/shared/portal-check-line";
import type { PortalCheck } from "@/lib/portal-check";

interface LeaveRow {
  hrPending?: boolean;
  id: string; employeeId: string; employeeName: string; employeeRole: string;
  type?: string; categoryName?: string; startDate: string; endDate: string; days: number; reason?: string;
  documentId?: string;
}
interface DocRow {
  id: string; employeeId: string; employeeName: string; title: string;
  filename: string; uploadedByName: string; createdAt: string;
}
interface RecordRow {
  id: string; employeeId: string; employeeName: string; controlId: string;
  controlName: string; completedAt: string; result: string; note?: string; createdAt: string;
  source?: string; anomaly?: string; ocrSummary?: string; documentId?: string;
}
interface AttendanceDateGroup {
  date: string; count: number;
  people: { employeeId: string; name: string; jobRole?: string; status: string; shift?: string; markedByName?: string; notes?: string; check?: PortalCheck }[];
}

type Kind = "leave" | "document" | "attendance" | "compliance";
interface Combined {
  kind: Kind; id: string; employeeName: string; label: string; detail: string; when: string;
  auto?: boolean; warning?: string; docId?: string; employeeId?: string;
  leaveFrom?: string; leaveTo?: string;
  people?: AttendanceDateGroup["people"];
}

// Same role lists the individual pages use to gate their own actions —
// mirrored here so Approvals never fetches or offers an action a role can't perform.
const CAN_APPROVE_LEAVE = ["ADMIN", "PROGRAM_HEAD", "PROJECT_LEAD", "OPS_LEAD"];
// view/verify docs fall back to these only if /summary ever omits permissions —
// normally gated on view:documents / manage:documents below, so an RBAC grant
// (e.g. giving OPS_LEAD manage:documents) actually takes effect here too,
// matching the Documents page's own Share button.
const CAN_VIEW_DOCS = ["ADMIN", "PROGRAM_HEAD", "PROJECT_LEAD", "HR_COMPLIANCE"];
const CAN_VERIFY_DOCS = ["ADMIN", "PROGRAM_HEAD"];
const CAN_APPROVE_ATTENDANCE = ["ADMIN", "PROGRAM_HEAD"];
const CAN_APPROVE_COMPLIANCE = ["ADMIN", "PROGRAM_HEAD"];

const ROW_HINT_TITLES: Record<Kind, string> = {
  leave: "Leave request", document: "Document", attendance: "Attendance", compliance: "Compliance check",
};
/** New-user ⓘ on each row: what this kind of item is and what Approve/Reject does to it. */
const ROW_HINTS: Record<Kind, ReactNode> = {
  leave: <p>A pending leave request: category, dates, days and reason. Approving labels it planned or unplanned and writes each day into Attendance as &quot;On leave&quot;.</p>,
  document: <p>An uploaded document waiting for its final check. Verify marks it checked; Reject asks for a reason, shown to the employee.</p>,
  attendance: <p>One row per day of attendance marks awaiting sign-off from someone allowed to approve them. Approve or Reject applies to all of that day&apos;s pending marks.</p>,
  compliance: <p>A compliance check (licence, medical, test…) awaiting senior review. Only approved checks count in the compliance matrix; the decision also applies to its evidence.</p>,
};

export default function ApprovalsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params);
  const [tab, setTab] = useState<"all" | Kind>("all");
  const [busy, setBusy] = useState<string | null>(null);
  const [approvingLeave, setApprovingLeave] = useState<LeaveApproveTarget | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  /** One planned/unplanned call for every leave request in the selection. */
  const [bulkLeaveType, setBulkLeaveType] = useState<"planned" | "unplanned">("unplanned");
  const [bulkProgress, setBulkProgress] = useState({ done: 0, total: 0 });

  const { data: summary } = useApi<{ role: string; permissions?: string[] }>(`/api/projects/${slug}/summary`);
  const role = summary?.role;
  const permissions = summary?.permissions;
  const canApproveLeave = role ? CAN_APPROVE_LEAVE.includes(role) : false;
  const canViewDocs = permissions ? permissions.includes("view:documents") : (role ? CAN_VIEW_DOCS.includes(role) : false);
  const canVerifyDocs = permissions ? permissions.includes("manage:documents") : (role ? CAN_VERIFY_DOCS.includes(role) : false);
  const canApproveAttendance = role ? CAN_APPROVE_ATTENDANCE.includes(role) : false;
  const canApproveCompliance = role ? CAN_APPROVE_COMPLIANCE.includes(role) : false;

  const { data: leaveData, error: leaveErr, loading: leaveLoading, refresh: refreshLeave } =
    useApi<{ leaves: LeaveRow[] }>(`/api/projects/${slug}/leave?status=pending`);
  const { data: docData, error: docErr, loading: docLoading, refresh: refreshDocs } =
    useApi<{ documents: DocRow[] }>(role ? (canViewDocs ? `/api/projects/${slug}/documents?status=pending` : null) : null);
  const { data: attData, refresh: refreshAtt } =
    useApi<{ pendingByDate: AttendanceDateGroup[] }>(role ? (canApproveAttendance ? `/api/projects/${slug}/attendance?pendingSummary=1` : null) : null);
  const { data: recData, refresh: refreshRec } =
    useApi<{ records: RecordRow[] }>(role ? (canApproveCompliance ? `/api/projects/${slug}/records?approvalStatus=pending` : null) : null);

  const combined = useMemo<Combined[]>(() => {
    const leaves: Combined[] = (leaveData?.leaves ?? []).filter(l=>!l.hrPending).map((l) => ({
      kind: "leave", id: l.id, employeeName: l.employeeName, employeeId: l.employeeId,
      label: l.categoryName ?? `${titleCase(l.type ?? "leave")} leave`,
      detail: `${fmtDate(l.startDate)} → ${fmtDate(l.endDate)} · ${l.days} day${l.days > 1 ? "s" : ""}${l.reason ? ` · "${l.reason}"` : ""}`,
      when: l.startDate, docId: l.documentId, leaveFrom: l.startDate, leaveTo: l.endDate,
    }));
    // Attachments that belong to a leave request or a compliance check are
    // filtered out server-side - they are decided with their parent item.
    const docs: Combined[] = (docData?.documents ?? []).map((d) => ({
      kind: "document", id: d.id, employeeName: d.employeeName,
      label: d.title,
      detail: `${d.filename} · uploaded by ${d.uploadedByName}`,
      when: d.createdAt,
    }));
    const attendance: Combined[] = (attData?.pendingByDate ?? []).map((a) => {
      const counts = new Map<string, number>();
      for (const p of a.people ?? []) counts.set(p.status, (counts.get(p.status) ?? 0) + 1);
      const markers = [...new Set((a.people ?? []).map((p) => p.markedByName).filter(Boolean))];
      const flagged = (a.people ?? []).filter((p) => p.check?.flagged).length;
      return {
        kind: "attendance", id: a.date, employeeName: `Attendance · ${fmtDate(a.date)}`,
        label: `${a.count} team member${a.count === 1 ? "" : "s"}`,
        detail: `${[...counts.entries()].map(([s, n]) => `${n} ${titleCase(s.replace("_", " "))}`).join(" · ")}${markers.length ? ` · marked by ${markers.join(", ")}` : ""}`,
        when: a.date, people: a.people,
        warning: flagged ? `${flagged} driver${flagged === 1 ? " has" : "s have"} a missing check, a failed check or a late/early reason — read the lines below before approving.` : undefined,
      };
    });
    const records: Combined[] = (recData?.records ?? []).map((r) => ({
      kind: "compliance", id: r.id, employeeName: r.employeeName,
      label: r.controlName,
      detail: `${titleCase(r.result)} on ${fmtDate(r.completedAt)}${r.ocrSummary ? ` · ${r.ocrSummary}` : r.note ? ` · "${r.note}"` : ""}`,
      when: r.completedAt,
      auto: r.source === "ocr", warning: r.anomaly, docId: r.documentId,
    }));
    const all = [...leaves, ...docs, ...attendance, ...records].sort((a, b) => (a.when < b.when ? 1 : -1));
    if (tab === "all") return all;
    return all.filter((c) => c.kind === tab);
  }, [leaveData, docData, attData, recData, tab]);

  async function decideLeave(row: Combined, action: "approve" | "reject") {
    const note = action === "reject" ? prompt(`Reason for rejecting ${row.employeeName}'s request? (optional)`) ?? undefined : undefined;
    setBusy(row.id);
    try {
      await apiSend(`/api/projects/${slug}/leave/${row.id}`, "PATCH", { action, note });
      toast.success(`${action === "approve" ? "Approved" : "Rejected"} ${row.employeeName}'s leave`);
      refreshLeave();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed");
    } finally {
      setBusy(null);
    }
  }

  async function decideDoc(row: Combined, action: "verify" | "reject") {
    const note = action === "reject" ? (prompt("Reason for rejection? (shown to the employee)") ?? undefined) : undefined;
    if (action === "reject" && note === undefined) return;
    setBusy(row.id);
    try {
      await apiSend(`/api/projects/${slug}/documents/${row.id}`, "PATCH", { action, note });
      toast.success(`"${row.label}" ${action === "verify" ? "verified" : "rejected"}`);
      refreshDocs();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed");
    } finally {
      setBusy(null);
    }
  }

  async function decideAttendance(row: Combined, action: "approve" | "reject") {
    const note = action === "reject" ? prompt(`Reason for rejecting attendance on ${fmtDate(row.id)}? (optional)`) ?? undefined : undefined;
    setBusy(row.id);
    try {
      const res = await apiSend(`/api/projects/${slug}/attendance/review`, "POST", { date: row.id, action, note });
      toast.success(`${action === "approve" ? "Approved" : "Rejected"} attendance for ${res.count} employee(s) on ${fmtDate(row.id)}`);
      refreshAtt();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed");
    } finally {
      setBusy(null);
    }
  }

  async function decideRecord(row: Combined, action: "approve" | "reject") {
    const note = action === "reject" ? prompt(`Reason for rejecting this compliance check? (optional)`) ?? undefined : undefined;
    setBusy(row.id);
    try {
      await apiSend(`/api/projects/${slug}/records/${row.id}`, "PATCH", { action, note });
      toast.success(`${action === "approve" ? "Approved" : "Rejected"} ${row.label} for ${row.employeeName}`);
      refreshRec();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed");
    } finally {
      setBusy(null);
    }
  }

  function decide(row: Combined, action: "approve" | "reject") {
    if (row.kind === "leave") return decideLeave(row, action);
    if (row.kind === "document") return decideDoc(row, action === "approve" ? "verify" : "reject");
    if (row.kind === "attendance") return decideAttendance(row, action);
    return decideRecord(row, action);
  }

  /* --------------------------- bulk approve --------------------------- */

  /** Leave can be bulk-approved only when it already has its attachment —
   *  the planned/unplanned call is made once for the whole selection. */
  const bulkable = useMemo(
    () => combined.filter((r) => (
      (r.kind === "leave" && canApproveLeave && !!r.docId) ||
      (r.kind === "document" && canVerifyDocs) ||
      (r.kind === "attendance" && canApproveAttendance) ||
      (r.kind === "compliance" && canApproveCompliance)
    )),
    [combined, canApproveLeave, canVerifyDocs, canApproveAttendance, canApproveCompliance]
  );
  const selectedLeave = bulkable.filter((r) => r.kind === "leave" && selected.has(`leave_${r.id}`)).length;
  const bulkKey = (r: Combined) => `${r.kind}_${r.id}`;
  const selectedRows = bulkable.filter((r) => selected.has(bulkKey(r)));
  const allSelected = bulkable.length > 0 && selectedRows.length === bulkable.length;

  function toggleRow(r: Combined) {
    setSelected((prev) => {
      const next = new Set(prev);
      const k = bulkKey(r);
      if (next.has(k)) next.delete(k); else next.add(k);
      return next;
    });
  }
  function toggleAll() {
    setSelected(allSelected ? new Set() : new Set(bulkable.map(bulkKey)));
  }

  /** One at a time, on purpose: each of these writes records and audit
   *  entries, and a partial failure must leave the rest untouched and
   *  visible rather than half-applied behind a spinner. */
  async function approveSelected() {
    const rows = selectedRows;
    if (!rows.length) return;
    const leaveN = rows.filter((r) => r.kind === "leave").length;
    if (!confirm(`Approve ${rows.length} item${rows.length === 1 ? "" : "s"}?${leaveN ? ` ${leaveN} leave request${leaveN === 1 ? "" : "s"} will be approved as ${bulkLeaveType}.` : ""} This signs them off in your name.`)) return;
    setBulkBusy(true);
    setBulkProgress({ done: 0, total: rows.length });
    let ok = 0;
    const failed: string[] = [];
    for (const [i, row] of rows.entries()) {
      try {
        if (row.kind === "leave") {
          await apiSend(`/api/projects/${slug}/leave/${row.id}`, "PATCH", { action: "approve", plannedType: bulkLeaveType });
        } else if (row.kind === "document") {
          await apiSend(`/api/projects/${slug}/documents/${row.id}`, "PATCH", { action: "verify" });
        } else if (row.kind === "attendance") {
          await apiSend(`/api/projects/${slug}/attendance/review`, "POST", { date: row.id, action: "approve" });
        } else {
          await apiSend(`/api/projects/${slug}/records/${row.id}`, "PATCH", { action: "approve" });
        }
        ok++;
      } catch (err) {
        failed.push(`${row.employeeName} — ${err instanceof Error ? err.message : "failed"}`);
      }
      setBulkProgress({ done: i + 1, total: rows.length });
    }
    setBulkBusy(false);
    setSelected(new Set());
    refreshLeave(); refreshDocs(); refreshAtt(); refreshRec();
    if (ok) toast.success(`Approved ${ok} item${ok === 1 ? "" : "s"}`);
    if (failed.length) {
      toast.error(`${failed.length} couldn't be approved`, { description: failed.slice(0, 3).join(" · ") });
    }
  }

  const loading = leaveLoading || (canViewDocs && docLoading) || !role;
  const error = leaveErr || (canViewDocs ? docErr : null);
  const leaveCount = leaveData?.leaves.filter(l=>!l.hrPending).length ?? 0;
  const docCount = canViewDocs ? docData?.documents.length ?? 0 : 0;
  const attCount = attData?.pendingByDate.length ?? 0;
  const recCount = recData?.records.length ?? 0;

  const ICONS: Record<Kind, typeof Plane> = {
    leave: Plane, document: FileText, attendance: CalendarClock, compliance: ShieldCheck,
  };

  if (loading && !leaveData) return <PageSkeleton />;
  if (error) return <LoadError message={error} onRetry={() => { refreshLeave(); refreshDocs(); }} />;

  return (
    <div>
      <PageHeader
        title="Approvals"
        description="One inbox for everything waiting on senior sign-off — leave, documents, attendance and compliance checks."
        info={<p>Every pending leave request, document, attendance mark and compliance check in this project, newest first. Tabs depend on your role; every decision goes to the Audit log.</p>}
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)}>
          <TabsList className="flex-wrap h-auto">
            <TabsTrigger value="all">All ({leaveCount + docCount + attCount + recCount})</TabsTrigger>
            <TabsTrigger value="leave">Leave ({leaveCount})</TabsTrigger>
            {canViewDocs ? <TabsTrigger value="document">Documents ({docCount})</TabsTrigger> : null}
            {canApproveAttendance ? <TabsTrigger value="attendance">Attendance ({attCount})</TabsTrigger> : null}
            {canApproveCompliance ? <TabsTrigger value="compliance">Compliance ({recCount})</TabsTrigger> : null}
          </TabsList>
        </Tabs>
        <InfoHint title="Tabs and counts">
          <p>Pending items per tab; All is the total you can see. Attendance counts days, not people, and files attached to leave or compliance are decided with that item.</p>
        </InfoHint>
      </div>

      {combined.length === 0 ? (
        <EmptyState icon={ClipboardCheck} title="Nothing to approve"
          description="Leave requests, documents, attendance and compliance checks waiting for your review will appear here." />
      ) : (
        <div className="space-y-2">
          {bulkable.length > 0 ? (
            <div className="flex flex-wrap items-center gap-3 rounded-lg border bg-card px-4 py-2.5">
              <label className="flex cursor-pointer items-center gap-2 text-sm font-medium">
                <input
                  type="checkbox"
                  checked={allSelected}
                  ref={(el) => { if (el) el.indeterminate = selectedRows.length > 0 && !allSelected; }}
                  onChange={toggleAll}
                  disabled={bulkBusy}
                  className="size-4 accent-primary"
                />
                Select all {bulkable.length}
              </label>
              <InfoHint title={`Select all ${bulkable.length}`}>
                <p>Ticks every row in this tab you may bulk-approve. Leave only counts if it already has a supporting document attached.</p>
              </InfoHint>
              <span className="text-xs text-muted-foreground">
                {selectedRows.length ? `${selectedRows.length} selected` : "Leave, documents, attendance and compliance checks"}
              </span>
              {selectedLeave ? (
                <span className="flex items-center gap-1.5 text-[11px]">
                  <span className="text-muted-foreground">{selectedLeave} leave as</span>
                  {(["planned", "unplanned"] as const).map((v) => (
                    <button key={v} type="button" onClick={() => setBulkLeaveType(v)}
                      className={cn("press-scale rounded-full border px-2 py-0.5 font-semibold capitalize", bulkLeaveType === v ? "border-primary bg-primary/10" : "hover:bg-accent")}>{v}</button>
                  ))}
                  <InfoHint title="Planned / unplanned">
                    <p>Every approved leave is labelled planned (booked ahead) or unplanned (short notice). This one choice applies to all selected leave requests.</p>
                  </InfoHint>
                </span>
              ) : null}
              {combined.some((r) => r.kind === "leave" && !r.docId) ? (
                <span className="text-[11px] text-muted-foreground">Leave without an attachment is approved one at a time.</span>
              ) : null}
              <div className="ml-auto flex items-center gap-1.5">
                <Button
                  size="sm"
                  className="press-scale bg-emerald-600 text-white hover:bg-emerald-700"
                  disabled={!selectedRows.length || bulkBusy}
                  onClick={approveSelected}
                >
                  {bulkBusy ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
                  {bulkBusy
                    ? `Approving ${bulkProgress.done}/${bulkProgress.total}…`
                    : `Approve selected${selectedRows.length ? ` (${selectedRows.length})` : ""}`}
                </Button>
                <InfoHint title="Approve selected">
                  <p>Approves the ticked rows in your name after you confirm; any failures are listed. Rejecting is row by row, and bulk skips the 20% leave-cap warning.</p>
                </InfoHint>
              </div>
            </div>
          ) : null}
          {combined.map((row, i) => {
            const Icon = ICONS[row.kind];
            const canAct =
              (row.kind === "leave" && canApproveLeave) ||
              (row.kind === "document" && canVerifyDocs) ||
              (row.kind === "attendance" && canApproveAttendance) ||
              (row.kind === "compliance" && canApproveCompliance);
            return (
              <BlurFade key={`${row.kind}_${row.id}`} delay={Math.min(i * 0.04, 0.3)}>
                <Card className={cn("px-4 py-3", selected.has(bulkKey(row)) && "ring-1 ring-primary/40")}>
                  <div className="flex flex-wrap items-center gap-3">
                    {canAct && (row.kind !== "leave" || row.docId) ? (
                      <input
                        type="checkbox"
                        aria-label={`Select ${row.employeeName} — ${row.label}`}
                        checked={selected.has(bulkKey(row))}
                        onChange={() => toggleRow(row)}
                        disabled={bulkBusy}
                        className="size-4 shrink-0 accent-primary"
                      />
                    ) : null}
                    {row.kind === "attendance" ? (
                      <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                        <CalendarClock className="size-4" />
                      </div>
                    ) : (
                      <UserAvatar name={row.employeeName} />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold">{row.employeeName}</span>
                        <Badge variant="secondary" className="gap-1">
                          <Icon className="size-3" />
                          {row.label}
                        </Badge>
                        <InfoHint title={ROW_HINT_TITLES[row.kind]}>{ROW_HINTS[row.kind]}</InfoHint>
                        {row.auto ? (
                          <span className="inline-flex items-center gap-1">
                            <Badge variant="outline" className="gap-1 border-violet-500/40 text-violet-700 dark:text-violet-300">
                              <Sparkles className="size-3" /> AI auto-detected
                            </Badge>
                            <InfoHint title="AI auto-detected">
                              <p>The AI read an uploaded document and filled in this check; the line underneath is what it read. Compare it with the document before approving.</p>
                            </InfoHint>
                          </span>
                        ) : null}
                      </div>
                      <div className="mt-0.5 text-xs text-muted-foreground">{row.detail}</div>
                      {row.people?.some((p) => p.check) ? (
                        <ul className="mt-1.5 space-y-1.5">
                          {[...row.people].sort((x, y) => Number(!!y.check?.flagged) - Number(!!x.check?.flagged)).map((p) => (
                            <li key={p.employeeId} className={cn("rounded-md border px-2 py-1 text-[11px]",
                              p.check?.flagged ? "border-amber-500/40 bg-amber-500/5" : "bg-muted/30")}>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-medium">{p.name}</span>
                                <span className={cn("rounded px-1 text-[10px] font-semibold uppercase",
                                  p.status === "present" ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                                  : p.status === "absent" ? "bg-destructive/15 text-destructive"
                                  : "bg-amber-500/15 text-amber-700 dark:text-amber-300")}>{p.status.replace("_", " ")}</span>
                                {p.shift ? <span className="text-muted-foreground">{p.shift}</span> : null}
                                {p.notes ? <span className="text-muted-foreground">“{p.notes}”</span> : null}
                                {!p.check ? <span className="text-muted-foreground">· marked by staff</span> : null}
                              </div>
                              {p.check ? <PortalCheckLine check={p.check} className="mt-0.5" /> : null}
                            </li>
                          ))}
                        </ul>
                      ) : row.people?.length ? (
                        <ul className="mt-1.5 flex flex-wrap gap-1.5">
                          {row.people.map((p) => (
                            <li key={p.employeeId} className="inline-flex items-center gap-1 rounded-md border bg-muted/30 px-2 py-0.5 text-[11px]">
                              <span className="font-medium">{p.name}</span>
                              <span className={cn("rounded px-1 text-[10px] font-semibold uppercase",
                                p.status === "present" ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                                : p.status === "absent" ? "bg-destructive/15 text-destructive"
                                : "bg-amber-500/15 text-amber-700 dark:text-amber-300")}>{p.status.replace("_", " ")}</span>
                              {p.notes ? <span className="text-muted-foreground">{p.notes}</span> : p.shift ? <span className="text-muted-foreground">{p.shift}</span> : null}
                            </li>
                          ))}
                        </ul>
                      ) : null}
                      {row.warning ? (
                        <div className="mt-1 flex items-start gap-1.5 text-xs font-medium text-destructive">
                          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                          <span>{row.kind === "attendance" ? row.warning : `Anomaly: ${row.warning}`}</span>
                          {row.kind === "attendance" ? null : (
                          <InfoHint title="Anomaly" className="mt-0.5">
                            <p>The AI found a problem in the document — e.g. name mismatch, missing or future date, expired, or no result read. Any anomaly holds the check here for a person.</p>
                          </InfoHint>
                          )}
                        </div>
                      ) : null}
                    </div>
                    <div className="flex items-center gap-2">
                      {row.kind === "document" || row.docId ? (
                        <Button asChild variant="outline" size="sm">
                          <a href={`/api/projects/${slug}/documents/${row.kind === "document" ? row.id : row.docId}`} target="_blank" rel="noreferrer">
                            <Download className="size-3.5" /> View
                          </a>
                        </Button>
                      ) : null}
                      {canAct ? (
                        <>
                          <Button size="sm" disabled={busy === row.id}
                            className="press-scale bg-emerald-600 text-white hover:bg-emerald-700"
                            onClick={() => row.kind === "leave"
                              ? setApprovingLeave({
                                  id: row.id, employeeId: row.employeeId!, employeeName: row.employeeName,
                                  documentId: row.docId, startDate: row.leaveFrom, endDate: row.leaveTo,
                                })
                              : decide(row, "approve")}>
                            {busy === row.id ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
                            {row.kind === "document" ? "Verify" : "Approve"}
                          </Button>
                          <Button size="sm" variant="outline" disabled={busy === row.id}
                            className="press-scale text-destructive hover:bg-destructive/10"
                            onClick={() => decide(row, "reject")}>
                            <X className="size-3.5" /> Reject
                          </Button>
                        </>
                      ) : null}
                    </div>
                  </div>
                </Card>
              </BlurFade>
            );
          })}
        </div>
      )}

      <LeaveApproveDialog slug={slug} target={approvingLeave}
        onOpenChange={(o) => !o && setApprovingLeave(null)} onApproved={refreshLeave} />
    </div>
  );
}
