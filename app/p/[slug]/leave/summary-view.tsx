"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import {
  Download, Plane, CheckCircle2, Clock3, XCircle, Ban, CalendarCheck, CalendarClock,
  Sparkles, TrendingUp, Users,
} from "lucide-react";
import { useApi } from "@/hooks/use-api";
import { StatCard } from "@/components/shared/stat-card";
import { InfoHint } from "@/components/shared/info-hint";
import { UserAvatar } from "@/components/shared/user-avatar";
import { StatusBadge } from "@/components/shared/status-badge";
import { PageSkeleton, LoadError } from "@/components/shared/loading";
import { EmptyState } from "@/components/shared/empty-state";
import { Donut } from "@/components/shared/donut";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { BlurFade } from "@/components/ui/blur-fade";
import {
  Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle,
} from "@/components/ui/sheet";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { titleCase, fmtDate } from "@/lib/format";
import { downloadCsv } from "@/lib/csv";

interface LeaveRow {
  id: string; employeeId: string; employeeName: string; employeeRole: string;
  type?: string; categoryName?: string; startDate: string; endDate: string; days: number;
  reason?: string; status: string; decisionNote?: string; documentId?: string;
  plannedType?: string; createdAt: string;
}
interface RosterRow {
  id: string; name: string; jobRole: string; status: string;
  leaveBalance: { umbrella: number | null; used: number; remaining: number | null };
}

/** Validated status palette — each also gets an icon and a label, so the
 *  colour is never the only carrier of meaning. */
const STATUS_ROWS = [
  { key: "approved", label: "Approved", icon: CheckCircle2, dot: "bg-[#0ca30c]", arc: "stroke-[#0ca30c]" },
  { key: "pending", label: "Pending", icon: Clock3, dot: "bg-[#fab219]", arc: "stroke-[#fab219]" },
  { key: "rejected", label: "Rejected", icon: XCircle, dot: "bg-[#d03b3b]", arc: "stroke-[#d03b3b]" },
  { key: "cancelled", label: "Cancelled", icon: Ban, dot: "bg-muted-foreground/40", arc: "stroke-muted-foreground/40" },
] as const;

// Categorical slots 1 and 2 of the validated palette.
const PLANNED = { dot: "bg-[#2a78d6] dark:bg-[#3987e5]", arc: "stroke-[#2a78d6] dark:stroke-[#3987e5]" };
const UNPLANNED = { dot: "bg-[#eb6834] dark:bg-[#d95926]", arc: "stroke-[#eb6834] dark:stroke-[#d95926]" };
const BAR = "bg-[#2a78d6] dark:bg-[#3987e5]";

const pct = (n: number, d: number) => (d ? Math.round((n / d) * 100) : 0);

/** Column ⓘ for the "Every team member" table — same order as the headers. */
const COLUMN_HINTS: Record<string, React.ReactNode> = {
  Requests: <p>How many leave requests this person has, any status.</p>,
  "Days taken": <p>Total days of their <b>approved</b> requests, every category included.</p>,
  Pending: <p>Days in their requests still awaiting a decision.</p>,
  Planned: <p>How many of their approved requests the approver tagged <b>Planned</b>. A count of requests, not days.</p>,
  Unplanned: <p>How many of their approved requests were tagged <b>Unplanned</b>. A count of requests, not days.</p>,
  "Days left": <p>Leave umbrella minus pending and approved days in quota categories. &infin; = no umbrella set, so no cap.</p>,
};
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

interface PersonLeave {
  id: string; name: string; jobRole: string;
  requests: number; approvedDays: number; pendingDays: number;
  planned: number; unplanned: number;
  umbrella: number | null; remaining: number | null;
}

