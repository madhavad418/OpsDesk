"use client";

import { use, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { toast } from "sonner";
import {
  Users, CalendarCheck, ShieldCheck, Plane, Download, TrendingUp, Timer,
  Clock3, FileText, Presentation, Table2, Loader2, AlertTriangle,
} from "lucide-react";
import { useApi } from "@/hooks/use-api";
import { PageHeader } from "@/components/shared/page-header";
import { OperationsBrand } from "@/components/shared/operations-brand";
import { StatCard } from "@/components/shared/stat-card";
import { PageSkeleton, LoadError } from "@/components/shared/loading";
import { TrendAreaChart } from "@/components/shared/trend-area-chart";
import { BarBreakdown } from "@/components/shared/bar-breakdown";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { BlurFade } from "@/components/ui/blur-fade";
import { InfoHint } from "@/components/shared/info-hint";
import { AiTab } from "./ai-tab";
import { SchedulesTab, ReportsPageInfo } from "./schedules-tab";
import { FleetTab, FleetPageInfo } from "./fleet-tab";
import { OpsBoard } from "./ops-board";
import { DailyControlBoard } from "@/components/daily-control/board";
import { downloadCsv } from "@/lib/csv";
import { fmtDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  buildAnalyticsPdf, buildAnalyticsPptx, downloadBlob, type ReportPayload, type ReportSection,
} from "@/lib/report-export";

// Reference dataviz-skill status palette (fixed, never themed) — used for
// state-based breakdowns (compliance status, leave status) so status color
// never doubles as a categorical series color elsewhere on the page.
const STATUS_COLOR = {
  good: "#0ca30c", warning: "#fab219", serious: "#ec835a", critical: "#d03b3b", neutral: "#898781",
};
// Reference dataviz-skill categorical theme, fixed order — used for identity
// data (job role, leave type) where no state/status meaning applies.
const CATEGORICAL = ["#2a78d6", "#eb6834", "#1baf7a", "#eda100", "#e87ba4", "#008300", "#4a3aa7", "#e34948"];

interface Analytics {
  range: { from: string; to: string };
  summary: {
    activeHeadcount: number; avgAttendanceRate: number; complianceValid: number;
    complianceIssues: number; leaveRequests: number; totalLeaveDays: number;
  };
  attendanceTrend: { date: string; rate: number; present: number; total: number }[];
  complianceBreakdown: Record<string, number>;
  complianceByControl: {
    id: string; name: string; valid: number; due_soon: number; overdue: number;
    missing: number; not_applicable: number; applicable: number; needsAction: number; pct: number;
  }[];
  attendanceByRole: {
    role: string; people: number; onShift: number; late: number; absent: number;
    productive: number; punctuality: number | null;
  }[];
  weekdayPattern: { label: string; onShift: number; total: number; rate: number }[];
  topAbsence: { name: string; jobRole: string; absent: number; late: number; onShift: number }[];
  topProductive: { name: string; jobRole: string; productive: number; onShift: number }[];
  plannedSplit: { planned: number; unplanned: number; unclassified: number };
  leaveTrend: { month: string; days: number }[];
  cohortBreakdown: { cohort: string; count: number }[];
  productivity: {
    totalHours: number; recordedShifts: number; avgPerShift: number; shiftsWithoutTimes: number;
  };
  punctuality: { onShift: number; late: number; onTimePct: number };
  documents: { total: number; pending: number; verified: number; rejected: number };
  helpdesk: { total: number; open: number; resolved: number };
  internalControl: null | {
    drawnOn: string; dueBy: string; sampled: number; poolSize: number;
    validated: number; flagged: number; pending: number;
  };
  approvals: { attendance: number; compliance: number; leave: number; documents: number; total: number };
  dataQuality: {
    expectedRecords: number; recordedDays: number; unrecordedDays: number; coveragePct: number;
    shiftsWithoutTimes: number; peopleWithoutShift: number; peopleWithoutCohort: number;
    peopleWithoutEmail: number;
  };
  leaveBreakdown: { type: string; label: string; count: number }[];
  leaveStatusCounts: Record<string, number>;
  headcountByRole: { role: string; count: number }[];
  employeeStatusCounts: Record<string, number>;
}

function todayLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function shiftDate(date: string, delta: number): string {
  const d = new Date(date + "T12:00:00");
  d.setDate(d.getDate() + delta);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
const n = (v: number | null | undefined) => (v === null || v === undefined || v === 0 ? "—" : String(v));

/** A table row label with its ⓘ beside it. */
const L = (text: string, hint: React.ReactNode) => (
  <span className="inline-flex items-center gap-1">{text}<InfoHint title={text}>{hint}</InfoHint></span>
);
/** Said on every count column: the tables print 0 as a dash. */
const DASH = "A dash (—) means zero.";

type Tab = "overview" | "daily" | "fleet" | "dashboard" | "ask" | "schedules";

const PRESETS = [
  { label: "7 days", days: 7 },
  { label: "30 days", days: 30 },
  { label: "90 days", days: 90 },
  { label: "12 months", days: 365 },
];

/** Compact table used across the page — one shape, so every section reads the
 *  same way and the PDF/PPT builders receive the same rows the screen shows. */
function DataTable({
  head, rows, foot, note, empty = "Nothing in this period.", hints = [],
}: {
  head: string[];
  rows: React.ReactNode[][];
  foot?: React.ReactNode[];
  note?: string;
  empty?: string;
  /** The ⓘ per column header, same order as `head`. */
  hints?: React.ReactNode[];
}) {
  if (!rows.length) return <p className="px-1 py-3 text-sm text-muted-foreground">{empty}</p>;
  return (
    <>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b text-[11px] text-muted-foreground">
              {head.map((h, i) => (
                <th key={h} className={cn("py-1.5 font-semibold", i === 0 ? "text-left" : "text-right")}>
                  {hints[i] ? <span className="inline-flex items-center gap-1">{h}<InfoHint title={h}>{hints[i]}</InfoHint></span> : h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, ri) => (
              <tr key={ri} className="border-b last:border-0 hover:bg-muted/20">
                {r.map((c, ci) => (
                  <td key={ci} className={cn("py-1.5 tabular-nums", ci === 0 ? "font-medium" : "text-right")}>{c}</td>
                ))}
              </tr>
            ))}
          </tbody>
          {foot ? (
            <tfoot>
              <tr className="border-t-2 bg-muted/20 font-bold">
                {foot.map((c, ci) => (
                  <td key={ci} className={cn("py-1.5 tabular-nums", ci === 0 ? "text-left" : "text-right")}>{c}</td>
                ))}
              </tr>
            </tfoot>
          ) : null}
        </table>
      </div>
      {note ? <p className="pt-2 text-[11px] text-muted-foreground">{note}</p> : null}
    </>
  );
}

export default function AnalyticsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params);
  const [from, setFrom] = useState(shiftDate(todayLocal(), -29));
  const [to, setTo] = useState(todayLocal());
  const [exporting, setExporting] = useState<null | "pdf" | "pptx">(null);
  // The tab is the URL, so the sidebar can deep-link Fleet and Reports.
  const search = useSearchParams();
  const TABS: Tab[] = ["overview", "daily", "fleet", "dashboard", "ask", "schedules"];
  const rawTab = search.get("tab");
  const tab: Tab = rawTab && (TABS as string[]).includes(rawTab) ? (rawTab as Tab) : "overview";

  const { data, error, loading, refresh } = useApi<Analytics>(
    `/api/projects/${slug}/analytics?from=${from}&to=${to}`
  );
  const { data: summary } = useApi<{ project: { name: string; client: string }; role: string; permissions?: string[] }>(
    `/api/projects/${slug}/summary`
  );
  const canManage = summary
    ? summary.permissions
      ? summary.permissions.includes("manage:project")
      : ["ADMIN", "PROGRAM_HEAD", "PROJECT_LEAD"].includes(summary.role)
    : false;

  function applyPreset(days: number) {
    setTo(todayLocal());
    setFrom(shiftDate(todayLocal(), -(days - 1)));
  }

  /** One description of the report, consumed by all three exporters — the
   *  screen, the PDF and the deck can never drift apart. */
  const report = useMemo<ReportPayload | null>(() => {
    if (!data) return null;
    const sections: ReportSection[] = [];

    sections.push({
      title: "Compliance by check",
      rows: [
        ["Check", "Valid", "Due soon", "Overdue", "Missing", "% valid"],
        ...data.complianceByControl.map((c) => [
          c.name, n(c.valid), n(c.due_soon), n(c.overdue), n(c.missing), `${c.pct}%`,
        ]),
        ["Total", n(data.complianceBreakdown.valid), n(data.complianceBreakdown.due_soon),
          n(data.complianceBreakdown.overdue), n(data.complianceBreakdown.missing), ""],
      ],
      note: "Senior-approved records only — the same figures as the compliance matrix.",
    });

    sections.push({
      title: "Attendance by role",
      rows: [
        ["Role", "People", "Days worked", "Late", "Absent", "Productive h", "Punctual"],
        ...data.attendanceByRole.map((r) => [
          r.role, String(r.people), n(r.onShift), n(r.late), n(r.absent),
          r.productive ? r.productive.toFixed(1) : "—",
          r.punctuality === null ? "—" : `${r.punctuality}%`,
        ]),
      ],
      note: "Person-days over the reporting period.",
    });

    sections.push({
      title: "Attendance by weekday",
      rows: [
        ["Weekday", "On shift", "Scheduled", "Rate"],
        ...data.weekdayPattern.map((w) => [w.label, n(w.onShift), n(w.total), `${w.rate}%`]),
      ],
    });

    if (data.topAbsence.length) {
      sections.push({
        title: "Most absence and lateness",
        rows: [
          ["Team member", "Role", "Absent", "Late", "Days worked"],
          ...data.topAbsence.map((p) => [p.name, p.jobRole, n(p.absent), n(p.late), n(p.onShift)]),
        ],
        note: "Ranked worst first; absences weigh double a late arrival.",
      });
    }

    if (data.topProductive.length) {
      sections.push({
        title: "Most productive hours",
        rows: [
          ["Team member", "Role", "Productive h", "Days worked"],
          ...data.topProductive.map((p) => [p.name, p.jobRole, p.productive.toFixed(1), n(p.onShift)]),
        ],
        note: "Productive hours are typed per day on Attendance; training is recorded separately and not included. Other duties are not counted.",
      });
    }

    sections.push({
      title: "Leave",
      rows: [
        ["Measure", "Value"],
        ["Requests filed", String(data.summary.leaveRequests)],
        ["Approved days", String(data.summary.totalLeaveDays)],
        ["Planned days", n(data.plannedSplit.planned)],
        ["Unplanned days", n(data.plannedSplit.unplanned)],
        ["Not classified", n(data.plannedSplit.unclassified)],
        ["Pending", n(data.leaveStatusCounts.pending)],
        ["Rejected", n(data.leaveStatusCounts.rejected)],
      ],
    });

    sections.push({
      title: "Open work",
      rows: [
        ["Waiting on someone", "Count"],
        ["Attendance awaiting approval", n(data.approvals.attendance)],
        ["Compliance checks awaiting review", n(data.approvals.compliance)],
        ["Leave requests pending", n(data.approvals.leave)],
        ["Documents awaiting verification", n(data.approvals.documents)],
        ["Helpdesk tickets open", n(data.helpdesk.open)],
        ["Total outstanding", n(data.approvals.total)],
      ],
    });

    sections.push({
      title: "Data quality",
      rows: [
        ["Check", "Value"],
        ["Attendance coverage", `${data.dataQuality.coveragePct}%`],
        ["Days with no attendance record", n(data.dataQuality.unrecordedDays)],
        ["Worked days with no check-in/out", n(data.dataQuality.shiftsWithoutTimes)],
        ["Active people with no shift", n(data.dataQuality.peopleWithoutShift)],
        ["Active people with no cohort", n(data.dataQuality.peopleWithoutCohort)],
        ["Active people with no email", n(data.dataQuality.peopleWithoutEmail)],
      ],
      note: "A zero elsewhere often means nothing was recorded rather than nothing happened.",
    });

    sections.push({
      title: "Headcount",
      rows: [
        ["Role", "Active"],
        ...data.headcountByRole.map((r) => [r.role, String(r.count)]),
        ["Total active", String(data.employeeStatusCounts.active ?? 0)],
        ["Pipeline", String(data.employeeStatusCounts.pipeline ?? 0)],
        ["Inactive", String(data.employeeStatusCounts.inactive ?? 0)],
      ],
    });

    return {
      projectName: summary?.project.name ?? slug,
      subtitle: summary?.project.client ? `${summary.project.client} · Operations analytics` : "Operations analytics",
      period: `${fmtDate(from)} – ${fmtDate(to)}`,
      generatedAt: new Date().toLocaleString("en-GB", {
        day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
      }),
      headline: [
        { label: "Active headcount", value: String(data.summary.activeHeadcount) },
        { label: "Avg attendance rate", value: `${data.summary.avgAttendanceRate}%` },
        { label: "On time", value: `${data.punctuality.onTimePct}%`, hint: `${data.punctuality.late} late arrivals` },
        { label: "Productive hours", value: data.productivity.totalHours.toFixed(1),
          hint: `${data.productivity.avgPerShift.toFixed(1)}h avg per shift` },
        { label: "Compliance issues", value: String(data.summary.complianceIssues), hint: "overdue or never done" },
        { label: "Approved leave days", value: String(data.summary.totalLeaveDays),
          hint: `${data.summary.leaveRequests} requests` },
      ],
      sections,
    };
  }, [data, summary, slug, from, to]);

  function exportCsv() {
    if (!data) return;
    downloadCsv(`${slug}-analytics-${from}-to-${to}.csv`, data.attendanceTrend.map((t) => ({
      Date: t.date, "Attendance rate %": t.rate, Present: t.present, Total: t.total,
    })));
    toast.success("Attendance trend CSV downloaded");
  }

  async function exportDoc(kind: "pdf" | "pptx") {
    if (!report) return;
    setExporting(kind);
    try {
      const blob = kind === "pdf" ? await buildAnalyticsPdf(report) : await buildAnalyticsPptx(report);
      downloadBlob(blob, `${slug}-analytics-${from}-to-${to}.${kind}`);
      toast.success(kind === "pdf" ? "PDF report downloaded" : "PowerPoint deck downloaded");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Export failed");
    } finally {
      setExporting(null);
    }
  }

  if (loading) return <PageSkeleton />;
  if (error || !data) return <LoadError message={error ?? "Failed to load"} onRetry={refresh} />;

  const complianceRows = [
    { label: "Valid", value: data.complianceBreakdown.valid ?? 0, color: STATUS_COLOR.good },
    { label: "Due soon", value: data.complianceBreakdown.due_soon ?? 0, color: STATUS_COLOR.warning },
    { label: "Overdue", value: data.complianceBreakdown.overdue ?? 0, color: STATUS_COLOR.critical },
    { label: "Missing", value: data.complianceBreakdown.missing ?? 0, color: STATUS_COLOR.serious },
  ];
  const leaveTypeRows = data.leaveBreakdown
    .filter((l) => l.count > 0)
    .map((l, i) => ({ label: l.label, value: l.count, color: CATEGORICAL[i % CATEGORICAL.length]! }));
  const roleRows = data.headcountByRole.map((r, i) => ({
    label: r.role, value: r.count, color: CATEGORICAL[i % CATEGORICAL.length]!,
  }));
  const leaveStatusRows = [
    { label: "Pending", value: data.leaveStatusCounts.pending ?? 0, color: STATUS_COLOR.warning },
    { label: "Approved", value: data.leaveStatusCounts.approved ?? 0, color: STATUS_COLOR.good },
    { label: "Rejected", value: data.leaveStatusCounts.rejected ?? 0, color: STATUS_COLOR.critical },
    { label: "Cancelled", value: data.leaveStatusCounts.cancelled ?? 0, color: STATUS_COLOR.neutral },
  ];
  const cohortRows = data.cohortBreakdown.map((c, i) => ({
    label: c.cohort, value: c.count, color: CATEGORICAL[i % CATEGORICAL.length]!,
  }));
  const plannedRows = [
    { label: "Planned", value: data.plannedSplit.planned, color: STATUS_COLOR.good },
    { label: "Unplanned", value: data.plannedSplit.unplanned, color: STATUS_COLOR.critical },
    { label: "Not classified", value: data.plannedSplit.unclassified, color: STATUS_COLOR.neutral },
  ].filter((r) => r.value > 0);

  const totals = data.attendanceByRole.reduce(
    (a, r) => ({
      people: a.people + r.people, onShift: a.onShift + r.onShift, late: a.late + r.late,
      absent: a.absent + r.absent, productive: a.productive + r.productive,
    }),
    { people: 0, onShift: 0, late: 0, absent: 0, productive: 0 }
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title={`${summary?.project.name ?? "Operations"} Operations`}
        description="Real-time operational readiness, people, fleet and performance"
        brand={<OperationsBrand />}
        info={
          tab === "overview" ? <p>Whether the team-shifts on the Auto-Assign Shift Plan can go out today, plus attendance, compliance, fleet, leave, safety and delivery — all worked out live.</p>
          : tab === "dashboard" ? <p>Trends and backlogs over a date range: attendance, punctuality, productive hours, leave, compliance, documents and data quality.</p>
          : tab === "daily" ? <p>Today&rsquo;s roster shift by shift — who is on which car, attendance, weekly hours and check-in — with open seats and alerts.</p>
          : tab === "fleet" ? <FleetPageInfo />
          : tab === "ask" ? <p>Ask questions in plain English about this project. Answers use the same figures as the dashboard, for the date range picked above.</p>
          : <ReportsPageInfo />
        }
        actions={
          tab !== "dashboard" ? undefined : (
          <>
          <InfoHint title="Export">
            <p><b>PDF</b> and <b>PowerPoint</b>: this tab&rsquo;s headline figures and tables for the selected dates. <b>CSV</b>: one row per day — date, attendance rate %, present and total.</p>
          </InfoHint>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" disabled={!!exporting}>
                {exporting ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
                Export
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-60">
              <DropdownMenuLabel className="text-[11px] font-normal text-muted-foreground">
                Branded with the JSAN logo, project and period
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => exportDoc("pdf")}>
                <FileText className="size-4" /> PDF report
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => exportDoc("pptx")}>
                <Presentation className="size-4" /> PowerPoint deck
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={exportCsv}>
                <Table2 className="size-4" /> Attendance trend (CSV)
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          </>
          )
        }
      />

      {/* The tab switcher itself is hidden — Overview is the default view.
          Fleet and Reports stay reachable via their own sidebar entries
          (analytics?tab=...); Daily Control, Trends and Ask AI are direct-
          link only now that Operations is off the sidebar too. `tab` still
          drives which section renders below. */}

      {/* The date range drives the dashboard AND the questions the assistant
          answers, so it stays visible on both. */}
      {tab === "dashboard" || tab === "ask" ? (
      <div className="flex flex-wrap items-center gap-2">
        {PRESETS.map((p) => (
          <Button key={p.days} variant="outline" size="sm" onClick={() => applyPreset(p.days)}>
            {p.label}
          </Button>
        ))}
        <div className="flex items-center gap-1.5">
          <input type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)}
            className="h-8 rounded-md border border-input bg-card px-2.5 text-xs" aria-label="From date" />
          <span className="text-xs text-muted-foreground">→</span>
          <input type="date" value={to} min={from} max={todayLocal()} onChange={(e) => e.target.value && setTo(e.target.value)}
            className="h-8 rounded-md border border-input bg-card px-2.5 text-xs" aria-label="To date" />
        </div>
        <span className="text-xs text-muted-foreground">{fmtDate(from)} – {fmtDate(to)}</span>
        <InfoHint title="Date range">
          <p>The period the figures below cover, up to 366 days and not in the future. Headcount, compliance, open work, documents and internal control are current snapshots.</p>
        </InfoHint>
      </div>
      ) : null}

      {tab === "overview" ? <OpsBoard slug={slug} /> : null}
      {tab === "daily" ? <DailyControlBoard slug={slug} showHeader={false} /> : null}
      {tab === "fleet" ? <FleetTab slug={slug} canManage={canManage} /> : null}
      {tab === "ask" ? <AiTab slug={slug} from={from} to={to} /> : null}
      {tab === "schedules" ? <SchedulesTab slug={slug} canManage={canManage} /> : null}

      {tab === "dashboard" ? (<>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
        <StatCard label="Active headcount" value={data.summary.activeHeadcount} icon={Users}
          info={<p>Everyone on the roster with status active, right now. The date range doesn&rsquo;t change it.</p>} />
        <StatCard label="Avg attendance" value={`${data.summary.avgAttendanceRate}%`} icon={CalendarCheck}
          tone={data.summary.avgAttendanceRate >= 85 ? "success" : data.summary.avgAttendanceRate >= 60 ? "warning" : "danger"}
          info={<p>Average of daily rates: present, late or half-day ÷ everyone with an attendance record that day (week-offs left out). Green ≥ 85%, amber ≥ 60%.</p>} />
        <StatCard label="On time" value={`${data.punctuality.onTimePct}%`} icon={Clock3}
          hint={`${data.punctuality.late} late of ${data.punctuality.onShift}`}
          tone={data.punctuality.onTimePct >= 90 ? "success" : data.punctuality.onTimePct >= 75 ? "warning" : "danger"}
          info={<p>Of the days worked in the range by active people (present, late or half-day), the share not marked late. Green ≥ 90%, amber ≥ 75%.</p>} />
        <StatCard label="Productive hours" value={data.productivity.totalHours.toFixed(1)} icon={Timer}
          hint={`${data.productivity.avgPerShift.toFixed(1)}h avg per shift`}
          info={<p>Productive hours typed per day on Attendance by active people in the range (training not included). “avg per shift” = total ÷ days with hours.</p>} />
        <StatCard label="Compliance issues" value={data.summary.complianceIssues} icon={ShieldCheck}
          tone={data.summary.complianceIssues > 0 ? "danger" : "success"}
          info={<p>Compliance matrix cells overdue or missing right now, across active people and every applicable control (senior-approved records only). Not tied to the date range.</p>} />
        <StatCard label="Approved leave days" value={data.summary.totalLeaveDays} icon={Plane}
          hint={`${data.summary.leaveRequests} requests`}
          info={<p>Days on approved requests filed in the range (by filing date, not leave dates). “requests” = every request filed, any status.</p>} />
      </div>

      {data.productivity.shiftsWithoutTimes > 0 ? (
        <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <span>
            <b>{data.productivity.shiftsWithoutTimes}</b> of {data.punctuality.onShift} worked days have no
            check-in/check-out time recorded, so they contribute nothing to productive hours. Fill the times in
            on the Attendance page and these figures fill themselves in.
          </span>
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-3">
        <BlurFade delay={0.02}>
          <Card className="h-full">
            <CardHeader>
              <CardTitle className="flex items-center gap-1.5 text-base">Open work<InfoHint title="Open work"><p>Items waiting for someone to act, across the whole project — a current snapshot, not limited to the date range.</p></InfoHint></CardTitle>
              <CardDescription>Everything sitting in somebody&apos;s queue right now.</CardDescription>
            </CardHeader>
            <CardContent>
              <DataTable
                head={["Waiting on", "Count"]}
                hints={[undefined, DASH]}
                rows={[
                  [L("Attendance approval", <p>Attendance entries of any date still waiting for senior approval.</p>), n(data.approvals.attendance)],
                  [L("Compliance review", <p>Compliance records filed but not yet senior-approved. They don&rsquo;t count in the compliance matrix until approved.</p>), n(data.approvals.compliance)],
                  [L("Leave requests", <p>Leave requests still waiting for a decision.</p>), n(data.approvals.leave)],
                  [L("Document verification", <p>Uploaded documents waiting to be verified (the saved-documents library is not included).</p>), n(data.approvals.documents)],
                  [L("Helpdesk tickets", <p>Helpdesk tickets that are open or in progress.</p>), n(data.helpdesk.open)],
                ]}
                foot={[L("Total", <p>Attendance + compliance + leave + documents. Helpdesk tickets are listed above but not added into the total.</p>), n(data.approvals.total)]}
              />
            </CardContent>
          </Card>
        </BlurFade>

        <BlurFade delay={0.03}>
          <Card className="h-full">
            <CardHeader>
              <CardTitle className="flex items-center gap-1.5 text-base">Documents<InfoHint title="Documents"><p>Every uploaded document by verification status — a current snapshot (the saved-documents library is left out).</p></InfoHint></CardTitle>
              <CardDescription>Evidence on file across the project.</CardDescription>
            </CardHeader>
            <CardContent>
              <DataTable
                head={["Status", "Count"]}
                hints={[undefined, DASH]}
                rows={[
                  [L("Verified", <p>Checked and accepted.</p>), n(data.documents.verified)],
                  [L("Awaiting verification", <p>Uploaded but not checked yet — also counted under Open work.</p>), n(data.documents.pending)],
                  [L("Rejected", <p>Checked and turned down — usually needs uploading again.</p>), n(data.documents.rejected)],
                ]}
                foot={[L("All documents", <p>Every uploaded document, whatever its status.</p>), n(data.documents.total)]}
                empty="No documents uploaded yet."
              />
            </CardContent>
          </Card>
        </BlurFade>

        <BlurFade delay={0.04}>
          <Card className="h-full">
            <CardHeader>
              <CardTitle className="flex items-center gap-1.5 text-base">Internal control<InfoHint title="Internal control"><p>The latest weekly QA round: a random sample of approved compliance records, last-90-day attendance and decided leave, drawn for a manager to re-verify.</p></InfoHint></CardTitle>
              <CardDescription>The latest weekly QA sweep.</CardDescription>
            </CardHeader>
            <CardContent>
              {data.internalControl ? (
                <DataTable
                  head={["Measure", "Value"]}
                  hints={[undefined, DASH]}
                  rows={[
                    [L("Drawn", <p>The date this round was drawn.</p>), fmtDate(data.internalControl.drawnOn)],
                    [L("Due by", <p>7 days after the draw — every sampled item should be re-checked by then.</p>), fmtDate(data.internalControl.dueBy)],
                    [L("Sampled", <p>Items picked for this round out of everything eligible — the project&rsquo;s audit percentage of the pool, at least one.</p>), `${data.internalControl.sampled} of ${data.internalControl.poolSize}`],
                    [L("Validated", <p>Re-checked and confirmed correct.</p>), n(data.internalControl.validated)],
                    [L("Flagged", <p>Re-checked and found a problem — follow it up.</p>), n(data.internalControl.flagged)],
                    [L("Still to check", <p>Sampled items nobody has reviewed yet.</p>), n(data.internalControl.pending)],
                  ]}
                />
              ) : (
                <p className="py-3 text-sm text-muted-foreground">No round has been drawn yet.</p>
              )}
            </CardContent>
          </Card>
        </BlurFade>
      </div>

      <BlurFade delay={0.045}>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-1.5 text-base">Data quality<InfoHint title="Data quality"><p>Holes in the records: the first three rows cover the date range, the last three today&rsquo;s active roster.</p></InfoHint></CardTitle>
            <CardDescription>
              What is missing from the records — a zero elsewhere on this page often means nothing was
              recorded rather than nothing happened.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <DataTable
              head={["Check", "Value"]}
              hints={[undefined, DASH]}
              rows={[
                [L("Attendance coverage", <p>Attendance records in the range ÷ (active people × days in the range).</p>), `${data.dataQuality.coveragePct}%`],
                [L("Days with no attendance record", <p>Expected person-days (active people × days in the range) minus the attendance records found.</p>), n(data.dataQuality.unrecordedDays)],
                [L("Worked days with no check-in/out", <p>Days marked present, late or half-day with no usable check-in / check-out times, so they add no productive hours.</p>), n(data.dataQuality.shiftsWithoutTimes)],
                [L("Active people with no shift set", <p>Active people with no shift timing on their profile, so they can&rsquo;t be placed on a shift.</p>), n(data.dataQuality.peopleWithoutShift)],
                [L("Active people with no cohort", <p>Active people with no cohort on their profile — they show as “Unassigned” in cohort and training figures.</p>), n(data.dataQuality.peopleWithoutCohort)],
                [L("Active people with no email", <p>Active people with no email address on their profile.</p>), n(data.dataQuality.peopleWithoutEmail)],
              ]}
            />
          </CardContent>
        </Card>
      </BlurFade>

      <BlurFade delay={0.05}>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <TrendingUp className="size-4 text-primary" /> Attendance rate over time
              <InfoHint title="Attendance rate over time"><p>One point per day: present, late or half-day ÷ everyone with an attendance record, week-offs left out. A day with nothing recorded shows 0%.</p></InfoHint>
            </CardTitle>
            <CardDescription>Share of scheduled team members marked present, late or half-day each day.</CardDescription>
          </CardHeader>
          <CardContent>
            <TrendAreaChart points={data.attendanceTrend.map((t) => ({ date: t.date, value: t.rate }))} />
          </CardContent>
        </Card>
      </BlurFade>

      <BlurFade delay={0.08}>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-1.5 text-base">Attendance by role<InfoHint title="Attendance by role"><p>One row per job role on today&rsquo;s active roster; the day counts come from their attendance records in the date range.</p></InfoHint></CardTitle>
            <CardDescription>Person-days over the period, with punctuality and productive hours per role.</CardDescription>
          </CardHeader>
          <CardContent>
            <DataTable
              head={["Role", "People", "Days worked", "Late", "Absent", "Productive h", "Punctual"]}
              hints={[
                <p key="r">The job role on each person&rsquo;s profile.</p>,
                <p key="p">Active people in this role now.</p>,
                <p key="w">Attendance days marked present, late or half-day in the range. {DASH}</p>,
                <p key="l">Of the days worked, those marked late. {DASH}</p>,
                <p key="a">Days marked absent in the range. {DASH}</p>,
                <p key="h">Productive hours typed on Attendance, added up over the range (training not included). — when none were recorded.</p>,
                <p key="u">(days worked − late) ÷ days worked. — when nobody in the role worked.</p>,
              ]}
              rows={data.attendanceByRole.map((r) => [
                r.role, r.people, n(r.onShift), n(r.late), n(r.absent),
                r.productive ? r.productive.toFixed(1) : "—",
                r.punctuality === null ? "—" : `${r.punctuality}%`,
              ])}
              foot={["Total", totals.people, n(totals.onShift), n(totals.late), n(totals.absent),
                totals.productive ? totals.productive.toFixed(1) : "—",
                totals.onShift ? `${Math.round(((totals.onShift - totals.late) / totals.onShift) * 100)}%` : "—"]}
              empty="No attendance recorded in this period."
            />
          </CardContent>
        </Card>
      </BlurFade>

      <BlurFade delay={0.1}>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-1.5 text-base">Compliance by check<InfoHint title="Compliance by check"><p>Every active control (training stages included), sorted by overdue + missing. A current snapshot of the compliance matrix, senior-approved records only.</p></InfoHint></CardTitle>
            <CardDescription>Worst first — which control is actually short, and by how much.</CardDescription>
          </CardHeader>
          <CardContent>
            <DataTable
              head={["Check", "Valid", "Due soon", "Overdue", "Missing", "Tracked", "% valid"]}
              hints={[
                <p key="c">The control&rsquo;s name, as set up on the Compliance page.</p>,
                <p key="va">Latest approved record passes and is outside the control&rsquo;s warning window. {DASH}</p>,
                <p key="d">Still valid, but due or expiring inside the control&rsquo;s warning window. {DASH}</p>,
                <p key="o">The due or expiry date has passed, or the latest result was a fail. {DASH}</p>,
                <p key="m">Nothing senior-approved on file for someone the control applies to. {DASH}</p>,
                <p key="t">People the control applies to: valid + due soon + overdue + missing.</p>,
                <p key="v">Valid ÷ tracked. Due soon is not counted as valid here.</p>,
              ]}
              rows={data.complianceByControl.map((c) => [
                c.name, n(c.valid), n(c.due_soon), n(c.overdue), n(c.missing), n(c.applicable), `${c.pct}%`,
              ])}
              foot={[L("All checks", <p>Totals across every control and person in the matrix.</p>), n(data.complianceBreakdown.valid), n(data.complianceBreakdown.due_soon),
                n(data.complianceBreakdown.overdue), n(data.complianceBreakdown.missing), "", ""]}
              note="Senior-approved records only — matches the compliance matrix exactly."
              empty="No active compliance controls."
            />
          </CardContent>
        </Card>
      </BlurFade>

      <div className="grid gap-4 lg:grid-cols-2">
        <BlurFade delay={0.12}>
          <Card className="h-full">
            <CardHeader>
              <CardTitle className="flex items-center gap-1.5 text-base">Compliance status<InfoHint title="Compliance status"><p>Every cell of the current compliance matrix (active person × applicable control) by status: Valid, Due soon, Overdue or Missing. Not tied to the date range.</p></InfoHint></CardTitle>
              <CardDescription>Current official matrix (senior-approved records only).</CardDescription>
            </CardHeader>
            <CardContent><BarBreakdown rows={complianceRows} /></CardContent>
          </Card>
        </BlurFade>

        <BlurFade delay={0.14}>
          <Card className="h-full">
            <CardHeader>
              <CardTitle className="flex items-center gap-1.5 text-base">Attendance by weekday<InfoHint title="Attendance by weekday"><p>For each weekday in the range: days worked (present, late or half-day) ÷ attendance records on that weekday, week-offs left out. Active people only.</p></InfoHint></CardTitle>
              <CardDescription>Which days of the week actually get covered.</CardDescription>
            </CardHeader>
            <CardContent>
              <BarBreakdown rows={data.weekdayPattern.map((w) => ({
                label: w.label, value: w.rate, color: "#2a78d6",
              }))} />
              <p className="pt-2 text-[11px] text-muted-foreground">Percentage of scheduled people who worked.</p>
            </CardContent>
          </Card>
        </BlurFade>

        <BlurFade delay={0.16}>
          <Card className="h-full">
            <CardHeader>
              <CardTitle className="flex items-center gap-1.5 text-base">Headcount by role<InfoHint title="Headcount by role"><p>Active people per job role, as of now. Not tied to the date range.</p></InfoHint></CardTitle>
              <CardDescription>Active team members, current snapshot.</CardDescription>
            </CardHeader>
            <CardContent>
              {roleRows.length ? <BarBreakdown rows={roleRows} /> : <p className="text-sm text-muted-foreground">No active team members yet.</p>}
            </CardContent>
          </Card>
        </BlurFade>

        <BlurFade delay={0.18}>
          <Card className="h-full">
            <CardHeader>
              <CardTitle className="flex items-center gap-1.5 text-base">Cohort spread<InfoHint title="Cohort spread"><p>Active people per cohort (intake group) on their profile; people with none are “Unassigned”. As of now, not tied to the date range.</p></InfoHint></CardTitle>
              <CardDescription>How the active roster splits across intake groups.</CardDescription>
            </CardHeader>
            <CardContent>
              {cohortRows.length ? <BarBreakdown rows={cohortRows} /> : <p className="text-sm text-muted-foreground">No cohorts assigned.</p>}
            </CardContent>
          </Card>
        </BlurFade>

        <BlurFade delay={0.2}>
          <Card className="h-full">
            <CardHeader>
              <CardTitle className="flex items-center gap-1.5 text-base">Leave by type<InfoHint title="Leave by type"><p>Number of leave requests filed in the range (by the date they were filed), whatever their status, grouped by leave category.</p></InfoHint></CardTitle>
              <CardDescription>Requests filed in the selected period.</CardDescription>
            </CardHeader>
            <CardContent>
              {leaveTypeRows.length ? <BarBreakdown rows={leaveTypeRows} /> : <p className="text-sm text-muted-foreground">No leave requests in this period.</p>}
            </CardContent>
          </Card>
        </BlurFade>

        <BlurFade delay={0.22}>
          <Card className="h-full">
            <CardHeader>
              <CardTitle className="flex items-center gap-1.5 text-base">Planned vs unplanned leave<InfoHint title="Planned vs unplanned leave"><p>Days on approved requests filed in the range, split by whether the approver marked the leave planned or unplanned; “Not classified” when they didn&rsquo;t say.</p></InfoHint></CardTitle>
              <CardDescription>Approved days, by the call the approver made.</CardDescription>
            </CardHeader>
            <CardContent>
              {plannedRows.length ? <BarBreakdown rows={plannedRows} /> : <p className="text-sm text-muted-foreground">No approved leave in this period.</p>}
            </CardContent>
          </Card>
        </BlurFade>

        <BlurFade delay={0.24}>
          <Card className="h-full">
            <CardHeader>
              <CardTitle className="flex items-center gap-1.5 text-base">Leave request outcomes<InfoHint title="Leave request outcomes"><p>Leave requests filed in the range, by their status now: pending, approved, rejected or cancelled.</p></InfoHint></CardTitle>
              <CardDescription>Status of requests filed in the selected period.</CardDescription>
            </CardHeader>
            <CardContent><BarBreakdown rows={leaveStatusRows} /></CardContent>
          </Card>
        </BlurFade>

        <BlurFade delay={0.26}>
          <Card className="h-full">
            <CardHeader>
              <CardTitle className="flex items-center gap-1.5 text-base">Approved leave days by month<InfoHint title="Approved leave days by month"><p>Days on approved requests filed in the range, grouped by the month the leave starts in.</p></InfoHint></CardTitle>
              <CardDescription>Where the leave load actually lands.</CardDescription>
            </CardHeader>
            <CardContent>
              <DataTable
                head={["Month", "Days"]}
                hints={[<p key="m">Year and month the leave starts in.</p>, <p key="d">Approved leave days starting that month; a request running into the next month counts in full under its start month.</p>]}
                rows={data.leaveTrend.map((t) => [t.month, t.days])}
                empty="No approved leave in this period."
              />
            </CardContent>
          </Card>
        </BlurFade>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <BlurFade delay={0.28}>
          <Card className="h-full">
            <CardHeader>
              <CardTitle className="flex items-center gap-1.5 text-base">Most absence and lateness<InfoHint title="Most absence and lateness"><p>The 10 active people with the most absence and lateness in the range, ranked by absences × 2 + lates. Anyone with neither is left out.</p></InfoHint></CardTitle>
              <CardDescription>Worst first — an absence weighs double a late arrival.</CardDescription>
            </CardHeader>
            <CardContent>
              <DataTable
                head={["Team member", "Role", "Absent", "Late", "Worked"]}
                hints={[undefined, undefined, <p key="a">Days marked absent in the range. {DASH}</p>, <p key="l">Days marked late in the range. {DASH}</p>, <p key="w">Days marked present, late or half-day in the range. {DASH}</p>]}
                rows={data.topAbsence.map((p) => [p.name, p.jobRole, n(p.absent), n(p.late), n(p.onShift)])}
                empty="Nobody was absent or late in this period."
              />
            </CardContent>
          </Card>
        </BlurFade>

        <BlurFade delay={0.3}>
          <Card className="h-full">
            <CardHeader>
              <CardTitle className="flex items-center gap-1.5 text-base">Most productive hours<InfoHint title="Most productive hours"><p>The 10 active people with the most productive hours typed in the range. Missing entries rank someone lower than they should.</p></InfoHint></CardTitle>
              <CardDescription>Productive hours typed on Attendance; training is recorded separately and not included.</CardDescription>
            </CardHeader>
            <CardContent>
              <DataTable
                head={["Team member", "Role", "Productive h", "Worked"]}
                hints={[undefined, undefined, <p key="h">Productive hours typed on Attendance, added up over the range.</p>, <p key="w">Days marked present, late or half-day in the range. {DASH}</p>]}
                rows={data.topProductive.map((p) => [p.name, p.jobRole, p.productive.toFixed(1), n(p.onShift)])}
                empty="No check-in/check-out times recorded yet."
              />
            </CardContent>
          </Card>
        </BlurFade>
      </div>
      </>) : null}
    </div>
  );
}
