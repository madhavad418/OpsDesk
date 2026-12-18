"use client";

import { useMemo } from "react";
import Link from "next/link";
import {
  Users, CheckCircle2, ShieldCheck, ClipboardCheck, Clock3, AlertTriangle, XCircle,
  Dices, ChevronRight, Armchair, CalendarCheck,
} from "lucide-react";
import { useApi } from "@/hooks/use-api";
import { PageHeader } from "@/components/shared/page-header";
import { LeaveLoadBar } from "@/components/shared/leave-load-bar";
import { StatCard } from "@/components/shared/stat-card";
import { PageSkeleton, LoadError } from "@/components/shared/loading";
import { LeaveCalendar } from "@/components/shared/leave-calendar";
import { RoleBreakdownChart } from "@/components/shared/role-breakdown-chart";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { BlurFade } from "@/components/ui/blur-fade";
import { fmtDate, fmtDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { InfoHint } from "@/components/shared/info-hint";

/* ----------------------------- API shapes ------------------------------ */

interface Summary {
  project: { name: string; city?: string; client: string };
  today: string;
  headcount: { total: number; active: number; pipeline: number; inactive: number; drivers: number; mappers: number };
  attendanceToday: Record<string, number>;
  complianceTotals: Record<string, number>;
  complianceByControl: {
    id: string; name: string; valid: number; due_soon: number; overdue: number;
    missing: number; applicable: number; needsAction: number; pct: number;
  }[];
  pendingLeaveCount: number;
  pendingDocs: number;
  reminders: { employeeId: string; employeeName: string; controlName: string; status: string; nextDueAt?: string; daysLeft?: number }[];
  remindersTotal: number;
  trend: { date: string; present: number; total: number }[];
  recentAudit: { id: string; actorName: string; action: string; summary: string; createdAt: string }[];
}

interface DailyControl {
  kpis: { scheduled: number; checkedIn: number; openSeats: number; pendingLeave: number; pendingReview: number };
  alerts: {
    overWeeklyLimit: { name: string; hours: number }[];
    openSeatsToday: number; pendingAttendanceReview: number; pendingComplianceRecords: number;
  };
}

interface SurpriseState {
  controls: {
    id: string; name: string; nextDueOn: string | null;
    draw: null | { drawnOn: string; dueBy: string; rows: unknown[]; counts: Record<"pending" | "submitted" | "cleared" | "failed", number> };
  }[];
}

interface AuditState {
  config: { enabled: boolean; percent: number };
  nextDueOn: string | null;
  batch: null | { drawnOn: string; dueBy: string; overdue: boolean; counts: Record<"pending" | "validated" | "flagged", number> };
}

/* ------------------------------ palette -------------------------------- */

/** Status palette from the validated data-viz reference — fixed, never
 *  themed. Each status is drawn as its own row with an icon + label, never as
 *  touching fills, so hue never carries the meaning alone. */
const COMPLIANCE_ROWS = [
  { key: "valid", label: "Valid", icon: CheckCircle2, bar: "bg-[#0ca30c]" },
  { key: "due_soon", label: "Due soon", icon: Clock3, bar: "bg-[#fab219]" },
  { key: "overdue", label: "Overdue", icon: AlertTriangle, bar: "bg-[#ec835a]" },
  { key: "missing", label: "Missing", icon: XCircle, bar: "bg-[#d03b3b]" },
] as const;

// Single-series sequential hue (blue step 450 light / 400 dark).
const TREND_BAR = "bg-[#2a78d6] dark:bg-[#3987e5]";

/* -------------------------------- page --------------------------------- */

/** Overview — the whole project at a glance: headline numbers, the trends
 *  and mixes behind them, and what needs a decision. The shift-by-shift
 *  live board lives on Daily Control; this page links there rather than
 *  repeating it. */
export function OverviewBoard({ slug, showHeader = true }: { slug: string; showHeader?: boolean }) {
  const { data, error, loading, refresh } = useApi<Summary>(`/api/projects/${slug}/summary`);
  const { data: dc } = useApi<DailyControl>(`/api/projects/${slug}/daily-control`);
  const { data: roster } = useApi<{ employees: { jobRole: string; status: string }[] }>(`/api/projects/${slug}/employees`);
  const { data: surprise } = useApi<SurpriseState>(`/api/projects/${slug}/surprise`);
  const { data: audit } = useApi<AuditState>(`/api/projects/${slug}/compliance-audit`);

  const compliance = useMemo(() => {
    const t = data?.complianceTotals ?? {};
    const applicable = (t.valid ?? 0) + (t.due_soon ?? 0) + (t.overdue ?? 0) + (t.missing ?? 0);
    const pct = applicable ? Math.round(((t.valid ?? 0) / applicable) * 100) : 0;
    return { applicable, pct, needAction: (t.overdue ?? 0) + (t.missing ?? 0) };
  }, [data]);

  const trend = useMemo(() => {
    const rows = data?.trend ?? [];
    const rates = rows.map((r) => (r.total ? Math.round((r.present / r.total) * 100) : 0));
    const avg = rates.length ? Math.round(rates.reduce((a, b) => a + b, 0) / rates.length) : 0;
    return { rows, rates, avg };
  }, [data]);

  if (loading) return <PageSkeleton />;
  if (error || !data) return <LoadError message={error ?? "Failed to load"} onRetry={refresh} />;

  const att = data.attendanceToday;
  const onShift = (att.present ?? 0) + (att.late ?? 0) + (att.half_day ?? 0);
  const scheduled = dc?.kpis.scheduled ?? data.headcount.active;
  const onShiftPct = scheduled ? Math.round((onShift / scheduled) * 100) : 0;
  const pendingReview = dc?.kpis.pendingReview ?? data.pendingLeaveCount + data.pendingDocs;
  const attention = data.reminders.filter((r) => r.status !== "due_soon").slice(0, 6);
  const surpriseRound = surprise?.controls.find((c) => c.draw) ?? surprise?.controls[0];
  const alerts = dc?.alerts;

  return (
    <div className="space-y-4">
      {showHeader ? (
        <PageHeader
          title={`${data.project.city ?? data.project.name} at a glance`}
          description={[data.project.client, fmtDate(data.today)].filter(Boolean).join(" · ")}
          info={<p>The whole project today; every tile links to where you act on it. % compliant = valid ÷ all applicable person-checks, senior-approved records only.</p>}
        />
      ) : null}

      {/* headline numbers */}
      {/* Leave load against the cap — the same rule the approver is
          warned about, shown where the day is actually watched. */}
      <LeaveLoadBar slug={slug} date={data.today} className="mb-4" />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Link href={`/p/${slug}/roster`}>
          <StatCard label="Active team" value={data.headcount.active} icon={Users}
            hint={`${data.headcount.drivers} drivers · ${data.headcount.mappers} mappers · ${data.headcount.pipeline} in pipeline`} />
        </Link>
        <Link href={`/p/${slug}/attendance`}>
          <StatCard label="On shift today" value={onShift} icon={CalendarCheck}
            hint={`${onShiftPct}% of ${scheduled} scheduled · ${att.unmarked ?? 0} unmarked`}
            tone={onShiftPct >= 90 ? "success" : onShiftPct >= 70 ? "warning" : "danger"} />
        </Link>
        <Link href={`/p/${slug}/compliance`}>
          <StatCard label="% compliant" value={compliance.pct} icon={ShieldCheck}
            hint={compliance.needAction ? `${compliance.needAction} checks overdue or missing` : "Nothing overdue"}
            tone={compliance.pct >= 90 ? "success" : compliance.pct >= 70 ? "warning" : "danger"} />
        </Link>
        <Link href={`/p/${slug}/approvals`}>
          <StatCard label="Awaiting approval" value={pendingReview} icon={ClipboardCheck}
            hint={`${data.pendingLeaveCount} leave · ${data.pendingDocs} documents · ${alerts?.pendingComplianceRecords ?? 0} checks`}
            tone={pendingReview > 0 ? "warning" : "default"} />
        </Link>
      </div>

      {/* trends & mixes */}
      <div className="grid gap-4 lg:grid-cols-2">
        <BlurFade delay={0.05}>
          <Card className="h-full">
            <CardHeader className="flex-row items-center justify-between">
              <CardTitle className="flex items-center gap-1 text-base">
                Attendance — last 14 days
                <InfoHint title="Attendance — last 14 days">
                  <p>Each bar = people marked present, late or half day ÷ active headcount ({data.headcount.active}). A day with nothing marked shows 0%.</p>
                </InfoHint>
              </CardTitle>
              <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                <span>avg <b className="text-foreground">{trend.avg}%</b> on shift</span>
                <InfoHint title="avg on shift">
                  <p>Simple average of the 14 daily percentages; days with nothing recorded count as 0%.</p>
                </InfoHint>
              </span>
            </CardHeader>
            <CardContent>
              {trend.rows.length === 0 || trend.rows.every((r) => r.present === 0) ? (
                <p className="text-sm text-muted-foreground">
                  No check-ins recorded in the last 14 days — attendance is marked on the{" "}
                  <Link href={`/p/${slug}/attendance`} className="text-primary hover:underline">Attendance</Link> page.
                </p>
              ) : (
                <>
                  <div className="flex h-28 items-end gap-1">
                    {trend.rows.map((r, i) => (
                      <div key={r.date} className="group relative flex min-w-0 flex-1 items-end"
                        title={`${fmtDate(r.date)}: ${r.present} of ${r.total} on shift (${trend.rates[i]}%)`}>
                        <div
                          className={cn("w-full rounded-t-[4px] transition-opacity group-hover:opacity-80", TREND_BAR,
                            r.date === data.today && "ring-2 ring-primary/40 ring-offset-1 ring-offset-card")}
                          style={{ height: `${Math.max(3, trend.rates[i] ?? 0)}%` }}
                        />
                      </div>
                    ))}
                  </div>
                  <div className="mt-1 flex justify-between text-[10px] text-muted-foreground">
                    <span>{fmtDate(trend.rows[0]!.date)}</span>
                    <span>today</span>
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </BlurFade>

        <BlurFade delay={0.1}>
          <Card className="h-full">
            <CardHeader className="flex-row items-center justify-between">
              <CardTitle className="flex items-center gap-1 text-base">
                Compliance status
                <InfoHint title="Compliance status">
                  <p>Every active person × every check for their role, from senior-approved records only. Each % is of the checks tracked.</p>
                </InfoHint>
              </CardTitle>
              <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                <span>{compliance.applicable} checks tracked</span>
                <InfoHint title="checks tracked">
                  <p>Valid + due soon + overdue + missing person-checks. Checks that do not apply to a role are left out.</p>
                </InfoHint>
              </span>
            </CardHeader>
            <CardContent className="space-y-2.5">
              {COMPLIANCE_ROWS.map((row) => {
                const n = data.complianceTotals[row.key] ?? 0;
                const pct = compliance.applicable ? Math.round((n / compliance.applicable) * 100) : 0;
                const Icon = row.icon;
                return (
                  <Link key={row.key} href={`/p/${slug}/compliance`}
                    className="flex items-center gap-2 text-xs hover:opacity-80" title={`${row.label}: ${n} (${pct}%)`}>
                    <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="w-16 shrink-0 font-medium">{row.label}</span>
                    <div className="h-3 min-w-0 flex-1 overflow-hidden rounded bg-muted">
                      <div className={cn("h-full rounded", row.bar)} style={{ width: `${pct}%` }} />
                    </div>
                    <span className="w-14 shrink-0 text-right tabular-nums">
                      <b>{n}</b> <span className="text-muted-foreground">{pct}%</span>
                    </span>
                  </Link>
                );
              })}

              {/* Which check is actually short — "91 missing" is only useful
                  once you know it's mostly BGV. Worst control first. */}
              {data.complianceByControl?.length ? (
                <div className="mt-3 border-t pt-3">
                  <div className="mb-1.5 flex items-center justify-between text-[11px] text-muted-foreground">
                    <span className="inline-flex items-center gap-1">
                      <span className="font-semibold uppercase tracking-wide">By check</span>
                      <InfoHint title="By check">
                        <p>The same counts per check, worst first; &ldquo;never done&rdquo; = Missing. The % is valid ÷ tracked for that check.</p>
                      </InfoHint>
                    </span>
                    <span>overdue · missing</span>
                  </div>
                  <div className="space-y-1">
                    {data.complianceByControl.map((c) => (
                      <Link key={c.id} href={`/p/${slug}/compliance`}
                        className="flex items-center gap-2 rounded px-1 py-1 text-xs hover:bg-accent"
                        title={`${c.name}: ${c.valid} valid, ${c.due_soon} due soon, ${c.overdue} overdue, ${c.missing} never done — of ${c.applicable} people`}>
                        <span className="min-w-0 flex-1 truncate font-medium">{c.name}</span>
                        {c.needsAction === 0 ? (
                          <span className="shrink-0 font-semibold text-[#0ca30c]">all clear</span>
                        ) : (
                          <span className="flex shrink-0 items-center gap-2 tabular-nums">
                            {c.overdue ? <span className="font-semibold text-[#ec835a]">{c.overdue} overdue</span> : null}
                            {c.missing ? <span className="font-semibold text-[#d03b3b]">{c.missing} never done</span> : null}
                          </span>
                        )}
                        <span className="w-9 shrink-0 text-right tabular-nums text-muted-foreground">{c.pct}%</span>
                      </Link>
                    ))}
                  </div>
                </div>
              ) : null}
            </CardContent>
          </Card>
        </BlurFade>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <BlurFade delay={0.15}>
          {roster ? <RoleBreakdownChart slug={slug} employees={roster.employees} className="h-full" /> : <Card className="h-full" />}
        </BlurFade>

        <BlurFade delay={0.2}>
          <Card className="h-full">
            <CardHeader className="flex-row items-center justify-between">
              <CardTitle className="flex items-center gap-1 text-base">
                Needs attention
                <InfoHint title="Needs attention">
                  <p>Up to 6 overdue or never-done person-checks, then anyone over 48 hours in the last 7 days and today&apos;s open car × shift seats.</p>
                </InfoHint>
              </CardTitle>
              {data.remindersTotal > attention.length ? (
                <Link href={`/p/${slug}/compliance`} className="text-xs text-primary hover:underline">
                  all {data.remindersTotal} <ChevronRight className="inline size-3" />
                </Link>
              ) : null}
            </CardHeader>
            <CardContent className="space-y-1.5">
              {attention.length === 0 ? (
                <p className="text-sm text-muted-foreground">No overdue or missing checks.</p>
              ) : attention.map((r) => (
                <div key={`${r.employeeId}_${r.controlName}`} className="flex items-center gap-2 text-xs">
                  {r.status === "overdue"
                    ? <AlertTriangle className="size-3.5 shrink-0 text-[#ec835a]" />
                    : <XCircle className="size-3.5 shrink-0 text-[#d03b3b]" />}
                  <span className="min-w-0 flex-1 truncate"><b>{r.employeeName}</b> · {r.controlName}</span>
                  <span className="shrink-0 text-muted-foreground">
                    {r.status === "overdue" ? `overdue ${Math.abs(r.daysLeft ?? 0)}d` : "never done"}
                  </span>
                </div>
              ))}
              {alerts?.overWeeklyLimit.map((a) => (
                <div key={a.name} className="flex items-center gap-2 text-xs">
                  <Clock3 className="size-3.5 shrink-0 text-[#d03b3b]" />
                  <span className="min-w-0 flex-1 truncate"><b>{a.name}</b> · weekly hours</span>
                  <span className="shrink-0 text-muted-foreground">{a.hours}h / 48h</span>
                </div>
              ))}
              {alerts && alerts.openSeatsToday > 0 ? (
                <div className="flex items-center gap-2 text-xs">
                  <Armchair className="size-3.5 shrink-0 text-[#fab219]" />
                  <span className="min-w-0 flex-1"><b>{alerts.openSeatsToday}</b> open seat{alerts.openSeatsToday === 1 ? "" : "s"} today</span>
                  <Link href={`/p/${slug}/roster`} className="shrink-0 text-primary hover:underline">fill</Link>
                </div>
              ) : null}
            </CardContent>
          </Card>
        </BlurFade>
      </div>

      {/* programmes running in the background */}
      <div className="grid gap-4 lg:grid-cols-3">
        <BlurFade delay={0.25}>
          <Card className="h-full">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Dices className="size-4 text-primary" /> Random tests
                <InfoHint title="Random tests">
                  <p>Surprise-frequency checks: each round draws a share of people (skipping anyone drawn recently), who owe a test by the next round. Shows the first check with a round drawn.</p>
                </InfoHint>
              </CardTitle>
            </CardHeader>
            <CardContent className="text-xs text-muted-foreground">
              {!surpriseRound ? (
                <p>Not switched on for any control.</p>
              ) : !surpriseRound.draw ? (
                <p>{surpriseRound.name} — first draw {surpriseRound.nextDueOn ? fmtDate(surpriseRound.nextDueOn) : "soon"}.</p>
              ) : (
                <>
                  <p className="mb-2"><b className="text-foreground">{surpriseRound.name}</b> · drawn {fmtDate(surpriseRound.draw.drawnOn)} · due {fmtDate(surpriseRound.draw.dueBy)}</p>
                  <div className="flex flex-wrap gap-1.5">
                    <Badge variant={surpriseRound.draw.counts.pending ? "destructive" : "secondary"}>{surpriseRound.draw.counts.pending} pending</Badge>
                    <Badge variant="secondary">{surpriseRound.draw.counts.submitted} in review</Badge>
                    <Badge variant="secondary">{surpriseRound.draw.counts.cleared} cleared</Badge>
                    {surpriseRound.draw.counts.failed ? <Badge variant="destructive">{surpriseRound.draw.counts.failed} failed</Badge> : null}
                  </div>
                  {surpriseRound.nextDueOn ? <p className="mt-2">Next draw {fmtDate(surpriseRound.nextDueOn)}</p> : null}
                </>
              )}
            </CardContent>
          </Card>
        </BlurFade>

        <BlurFade delay={0.3}>
          <Card className="h-full">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <ClipboardCheck className="size-4 text-primary" /> Internal control
                <InfoHint title="Internal control">
                  <p>Weekly QA: a random {audit?.config.enabled ? `${audit.config.percent}%` : "share"} of compliance records, recent attendance and decided leave is drawn for a manager to re-check within 7 days. Flagged records go back for senior review.</p>
                </InfoHint>
              </CardTitle>
            </CardHeader>
            <CardContent className="text-xs text-muted-foreground">
              {!audit?.config.enabled ? (
                <p>Weekly QA sampling is off.</p>
              ) : !audit.batch ? (
                <p>First round {audit.nextDueOn ? fmtDate(audit.nextDueOn) : "soon"}.</p>
              ) : (
                <>
                  <p className="mb-2">{audit.config.percent}% sample · drawn {fmtDate(audit.batch.drawnOn)} · due {fmtDate(audit.batch.dueBy)}
                    {audit.batch.overdue ? <Badge variant="destructive" className="ml-1.5">overdue</Badge> : null}</p>
                  <div className="flex flex-wrap gap-1.5">
                    <Badge variant={audit.batch.counts.pending ? "destructive" : "secondary"}>{audit.batch.counts.pending} to review</Badge>
                    <Badge variant="secondary">{audit.batch.counts.validated} validated</Badge>
                    {audit.batch.counts.flagged ? <Badge variant="destructive">{audit.batch.counts.flagged} flagged</Badge> : null}
                  </div>
                  {audit.nextDueOn ? <p className="mt-2">Next round {fmtDate(audit.nextDueOn)}</p> : null}
                </>
              )}
            </CardContent>
          </Card>
        </BlurFade>

        <BlurFade delay={0.35}>
          <Card className="h-full">
            <CardHeader>
              <CardTitle className="flex items-center gap-1 text-base">
                Recent activity
                <InfoHint title="Recent activity">
                  <p>The latest audit-trail entries — who did what, and when. Only people allowed to see the audit trail see them.</p>
                </InfoHint>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-1.5">
              {data.recentAudit.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nothing logged yet.</p>
              ) : data.recentAudit.slice(0, 6).map((r) => (
                <div key={r.id} className="text-xs">
                  <div className="truncate">{r.summary}</div>
                  <div className="text-[10px] text-muted-foreground">{r.actorName} · {fmtDateTime(r.createdAt)}</div>
                </div>
              ))}
              <Link href={`/p/${slug}/audit`} className="block pt-1 text-xs text-primary hover:underline">
                Full audit trail <ChevronRight className="inline size-3" />
              </Link>
            </CardContent>
          </Card>
        </BlurFade>
      </div>

      <BlurFade delay={0.4}>
        <LeaveCalendar slug={slug} compact />
      </BlurFade>
    </div>
  );
}