/** Everything the tab shows, computed in one pass. Pure and DB-free. */
function summarize(leaves: LeaveRow[], roster: RosterRow[]) {
  const counts: Record<string, number> = { approved: 0, pending: 0, rejected: 0, cancelled: 0 };
  const daysByStatus: Record<string, number> = { approved: 0, pending: 0, rejected: 0, cancelled: 0 };
  const byCategory = new Map<string, { days: number; requests: number }>();
  const byMonth = new Map<string, number>();
  const people = new Map<string, PersonLeave>();
  for (const e of roster) {
    people.set(e.id, {
      id: e.id, name: e.name, jobRole: e.jobRole,
      requests: 0, approvedDays: 0, pendingDays: 0, planned: 0, unplanned: 0,
      umbrella: e.leaveBalance?.umbrella ?? null, remaining: e.leaveBalance?.remaining ?? null,
    });
  }

  let planned = 0, unplanned = 0, untagged = 0;
  for (const l of leaves) {
    counts[l.status] = (counts[l.status] ?? 0) + 1;
    daysByStatus[l.status] = (daysByStatus[l.status] ?? 0) + l.days;

    const cat = l.categoryName ?? titleCase(l.type ?? "leave");
    const c = byCategory.get(cat) ?? { days: 0, requests: 0 };
    c.requests++;
    if (l.status === "approved") c.days += l.days;
    byCategory.set(cat, c);

    if (l.status === "approved") {
      const m = l.startDate.slice(0, 7);
      byMonth.set(m, (byMonth.get(m) ?? 0) + l.days);
      if (l.plannedType === "planned") planned++;
      else if (l.plannedType === "unplanned") unplanned++;
      else untagged++;
    }

    const p = people.get(l.employeeId);
    if (p) {
      p.requests++;
      if (l.status === "approved") {
        p.approvedDays += l.days;
        if (l.plannedType === "planned") p.planned++;
        else if (l.plannedType === "unplanned") p.unplanned++;
      }
      if (l.status === "pending") p.pendingDays += l.days;
    }
  }

  const months = [...byMonth.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).slice(-12);
  const decided = counts.approved! + counts.rejected!;
  const takers = [...people.values()].filter((p) => p.approvedDays > 0);

  return {
    total: leaves.length, counts, daysByStatus,
    approvalRate: decided ? pct(counts.approved!, decided) : null,
    planned, unplanned, untagged,
    unplannedRate: planned + unplanned ? pct(unplanned, planned + unplanned) : null,
    categories: [...byCategory.entries()].map(([name, v]) => ({ name, ...v })).sort((a, b) => b.days - a.days || b.requests - a.requests),
    months: months.map(([m, days]) => ({ m, days, label: `${MONTHS[Number(m.slice(5, 7)) - 1]}` })),
    people: [...people.values()],
    takers: takers.length,
    avgDaysPerTaker: takers.length ? daysByStatus.approved! / takers.length : 0,
    lowBalance: [...people.values()].filter((p) => p.remaining !== null && p.remaining <= 2).sort((a, b) => (a.remaining ?? 0) - (b.remaining ?? 0)),
  };
}

type SortKey = "days" | "requests" | "unplanned" | "remaining";
const SORTS: { key: SortKey; label: string }[] = [
  { key: "days", label: "Most days taken" },
  { key: "requests", label: "Most requests" },
  { key: "unplanned", label: "Most unplanned" },
  { key: "remaining", label: "Lowest balance left" },
];

/** What a click on any number/chart on this tab should explain: the exact
 *  requests behind it. `predicate` slices the already-loaded leave rows —
 *  everything here is client-side, so the drawer opens instantly, no fetch. */
interface Drill { title: string; hint?: string; predicate: (l: LeaveRow) => boolean }

function LeaveDrillDrawer({ drill, leaves, onClose }: { drill: Drill | null; leaves: LeaveRow[]; onClose: () => void }) {
  const rows = useMemo(
    () => (drill ? leaves.filter(drill.predicate).sort((a, b) => (a.startDate < b.startDate ? 1 : -1)) : []),
    [drill, leaves]
  );
  const totalDays = rows.reduce((n, l) => n + l.days, 0);

  return (
    <Sheet open={!!drill} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>{drill?.title}</SheetTitle>
          <SheetDescription>
            {rows.length} request{rows.length === 1 ? "" : "s"} · {totalDays} day{totalDays === 1 ? "" : "s"}
            {drill?.hint ? ` — ${drill.hint}` : ""}
            <InfoHint title="What's listed here" className="ml-1 align-middle">
              <p>The requests behind what you clicked, latest start first. The day total sums every request listed, any status.</p>
            </InfoHint>
          </SheetDescription>
        </SheetHeader>
        <div className="space-y-1.5 px-4 pb-6">
          {rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing matches this.</p>
          ) : rows.map((l) => (
            <div key={l.id} className="rounded-md border px-3 py-2 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-semibold">{l.employeeName}</span>
                <span className="text-muted-foreground">{l.employeeRole}</span>
                <Badge variant="secondary" className="font-normal">{l.categoryName ?? titleCase(l.type ?? "leave")}</Badge>
                <StatusBadge status={l.status} />
                {l.plannedType ? (
                  <Badge variant="outline" className={cn("font-normal", l.plannedType === "planned" ? "border-emerald-500/40 text-emerald-700 dark:text-emerald-300" : "border-[#b07800]/40 text-[#8a5e00] dark:text-[#fab219]")}>
                    {l.plannedType === "planned" ? "Planned" : "Unplanned"}
                  </Badge>
                ) : null}
              </div>
              <div className="mt-0.5 text-[11px] text-muted-foreground">
                {fmtDate(l.startDate)}{l.startDate !== l.endDate ? ` → ${fmtDate(l.endDate)}` : ""} · {l.days} day{l.days > 1 ? "s" : ""}
                {l.reason ? ` · "${l.reason}"` : ""}
              </div>
              {l.status === "rejected" && l.decisionNote ? (
                <div className="mt-0.5 text-[11px] text-[#b02b2b] dark:text-[#f08585]">Rejected: {l.decisionNote}</div>
              ) : null}
            </div>
          ))}
        </div>
      </SheetContent>
    </Sheet>
  );
}

/** Leave → Summary: what the leave picture actually looks like — volume,
 *  approval outcomes, planned vs unplanned, who is taking it, and who is
 *  running out of balance. */
export function LeaveSummaryView({ slug }: { slug: string }) {
  const { data, error, loading, refresh } = useApi<{ leaves: LeaveRow[] }>(
    `/api/projects/${slug}/leave?status=all`
  );
  const { data: rosterData } = useApi<{ employees: RosterRow[] }>(`/api/projects/${slug}/employees`);
  const [sort, setSort] = useState<SortKey>("days");
  const [drill, setDrill] = useState<Drill | null>(null);

  const roster = useMemo(
    () => (rosterData?.employees ?? []).filter((e) => e.status === "active"),
    [rosterData]
  );
  const s = useMemo(() => summarize(data?.leaves ?? [], roster), [data, roster]);

  const people = useMemo(() => {
    const by: Record<SortKey, (a: PersonLeave, b: PersonLeave) => number> = {
      days: (a, b) => b.approvedDays - a.approvedDays,
      requests: (a, b) => b.requests - a.requests,
      unplanned: (a, b) => b.unplanned - a.unplanned,
      remaining: (a, b) => (a.remaining ?? 9999) - (b.remaining ?? 9999),
    };
    return [...s.people].sort((a, b) => by[sort](a, b) || a.name.localeCompare(b.name));
  }, [s, sort]);

  function exportCsv() {
    downloadCsv(`${slug}-leave-summary.csv`, people.map((p) => ({
      Name: p.name, Role: p.jobRole, Requests: p.requests,
      "Approved days": p.approvedDays, "Pending days": p.pendingDays,
      Planned: p.planned, Unplanned: p.unplanned,
      "Days left": p.remaining ?? "unlimited",
    })));
    toast.success("Leave summary CSV downloaded");
  }

  if (loading && !data) return <PageSkeleton />;
  if (error) return <LoadError message={error} onRetry={refresh} />;
  if (!data?.leaves.length) {
    return <EmptyState icon={Plane} title="No leave requests yet"
      description="Once requests are filed, this tab summarises volume, approvals and who's taking leave." />;
  }

  const maxMonth = Math.max(...s.months.map((m) => m.days), 1);
  const maxCat = Math.max(...s.categories.map((c) => c.days), 1);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-1 text-xs text-muted-foreground">
          All {s.total} request{s.total === 1 ? "" : "s"} on record · {roster.length} active team members
          <InfoHint title="Where this tab's numbers come from">
            <p>Every leave request in this project, any status, up to the latest 300. Active team members = roster members with status Active.</p>
          </InfoHint>
        </span>
        <span className="flex items-center gap-1">
          <Button variant="outline" size="sm" onClick={exportCsv}>
            <Download className="size-4" /> Export summary
          </Button>
          <InfoHint title="Export summary">
            <p>Downloads the &ldquo;Every team member&rdquo; table as a CSV, in its current sort order.</p>
          </InfoHint>
        </span>
      </div>

      {/* headline */}
      <BlurFade>
        <Card className="border-primary/20 bg-primary/[0.04]">
          <CardContent className="flex items-start gap-3 py-4 text-sm leading-relaxed">
            <Sparkles className="mt-0.5 size-4 shrink-0 text-primary" />
            <p>
              <b>{s.daysByStatus.approved}</b> days of leave approved across <b>{s.counts.approved}</b> request
              {s.counts.approved === 1 ? "" : "s"}, taken by <b>{s.takers}</b> of {roster.length} people
              {s.takers ? <> (averaging <b>{s.avgDaysPerTaker.toFixed(1)}</b> days each)</> : null}.
              {s.approvalRate !== null ? <> <b>{s.approvalRate}%</b> of decided requests were approved.</> : null}
              {s.unplannedRate !== null ? <> <b>{s.unplannedRate}%</b> of approved leave was unplanned.</> : null}
              {s.counts.pending ? <> <b>{s.counts.pending}</b> request{s.counts.pending === 1 ? "" : "s"} still awaiting a decision.</> : " Nothing is waiting for a decision."}
              {s.lowBalance.length ? <> <b>{s.lowBalance.length}</b> {s.lowBalance.length === 1 ? "person is" : "people are"} down to 2 days or fewer.</> : null}
            </p>
            <InfoHint title="Summary" className="mt-0.5">
              <p>Built from the same numbers as the cards below. Average = approved days ÷ active people who took any.</p>
            </InfoHint>
          </CardContent>
        </Card>
      </BlurFade>

      {/* headline numbers */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <StatCard label="Days approved" value={s.daysByStatus.approved} icon={CalendarCheck}
          info={<p>Days of every <b>approved</b> request added together — calendar days, first to last date inclusive.</p>}
          onClick={() => setDrill({ title: "Approved leave — who and when", predicate: (l) => l.status === "approved" })} />
        <StatCard label="Requests" value={s.total} icon={Plane}
          hint={`${s.counts.approved} approved · ${s.counts.rejected} rejected`}
          info={<p>Every leave request on record, any status.</p>}
          onClick={() => setDrill({ title: "Every leave request", predicate: () => true })} />
        <StatCard label="Awaiting decision" value={s.counts.pending} icon={Clock3}
          hint={s.daysByStatus.pending ? `${s.daysByStatus.pending} days` : undefined}
          tone={s.counts.pending ? "warning" : "default"}
          info={<p>Requests not yet approved or rejected. Pending days already count against a person&rsquo;s balance.</p>}
          onClick={() => setDrill({ title: "Awaiting a decision", predicate: (l) => l.status === "pending" })} />
        <StatCard label="% approved" value={s.approvalRate ?? 0} icon={TrendingUp}
          hint={s.approvalRate === null ? "nothing decided yet" : "of decided requests"}
          tone={(s.approvalRate ?? 0) >= 80 ? "success" : "default"}
          info={<p>Approved ÷ (approved + rejected); pending and cancelled are left out. Green at 80%+.</p>}
          onClick={() => setDrill({ title: "Decided requests — approved & rejected", predicate: (l) => l.status === "approved" || l.status === "rejected" })} />
        <StatCard label="% unplanned" value={s.unplannedRate ?? 0} icon={CalendarClock}
          hint={`${s.unplanned} of ${s.planned + s.unplanned} tagged`}
          tone={(s.unplannedRate ?? 0) > 40 ? "warning" : "default"}
          info={<p>Unplanned ÷ (planned + unplanned) approved requests — requests, not days. Amber above 40%.</p>}
          onClick={() => setDrill({ title: "Unplanned leave", predicate: (l) => l.status === "approved" && l.plannedType === "unplanned" })} />
        <StatCard label="People took leave" value={s.takers} icon={Users}
          hint={`of ${roster.length} active`}
          info={<p>Active team members with at least one approved day of leave.</p>}
          onClick={() => setDrill({ title: "People who took leave", predicate: (l) => l.status === "approved" })} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* status donut */}
        <BlurFade delay={0.05}>
          <Card className="h-full">
            <CardHeader className="flex-row items-center justify-between">
              <CardTitle className="flex items-center gap-1 text-base">
                Request outcomes
                <InfoHint title="Request outcomes">
                  <p>All {s.total} requests by status, with count, share and days (&ldquo;d&rdquo;). Centre = approved ÷ <i>all</i> requests.</p>
                </InfoHint>
              </CardTitle>
              <span className="text-xs text-muted-foreground">{s.total} requests</span>
            </CardHeader>
            <CardContent className="flex flex-wrap items-center gap-5">
              <Donut
                slices={STATUS_ROWS.map((r) => ({ key: r.key, label: r.label, value: s.counts[r.key] ?? 0, className: r.arc }))}
                total={s.total}
                centerValue={`${pct(s.counts.approved ?? 0, s.total)}%`}
                centerLabel="approved"
              />
              <div className="min-w-[190px] flex-1 space-y-1.5">
                {STATUS_ROWS.map((row) => {
                  const n = s.counts[row.key] ?? 0;
                  const Icon = row.icon;
                  return (
                    <button key={row.key} type="button" disabled={!n}
                      onClick={() => setDrill({ title: `${row.label} requests`, predicate: (l) => l.status === row.key })}
                      className={cn("flex w-full items-center gap-2 rounded px-1 py-0.5 text-xs enabled:hover:bg-accent enabled:cursor-pointer", !n && "opacity-45")}
                      title={`${row.label}: ${n} request(s), ${s.daysByStatus[row.key] ?? 0} days`}>
                      <span className={cn("size-2.5 shrink-0 rounded-full", row.dot)} />
                      <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                      <span className="min-w-0 flex-1 truncate text-left font-medium">{row.label}</span>
                      <span className="shrink-0 tabular-nums">
                        <b>{n}</b> <span className="text-muted-foreground">{pct(n, s.total)}% · {s.daysByStatus[row.key] ?? 0}d</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </CardContent>
          </Card>
        </BlurFade>

        {/* planned vs unplanned */}
        <BlurFade delay={0.1}>
          <Card className="h-full">
            <CardHeader className="flex-row items-center justify-between">
              <CardTitle className="flex items-center gap-1 text-base">
                Planned vs unplanned
                <InfoHint title="Planned vs unplanned">
                  <p>Approved requests (not days) by the approver&rsquo;s tag. Centre = unplanned ÷ (planned + unplanned).</p>
                </InfoHint>
              </CardTitle>
              <span className="text-xs text-muted-foreground">approved leave</span>
            </CardHeader>
            <CardContent className="flex flex-wrap items-center gap-5">
              {s.planned + s.unplanned === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Nothing tagged yet — approvers choose planned or unplanned when approving a request.
                </p>
              ) : (
                <>
                  <Donut
                    slices={[
                      { key: "planned", label: "Planned", value: s.planned, className: PLANNED.arc },
                      { key: "unplanned", label: "Unplanned", value: s.unplanned, className: UNPLANNED.arc },
                    ]}
                    total={s.planned + s.unplanned}
                    centerValue={`${s.unplannedRate ?? 0}%`}
                    centerLabel="unplanned"
                  />
                  <div className="min-w-[170px] flex-1 space-y-1.5 text-xs">
                    <button type="button" disabled={!s.planned}
                      onClick={() => setDrill({ title: "Planned leave", predicate: (l) => l.status === "approved" && l.plannedType === "planned" })}
                      className="flex w-full items-center gap-2 rounded px-1 py-0.5 enabled:hover:bg-accent enabled:cursor-pointer disabled:opacity-45">
                      <span className={cn("size-2.5 rounded-full", PLANNED.dot)} />
                      <CalendarCheck className="size-3.5 text-muted-foreground" />
                      <span className="min-w-0 flex-1 text-left font-medium">Planned</span>
                      <span className="tabular-nums"><b>{s.planned}</b></span>
                    </button>
                    <button type="button" disabled={!s.unplanned}
                      onClick={() => setDrill({ title: "Unplanned leave", predicate: (l) => l.status === "approved" && l.plannedType === "unplanned" })}
                      className="flex w-full items-center gap-2 rounded px-1 py-0.5 enabled:hover:bg-accent enabled:cursor-pointer disabled:opacity-45">
                      <span className={cn("size-2.5 rounded-full", UNPLANNED.dot)} />
                      <CalendarClock className="size-3.5 text-muted-foreground" />
                      <span className="min-w-0 flex-1 text-left font-medium">Unplanned</span>
                      <span className="tabular-nums"><b>{s.unplanned}</b></span>
                    </button>
                    {s.untagged ? (
                      <p className="pt-1 text-[11px] text-muted-foreground">
                        {s.untagged} approved before tagging existed.
                      </p>
                    ) : null}
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </BlurFade>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* by category */}
        <BlurFade delay={0.15}>
          <Card className="h-full">
            <CardHeader className="flex-row items-center justify-between">
              <CardTitle className="flex items-center gap-1 text-base">
                Days by leave type
                <InfoHint title="Days by leave type">
                  <p>Bars and bold numbers are <b>approved</b> days per category; &ldquo;×N&rdquo; counts its requests, any status.</p>
                </InfoHint>
              </CardTitle>
              <span className="text-xs text-muted-foreground">approved days</span>
            </CardHeader>
            <CardContent className="space-y-2">
              {s.categories.map((c) => (
                <button key={c.name} type="button"
                  onClick={() => setDrill({ title: `${c.name} — approved days`, predicate: (l) => l.status === "approved" && (l.categoryName ?? titleCase(l.type ?? "leave")) === c.name })}
                  className="flex w-full items-center gap-2 rounded px-1 py-0.5 text-xs hover:bg-accent"
                  title={`${c.name}: ${c.days} approved day(s) across ${c.requests} request(s)`}>
                  <span className="w-36 shrink-0 truncate text-left font-medium">{c.name}</span>
                  <div className="h-3.5 min-w-0 flex-1 overflow-hidden rounded bg-muted">
                    <div className={cn("h-full rounded", BAR)} style={{ width: `${(c.days / maxCat) * 100}%` }} />
                  </div>
                  <span className="w-16 shrink-0 text-right tabular-nums">
                    <b>{c.days}</b>d <span className="text-muted-foreground">×{c.requests}</span>
                  </span>
                </button>
              ))}
            </CardContent>
          </Card>
        </BlurFade>

        {/* by month */}
        <BlurFade delay={0.2}>
          <Card className="h-full">
            <CardHeader className="flex-row items-center justify-between">
              <CardTitle className="flex items-center gap-1 text-base">
                Leave days by month
                <InfoHint title="Leave days by month">
                  <p>Approved days by the month each request <b>starts</b> in. Latest 12 months with leave; empty months are skipped.</p>
                </InfoHint>
              </CardTitle>
              <span className="text-xs text-muted-foreground">when leave starts</span>
            </CardHeader>
            <CardContent>
              {s.months.length === 0 ? (
                <p className="text-sm text-muted-foreground">No approved leave yet.</p>
              ) : (
                <>
                  <div className="flex h-32 items-end gap-2">
                    {s.months.map((m) => (
                      <button key={m.m} type="button"
                        onClick={() => setDrill({ title: `${m.label} — approved leave`, predicate: (l) => l.status === "approved" && l.startDate.slice(0, 7) === m.m })}
                        className="press-scale flex min-w-0 flex-1 flex-col items-center gap-1 rounded hover:bg-accent"
                        title={`${m.m}: ${m.days} day(s)`}>
                        <span className="text-[10px] tabular-nums text-muted-foreground">{m.days}</span>
                        <div className="flex w-full flex-1 items-end">
                          <div className={cn("w-full rounded-t-[4px]", BAR)}
                            style={{ height: `${Math.max(3, (m.days / maxMonth) * 100)}%` }} />
                        </div>
                        <span className="text-[10px] font-medium">{m.label}</span>
                      </button>
                    ))}
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </BlurFade>
      </div>

      {/* low balance */}
      {s.lowBalance.length ? (
        <BlurFade delay={0.25}>
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-1 text-base">
                Running out of balance
                <InfoHint title="Running out of balance">
                  <p>Active team members with 2 or fewer days left, lowest first. Days left = umbrella minus pending + approved quota days.</p>
                </InfoHint>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-1.5">
              {s.lowBalance.slice(0, 8).map((p) => (
                <button key={p.id} type="button"
                  onClick={() => setDrill({ title: `${p.name} — leave history`, predicate: (l) => l.employeeId === p.id })}
                  className="flex w-full items-center gap-2.5 rounded px-1 py-0.5 text-xs hover:bg-accent">
                  <UserAvatar name={p.name} className="size-6 text-[9px]" />
                  <span className="min-w-0 flex-1 truncate text-left font-medium">{p.name}</span>
                  <span className="text-muted-foreground">{p.approvedDays} taken</span>
                  <span className={cn("w-24 text-right font-semibold tabular-nums",
                    (p.remaining ?? 0) <= 0 ? "text-[#d03b3b]" : "text-[#fab219]")}>
                    {Math.max(p.remaining ?? 0, 0)} days left
                  </span>
                </button>
              ))}
            </CardContent>
          </Card>
        </BlurFade>
      ) : null}

      {/* everyone */}
      <BlurFade delay={0.3}>
        <Card className="overflow-hidden py-0">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/40 px-4 py-2.5">
            <span className="flex items-center gap-1 text-sm font-bold">
              Every team member
              <InfoHint title="Every team member">
                <p>One row per active roster member, including people who have never asked for leave.</p>
              </InfoHint>
            </span>
            <div className="flex items-center gap-1">
              <Select value={sort} onValueChange={(v) => setSort(v as SortKey)}>
                <SelectTrigger className="h-8 w-48 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {SORTS.map((o) => <SelectItem key={o.key} value={o.key}>{o.label}</SelectItem>)}
                </SelectContent>
              </Select>
              <InfoHint title="Sort">
                <p>Reorders the table and Export summary; ties go by name. With lowest balance, people with no cap go last.</p>
              </InfoHint>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] border-collapse text-xs">
              <thead>
                <tr className="border-b bg-muted/20 text-[11px] text-muted-foreground">
                  <th className="sticky left-0 z-10 bg-card px-3 py-2 text-left font-semibold">
                    <span className="inline-flex items-center gap-1">
                      Team member
                      <InfoHint title="Team member">
                        <p>Name and job role from the roster.</p>
                      </InfoHint>
                    </span>
                  </th>
                  {["Requests", "Days taken", "Pending", "Planned", "Unplanned", "Days left"].map((h) => (
                    <th key={h} className="px-3 py-2 text-right font-semibold">
                      <span className="inline-flex items-center justify-end gap-1">
                        {h}
                        <InfoHint title={h}>{COLUMN_HINTS[h]}</InfoHint>
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {people.map((p) => {
                  const low = p.remaining !== null && p.remaining <= 2;
                  return (
                    <tr key={p.id} onClick={() => setDrill({ title: `${p.name} — leave history`, predicate: (l) => l.employeeId === p.id })}
                      className={cn("cursor-pointer border-b last:border-0 hover:bg-muted/20", low && "bg-[#fab219]/[0.06]")}>
                      <td className="sticky left-0 z-10 bg-card px-3 py-1.5">
                        <div className="flex items-center gap-2">
                          <UserAvatar name={p.name} className="size-6 text-[9px]" />
                          <div className="min-w-0">
                            <div className="truncate text-[13px] font-medium">{p.name}</div>
                            <div className="text-[10px] text-muted-foreground">{p.jobRole}</div>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{p.requests || "—"}</td>
                      <td className="px-3 py-1.5 text-right font-semibold tabular-nums">{p.approvedDays || "—"}</td>
                      <td className={cn("px-3 py-1.5 text-right tabular-nums", p.pendingDays && "font-semibold text-[#b07800] dark:text-[#fab219]")}>{p.pendingDays || "—"}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{p.planned || "—"}</td>
                      <td className={cn("px-3 py-1.5 text-right tabular-nums", p.unplanned && "font-semibold")}>{p.unplanned || "—"}</td>
                      <td className={cn("px-3 py-1.5 text-right font-semibold tabular-nums", low && "text-[#b07800] dark:text-[#fab219]")}>
                        {p.remaining === null ? "∞" : Math.max(p.remaining, 0)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="border-t px-4 py-2 text-[11px] text-muted-foreground">
            Days taken counts approved leave only · rows tinted amber have 2 days or fewer left · click a row for that person&apos;s leave history
          </p>
        </Card>
      </BlurFade>

      <LeaveDrillDrawer drill={drill} leaves={data?.leaves ?? []} onClose={() => setDrill(null)} />
    </div>
  );
}
