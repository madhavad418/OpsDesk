"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import {
  Download, CalendarCheck, Clock3, Hourglass, GraduationCap, CheckCircle2, XCircle, Plane, Coffee,
  AlertTriangle, TrendingUp, TrendingDown, MessageSquare, Timer, Sparkles,
} from "lucide-react";
import { useApi } from "@/hooks/use-api";
import { Spinner } from "@/components/shared/fetch-progress";
import { StatCard } from "@/components/shared/stat-card";
import { InfoHint } from "@/components/shared/info-hint";
import { UserAvatar } from "@/components/shared/user-avatar";
import { PageSkeleton, LoadError } from "@/components/shared/loading";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { BlurFade } from "@/components/ui/blur-fade";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { fmtDate } from "@/lib/format";
import { downloadCsv } from "@/lib/csv";
import { parseHHMM, parseShiftRange, workedHours } from "@/lib/shift";
import { Donut } from "@/components/shared/donut";
import { todayLocal, shiftDate, dateRange, weekdayIndex } from "./dates";

interface Row {
  employeeId: string; date: string; status: string;
  checkIn?: string; checkOut?: string;
  breakMinutes?: number; trainingMinutes?: number; otherMinutes?: number;
  fullDayTraining?: boolean;
  productiveHours?: number; overtimeHours?: number;
  notes?: string; approvalStatus?: string;
}
interface EmployeeRow { id: string; name: string; jobRole: string; shiftTiming: string }

const ON_SHIFT = new Set(["present", "late", "half_day"]);
const OFF = new Set(["leave", "week_off"]);

/** Status palette from the validated data-viz reference for the four
 *  attendance outcomes; leave takes categorical slot 1, week off is a neutral
 *  "nothing happened" gray. Each is its own row with icon + label — never
 *  touching fills, so hue never carries meaning alone. */
const STATUS_ROWS = [
  { key: "present", label: "Present", icon: CheckCircle2, bar: "bg-[#0ca30c]", arc: "stroke-[#0ca30c]",
    info: "Checked in within 15 minutes of shift start and worked at least half the shift. Fill from schedule also marks Present." },
  { key: "late", label: "Late", icon: Clock3, bar: "bg-[#fab219]", arc: "stroke-[#fab219]",
    info: "Checked in more than 15 minutes after the shift start, and worked at least half the shift." },
  { key: "half_day", label: "Half day", icon: Hourglass, bar: "bg-[#ec835a]", arc: "stroke-[#ec835a]",
    info: "Worked (Out − In − Break) under half the shift length, or under 4 hours with no shift on file." },
  { key: "absent", label: "Absent", icon: XCircle, bar: "bg-[#d03b3b]", arc: "stroke-[#d03b3b]",
    info: "Set with the bulk Mark absent button on the Day tab. No times." },
  { key: "leave", label: "On leave", icon: Plane, bar: "bg-[#2a78d6] dark:bg-[#3987e5]", arc: "stroke-[#2a78d6] dark:stroke-[#3987e5]",
    info: "Written automatically when a leave request is approved, or set with the bulk Mark leave button." },
  { key: "week_off", label: "Week off", icon: Coffee, bar: "bg-muted-foreground/40", arc: "stroke-muted-foreground/40",
    info: "A rest day from the person's weekly schedule (Fill from schedule) or the bulk Mark week off button." },
] as const;

/** A column label with its ⓘ beside it. */
function Hinted({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1">
      {label}
      <InfoHint title={label}>{children}</InfoHint>
    </span>
  );
}

/** "Every team member" column explanations, keyed by the exact header text. */
const COLUMN_INFO: Record<string, string> = {
  "Team member": "Each active team member, with role and roster shift.",
  "Days worked": "Days marked Present, Late or Half day.",
  Late: "Days marked Late: checked in more than 15 minutes after the shift start.",
  Absent: "Days marked Absent.",
  Leave: "Days marked On leave.",
  Hours: "(check-out − check-in) − break, summed over worked days with both times. Training not included.",
  Punctual: "Worked days that were not Late, as a % of worked days. Rows tinted amber are under 80%.",
  "Productive h": "Productive hours typed on the Day tab, summed over the range. Training and other duties excluded.",
  "Overtime h": "Productive + Training over 8 hours on a day, added up over the range.",
  Half: "Days marked Half day.",
  "Week off": "Days marked Week off.",
  "Not rec.": "Days in the range with no mark at all for this person.",
  "Avg h": "Hours ÷ worked days that have both a check-in and a check-out.",
  "Check-in": "Average check-in time over the worked days.",
  "Training h": "Training hours, typed or from Full-day training. Counts towards Overtime h with Productive h.",
  "Other h": "Other-duty hours logged. Recorded but not counted as productive.",
  "Break h": "Break hours logged.",
  Notes: "How many days carry a comment.",
};

// Single-series sequential hue (blue step 450 light / 400 dark).
const BAR = "bg-[#2a78d6] dark:bg-[#3987e5]";
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function fmtClock(h: number): string {
  const hh = Math.floor(h), mm = Math.round((h - hh) * 60);
  return `${String(hh % 24).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const pct = (n: number, d: number) => (d ? Math.round((n / d) * 100) : 0);

interface PersonStats {
  id: string; name: string; jobRole: string; shiftTiming: string;
  onShift: number; late: number; halfDay: number; absent: number; leave: number; weekOff: number;
  notRecorded: number; hours: number; shifts: number; avgHours: number | null;
  punctuality: number | null; avgCheckIn: number | null; lateBy: number | null;
  training: number; other: number; breaks: number; comments: number;
  /** Typed productive hours — training excluded (see lib/shift.ts productiveOf). */
  productive: number;
  /** Productive + training over 8h, per day, summed. */
  overtime: number;
}

/** Everything the tab shows, in one pass over the rows. Pure, so it stays
 *  cheap to reason about and trivially testable. */
function summarize(rows: Row[], active: EmployeeRow[], dates: string[]) {
  const counts: Record<string, number> = { present: 0, late: 0, half_day: 0, absent: 0, leave: 0, week_off: 0 };
  const byDay = new Map<string, { onShift: number; off: number }>();
  const byWeekday = Array.from({ length: 7 }, () => ({ onShift: 0, scheduled: 0 }));
  const people = new Map<string, PersonStats>();
  for (const e of active) {
    people.set(e.id, {
      id: e.id, name: e.name, jobRole: e.jobRole, shiftTiming: e.shiftTiming,
      onShift: 0, late: 0, halfDay: 0, absent: 0, leave: 0, weekOff: 0, notRecorded: dates.length,
      hours: 0, shifts: 0, avgHours: null, punctuality: null, avgCheckIn: null, lateBy: null,
      training: 0, other: 0, breaks: 0, comments: 0, productive: 0, overtime: 0,
    });
  }
  const checkIns = new Map<string, number[]>();
  const hoursAll: number[] = [];
  const comments: { row: Row; name: string }[] = [];
  let pendingApproval = 0;
  let training = 0, other = 0, breaks = 0;

  for (const r of rows) {
    const p = people.get(r.employeeId);
    if (!p) continue; // inactive / removed since
    counts[r.status] = (counts[r.status] ?? 0) + 1;
    p.notRecorded--;
    if (r.approvalStatus === "pending") pendingApproval++;
    const day = byDay.get(r.date) ?? { onShift: 0, off: 0 };
    if (ON_SHIFT.has(r.status)) {
      day.onShift++;
      p.onShift++;
      if (r.status === "late") p.late++;
      if (r.status === "half_day") p.halfDay++;
      const inH = parseHHMM(r.checkIn);
      if (inH !== null) (checkIns.get(r.employeeId) ?? checkIns.set(r.employeeId, []).get(r.employeeId)!).push(inH);
      const h = workedHours(r.checkIn, r.checkOut, r.breakMinutes ?? 0);
      if (h !== null) { p.hours += h; p.shifts++; hoursAll.push(h); }
    } else if (OFF.has(r.status)) {
      day.off++;
      if (r.status === "leave") p.leave++; else p.weekOff++;
    } else if (r.status === "absent") {
      p.absent++;
    }
    byDay.set(r.date, day);
    p.training += r.trainingMinutes ?? 0; training += r.trainingMinutes ?? 0;
    p.other += r.otherMinutes ?? 0; other += r.otherMinutes ?? 0;
    p.breaks += r.breakMinutes ?? 0; breaks += r.breakMinutes ?? 0;
    // Already normalized by the attendance API (old computed rows converted).
    p.productive += r.productiveHours ?? 0;
    p.overtime += r.overtimeHours ?? 0;
    if (r.notes) { p.comments++; comments.push({ row: r, name: p.name }); }
  }

  const daily = dates.map((d) => {
    const day = byDay.get(d) ?? { onShift: 0, off: 0 };
    const scheduled = Math.max(0, active.length - day.off);
    const wd = weekdayIndex(d);
    byWeekday[wd]!.onShift += day.onShift;
    byWeekday[wd]!.scheduled += scheduled;
    return { date: d, onShift: day.onShift, scheduled, rate: pct(day.onShift, scheduled) };
  });

  for (const p of people.values()) {
    p.avgHours = p.shifts ? p.hours / p.shifts : null;
    p.punctuality = p.onShift ? pct(p.onShift - p.late, p.onShift) : null;
    p.avgCheckIn = mean(checkIns.get(p.id) ?? []);
    const shift = parseShiftRange(p.shiftTiming);
    p.lateBy = p.avgCheckIn !== null && shift ? Math.round((p.avgCheckIn - shift.startHour) * 60) : null;
  }
  const perEmployee = [...people.values()];

  const onShift = counts.present! + counts.late! + counts.half_day!;
  const possible = active.length * dates.length;
  const workingPossible = Math.max(0, possible - counts.leave! - counts.week_off!);
  const withData = daily.filter((d) => d.scheduled > 0 && d.onShift > 0);
  const best = withData.length ? withData.reduce((a, b) => (b.rate > a.rate ? b : a)) : null;
  const worst = withData.length ? withData.reduce((a, b) => (b.rate < a.rate ? b : a)) : null;

  return {
    counts, onShift, rows: rows.length, possible, workingPossible,
    notRecorded: Math.max(0, possible - rows.length),
    rate: pct(onShift, workingPossible),
    punctuality: onShift ? pct(onShift - counts.late!, onShift) : null,
    avgHours: mean(hoursAll), avgCheckIn: mean([...checkIns.values()].flat()),
    training, other, breaks, pendingApproval,
    productiveTotal: [...people.values()].reduce((sum, p) => sum + p.productive, 0),
    overtimeTotal: [...people.values()].reduce((sum, p) => sum + p.overtime, 0),
    daily, weekday: byWeekday.map((w, i) => ({ label: WEEKDAYS[i]!, ...w, rate: pct(w.onShift, w.scheduled) })),
    best, worst, perEmployee,
    lateLeaders: perEmployee.filter((p) => p.late > 0).sort((a, b) => b.late - a.late || (a.lateBy ?? 0) - (b.lateBy ?? 0)).slice(0, 5),
    comments: comments.sort((a, b) => (a.row.date < b.row.date ? 1 : -1)).slice(0, 8),
  };
}

type SortKey = "onShift" | "late" | "punctuality" | "hours" | "training" | "productive";
const SORTS: { key: SortKey; label: string }[] = [
  { key: "productive", label: "Most productive hours" },
  { key: "onShift", label: "Most on shift" },
  { key: "late", label: "Most late" },
  { key: "punctuality", label: "Lowest punctuality" },
  { key: "hours", label: "Most hours" },
  { key: "training", label: "Most training" },
];

/** The third Attendance tab: what the period actually looked like — a
 *  computed headline, the trend, who was late, and every person's numbers.
 *  All derived client-side from the same rows the range grid shows. */
export function AttendanceSummaryView({ slug, active }: { slug: string; active: EmployeeRow[] }) {
  const [from, setFrom] = useState(shiftDate(todayLocal(), -29));
  const [to, setTo] = useState(todayLocal());
  const [sort, setSort] = useState<SortKey>("onShift");
  const [detailed, setDetailed] = useState(false);
  const dates = useMemo(() => dateRange(from, to), [from, to]);
  const tooLong = dates.length > 92;

  const { data, error, loading, fetching, refresh } = useApi<{ attendance: Row[] }>(
    tooLong ? null : `/api/projects/${slug}/attendance?from=${from}&to=${to}`
  );
  const s = useMemo(() => summarize(data?.attendance ?? [], active, dates), [data, active, dates]);

  /** Same shape as the roster's headcount table: roles across the top,
   *  attendance outcomes down the side, totals on both edges. */
  const roleMatrix = useMemo(() => {
    const roles = [...new Set(s.perEmployee.map((p) => p.jobRole))].sort();
    const cols = roles.map((role) => {
      const inRole = s.perEmployee.filter((p) => p.jobRole === role);
      const add = (k: keyof PersonStats) => inRole.reduce((n, p) => n + (p[k] as number), 0);
      const onShift = add("onShift");
      return {
        role, people: inRole.length,
        onShift, late: add("late"), halfDay: add("halfDay"), absent: add("absent"),
        leave: add("leave"), weekOff: add("weekOff"), notRecorded: add("notRecorded"),
        hours: add("hours"), productive: add("productive"), training: add("training"),
        punctuality: onShift ? pct(onShift - add("late"), onShift) : null,
      };
    });
    const sum = (k: "people" | "onShift" | "late" | "halfDay" | "absent" | "leave" | "weekOff" | "notRecorded" | "hours" | "productive" | "training") =>
      cols.reduce((n, c) => n + c[k], 0);
    const onShift = sum("onShift");
    return {
      cols,
      totals: {
        people: sum("people"), onShift, late: sum("late"), halfDay: sum("halfDay"),
        absent: sum("absent"), leave: sum("leave"), weekOff: sum("weekOff"),
        notRecorded: sum("notRecorded"), hours: sum("hours"), productive: sum("productive"),
        training: sum("training"),
        punctuality: onShift ? pct(onShift - sum("late"), onShift) : null,
      },
    };
  }, [s]);

  const people = useMemo(() => {
    const rows = [...s.perEmployee];
    const by: Record<SortKey, (a: PersonStats, b: PersonStats) => number> = {
      onShift: (a, b) => b.onShift - a.onShift,
      late: (a, b) => b.late - a.late,
      punctuality: (a, b) => (a.punctuality ?? 101) - (b.punctuality ?? 101),
      hours: (a, b) => b.hours - a.hours,
      training: (a, b) => b.training - a.training,
      productive: (a, b) => b.productive - a.productive,
    };
    return rows.sort((a, b) => by[sort](a, b) || a.name.localeCompare(b.name));
  }, [s, sort]);

  function preset(days: number) { setFrom(shiftDate(todayLocal(), -(days - 1))); setTo(todayLocal()); }
  function thisMonth() { const t = todayLocal(); setFrom(t.slice(0, 8) + "01"); setTo(t); }

  function exportCsv() {
    downloadCsv(`${slug}-attendance-summary-${from}-to-${to}.csv`, people.map((p) => ({
      Name: p.name, Role: p.jobRole, Shift: p.shiftTiming,
      "On shift days": p.onShift, Late: p.late, "Half days": p.halfDay, Absent: p.absent,
      Leave: p.leave, "Week off": p.weekOff, "Not recorded": p.notRecorded,
      "Hours worked": p.hours.toFixed(1), "Avg hours/shift": p.avgHours?.toFixed(1) ?? "",
      "Punctuality %": p.punctuality ?? "", "Avg check-in": p.avgCheckIn !== null ? fmtClock(p.avgCheckIn) : "",
      "Training h": (p.training / 60).toFixed(2), "Other h": (p.other / 60).toFixed(2),
      "Break h": (p.breaks / 60).toFixed(2), Comments: p.comments,
      "Productive hours": p.productive.toFixed(1), "Overtime hours": p.overtime.toFixed(1),
    })));
    toast.success("Summary CSV downloaded");
  }

  const headline = s.rows === 0 ? null : (
    <>
      Across <b>{dates.length} days</b> the team was on shift <b>{s.rate}%</b> of scheduled days
      {s.avgHours !== null ? <>, averaging <b>{s.avgHours.toFixed(1)}h</b> per shift</> : null}
      {s.avgCheckIn !== null ? <> and clocking in around <b>{fmtClock(s.avgCheckIn)}</b></> : null}.
      {s.counts.late ? <> <b>{s.counts.late}</b> late arrival{s.counts.late === 1 ? "" : "s"} put punctuality at <b>{s.punctuality}%</b>.</> : <> No late arrivals — <b>100%</b> punctual.</>}
      {s.best && s.worst && s.best.date !== s.worst.date ? (
        <> Best day <b>{fmtDate(s.best.date)}</b> ({s.best.rate}%), weakest <b>{fmtDate(s.worst.date)}</b> ({s.worst.rate}%).</>
      ) : null}
      {s.training ? <> <b>{(s.training / 60).toFixed(1)}h</b> of training logged.</> : null}
      {s.pendingApproval ? <> <b>{s.pendingApproval}</b> mark{s.pendingApproval === 1 ? "" : "s"} still await senior review.</> : null}
    </>
  );

  return (
    <div className="space-y-4">
      {/* range controls */}
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex gap-1">
          {[7, 14, 30].map((d) => (
            <Button key={d} variant="outline" size="sm" onClick={() => preset(d)}>{d}d</Button>
          ))}
          <Button variant="outline" size="sm" onClick={thisMonth}>This month</Button>
        </div>
        <div className="space-y-1">
          <label className="text-xs font-medium text-muted-foreground" htmlFor="sum-from">From</label>
          <input id="sum-from" type="date" value={from} max={to}
            onChange={(e) => e.target.value && setFrom(e.target.value)}
            className="block h-9 rounded-md border border-input bg-card px-3 text-sm shadow-xs" />
        </div>
        <div className="space-y-1">
          <label className="text-xs font-medium text-muted-foreground" htmlFor="sum-to">To</label>
          <input id="sum-to" type="date" value={to} min={from} max={todayLocal()}
            onChange={(e) => e.target.value && setTo(e.target.value)}
            className="block h-9 rounded-md border border-input bg-card px-3 text-sm shadow-xs" />
        </div>
        <Button variant="outline" onClick={exportCsv} disabled={!data}>
          <Download className="size-4" /> Export summary
        </Button>
        <span className="ml-auto flex items-center gap-1 text-xs text-muted-foreground">
          {fetching && data ? <Spinner label="Updating…" className="mr-2" /> : null}
          {dates.length} day{dates.length === 1 ? "" : "s"} · {active.length} people
          <InfoHint title="Range">
            <p>Up to 92 days. {active.length} people = today&apos;s active team members; their saved marks, including ones awaiting review, feed every number below.</p>
          </InfoHint>
        </span>
      </div>

      {tooLong ? (
        <EmptyState title="Range too large" description="Choose a range of 92 days or fewer." />
      ) : loading && !data ? (
        <PageSkeleton />
      ) : error ? (
        <LoadError message={error} onRetry={refresh} />
      ) : s.rows === 0 ? (
        <EmptyState icon={CalendarCheck} title="Nothing recorded in this range"
          description="Mark attendance on the Day tab and the summary fills itself in." />
      ) : (
        <>
          {/* headline */}
          <BlurFade>
            <Card className="border-primary/20 bg-primary/[0.04]">
              <CardContent className="flex items-start gap-3 py-4 text-sm leading-relaxed">
                <Sparkles className="mt-0.5 size-4 shrink-0 text-primary" />
                <p className="min-w-0 flex-1">{headline}</p>
                <InfoHint title="Summary" className="mt-0.5">
                  <p>A plain-English reading of the numbers below for the chosen range.</p>
                </InfoHint>
              </CardContent>
            </Card>
          </BlurFade>

          {/* headline numbers */}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <StatCard label="% on shift" value={s.rate} icon={CalendarCheck}
              hint={`${s.onShift} of ${s.workingPossible} scheduled days`}
              tone={s.rate >= 90 ? "success" : s.rate >= 75 ? "warning" : "danger"}
              info={<p>Worked days ÷ expected days ({s.onShift} ÷ {s.workingPossible}); expected excludes leave and week off, so unmarked days pull it down. Green ≥90%, amber ≥75%.</p>} />
            <StatCard label="% punctual" value={s.punctuality ?? 0} icon={Clock3}
              hint={`${s.counts.late} late arrival${s.counts.late === 1 ? "" : "s"}`}
              tone={(s.punctuality ?? 0) >= 90 ? "success" : (s.punctuality ?? 0) >= 75 ? "warning" : "danger"}
              info={<p>Worked days not Late ÷ worked days: ({s.onShift} − {s.counts.late}) ÷ {s.onShift}. Late = in more than 15 min after shift start.</p>} />
            <StatCard label="Avg hours / shift" value={Math.round((s.avgHours ?? 0) * 10) / 10} icon={Timer}
              hint={s.avgHours === null ? "no check-outs yet" : `${s.breaks ? `${(s.breaks / s.onShift / 60).toFixed(2)}h break avg` : "no breaks logged"}`}
              info={<p>Average of (check-out − check-in) − break over worked days with both times. The line underneath is average break.</p>} />
            <StatCard label="Half days" value={s.counts.half_day ?? 0} icon={Hourglass}
              tone={s.counts.half_day ? "warning" : "default"}
              info={<p>Days where (Out − In − Break) was under half the shift, or under 4 hours with no shift on file.</p>} />
            <StatCard label="Productive hours" value={Math.round(s.productiveTotal * 10) / 10} icon={Timer}
              hint="typed on the Day tab" tone="success"
              info={<p>Productive hours typed by hand on the Day tab, summed for everyone. Training and other duties excluded.</p>} />
            <StatCard label="Training hours" value={Math.round(s.training / 60 * 10) / 10} icon={GraduationCap}
              hint={s.other ? `+ ${Math.round(s.other / 60 * 10) / 10}h other duties` : undefined}
              info={<p>Training hours logged, typed or from Full-day training. Separate from Productive, but both count towards overtime.</p>} />
            <StatCard label="Overtime hours" value={Math.round(s.overtimeTotal * 10) / 10} icon={Clock3}
              hint="productive + training over 8h/day" tone={s.overtimeTotal ? "danger" : "default"}
              info={<p>Per person per day: Productive + Training over 8h, summed. E.g. 7h + 2h training = 1h overtime.</p>} />
            <StatCard label="Not recorded" value={s.notRecorded} icon={AlertTriangle}
              hint={`of ${s.possible} person-days`} tone={s.notRecorded ? "warning" : "default"}
              info={<p>Person-days with no mark: {active.length} people × {dates.length} days = {s.possible}, minus marks found. They count against % on shift.</p>} />
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            {/* daily trend */}
            <BlurFade delay={0.05}>
              <Card className="h-full">
                <CardHeader className="flex-row items-center justify-between">
                  <CardTitle className="flex items-center gap-1 text-base">
                    On shift, day by day
                    <InfoHint title="On shift, day by day">
                      <p>Per day: people who worked ÷ people scheduled (headcount minus leave and week off).</p>
                    </InfoHint>
                  </CardTitle>
                  <span className="text-xs text-muted-foreground">% of scheduled</span>
                </CardHeader>
                <CardContent>
                  <div className="flex h-32 items-end gap-[3px]">
                    {s.daily.map((d) => (
                      <div key={d.date} className="group flex min-w-0 flex-1 items-end"
                        title={`${fmtDate(d.date)}: ${d.onShift} of ${d.scheduled} on shift (${d.rate}%)`}>
                        <div className={cn("w-full rounded-t-[4px] group-hover:opacity-80", BAR,
                          d.date === todayLocal() && "ring-2 ring-primary/40 ring-offset-1 ring-offset-card")}
                          style={{ height: `${Math.max(d.scheduled ? 3 : 0, d.rate)}%` }} />
                      </div>
                    ))}
                  </div>
                  <div className="mt-1 flex justify-between text-[10px] text-muted-foreground">
                    <span>{fmtDate(from)}</span><span>{fmtDate(to)}</span>
                  </div>
                  {s.best && s.worst ? (
                    <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs">
                      <span className="flex items-center gap-1"><TrendingUp className="size-3.5 text-[#0ca30c]" /> Best {fmtDate(s.best.date)} · <b>{s.best.rate}%</b></span>
                      <span className="flex items-center gap-1"><TrendingDown className="size-3.5 text-[#d03b3b]" /> Weakest {fmtDate(s.worst.date)} · <b>{s.worst.rate}%</b></span>
                    </div>
                  ) : null}
                </CardContent>
              </Card>
            </BlurFade>

            {/* status mix */}
            <BlurFade delay={0.1}>
              <Card className="h-full">
                <CardHeader className="flex-row items-center justify-between">
                  <CardTitle className="flex items-center gap-1 text-base">
                    How days were marked
                    <InfoHint title="How days were marked">
                      <p>All {s.rows} saved marks split by status. The centre % is worked days ÷ all marks.</p>
                    </InfoHint>
                  </CardTitle>
                  <span className="text-xs text-muted-foreground">{s.rows} marks</span>
                </CardHeader>
                <CardContent className="flex flex-wrap items-center gap-5">
                  <Donut
                    slices={STATUS_ROWS.map((r) => ({
                      key: r.key, label: r.label, value: s.counts[r.key] ?? 0, className: r.arc,
                    }))}
                    total={s.rows}
                    centerValue={`${pct(s.onShift, s.rows)}%`}
                    centerLabel="on shift"
                  />
                  <div className="min-w-[190px] flex-1 space-y-1.5">
                    {STATUS_ROWS.map((row) => {
                      const n = s.counts[row.key] ?? 0;
                      const p = pct(n, s.rows);
                      const Icon = row.icon;
                      return (
                        <div key={row.key} className={cn("flex items-center gap-2 text-xs", !n && "opacity-45")}
                          title={`${row.label}: ${n} (${p}%)`}>
                          <span className={cn("size-2.5 shrink-0 rounded-full", row.bar)} />
                          <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                          <span className="flex min-w-0 flex-1 items-center gap-1">
                            <span className="truncate font-medium">{row.label}</span>
                            <InfoHint title={row.label}><p>{row.info}</p></InfoHint>
                          </span>
                          <span className="shrink-0 tabular-nums"><b>{n}</b> <span className="text-muted-foreground">{p}%</span></span>
                        </div>
                      );
                    })}
                    {s.notRecorded ? (
                      <p className="pt-1 text-[11px] text-muted-foreground">
                        + {s.notRecorded} person-day{s.notRecorded === 1 ? "" : "s"} with nothing recorded.
                      </p>
                    ) : null}
                  </div>
                </CardContent>
              </Card>
            </BlurFade>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            {/* weekday pattern */}
            <BlurFade delay={0.15}>
              <Card className="h-full">
                <CardHeader className="flex-row items-center justify-between">
                  <CardTitle className="flex items-center gap-1 text-base">
                    By weekday
                    <InfoHint title="By weekday">
                      <p>Per weekday: people who worked ÷ people scheduled, over the range. — means nobody was scheduled.</p>
                    </InfoHint>
                  </CardTitle>
                  <span className="text-xs text-muted-foreground">% on shift of scheduled</span>
                </CardHeader>
                <CardContent>
                  <div className="flex h-28 items-end gap-2">
                    {s.weekday.map((w) => (
                      <div key={w.label} className="flex min-w-0 flex-1 flex-col items-center gap-1"
                        title={`${w.label}: ${w.onShift} of ${w.scheduled} (${w.rate}%)`}>
                        <span className="text-[10px] tabular-nums text-muted-foreground">{w.scheduled ? `${w.rate}%` : "—"}</span>
                        <div className="flex w-full flex-1 items-end">
                          <div className={cn("w-full rounded-t-[4px]", BAR)} style={{ height: `${Math.max(w.scheduled ? 3 : 0, w.rate)}%` }} />
                        </div>
                        <span className="text-[10px] font-medium">{w.label}</span>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>
            </BlurFade>

            {/* late arrivals */}
            <BlurFade delay={0.2}>
              <Card className="h-full">
                <CardHeader className="flex-row items-center justify-between">
                  <CardTitle className="flex items-center gap-1 text-base">
                    Late arrivals
                    <InfoHint title="Late arrivals">
                      <p>Worked days split On time vs Late; centre = % punctual. Below: the 5 people with the most late days.</p>
                    </InfoHint>
                  </CardTitle>
                  {s.avgCheckIn !== null ? (
                    <span className="text-xs text-muted-foreground">team clocks in ~<b className="text-foreground">{fmtClock(s.avgCheckIn)}</b></span>
                  ) : null}
                </CardHeader>
                <CardContent className="space-y-2">
                  <div className="mb-3 flex flex-wrap items-center gap-5">
                    <Donut
                      size={120}
                      slices={[
                        { key: "ontime", label: "On time", value: s.onShift - (s.counts.late ?? 0), className: "stroke-[#0ca30c]" },
                        { key: "late", label: "Late", value: s.counts.late ?? 0, className: "stroke-[#fab219]" },
                      ]}
                      total={s.onShift}
                      centerValue={`${s.punctuality ?? 0}%`}
                      centerLabel="punctual"
                    />
                    <div className="space-y-1.5 text-xs">
                      <div className="flex items-center gap-2">
                        <span className="size-2.5 rounded-full bg-[#0ca30c]" />
                        <span className="font-medium">On time</span>
                        <span className="tabular-nums"><b>{s.onShift - (s.counts.late ?? 0)}</b></span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="size-2.5 rounded-full bg-[#fab219]" />
                        <span className="font-medium">Late</span>
                        <span className="tabular-nums"><b>{s.counts.late ?? 0}</b></span>
                      </div>
                    </div>
                  </div>
                  {s.lateLeaders.length === 0 ? (
                    <p className="text-sm text-muted-foreground">Nobody was late in this range.</p>
                  ) : s.lateLeaders.map((p) => (
                    <div key={p.id} className="flex items-center gap-2.5 text-xs">
                      <UserAvatar name={p.name} className="size-6 text-[9px]" />
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium">{p.name}</div>
                        <div className="text-[10px] text-muted-foreground">
                          {p.shiftTiming || "no shift"}{p.avgCheckIn !== null ? ` · arrives ~${fmtClock(p.avgCheckIn)}` : ""}
                          {p.lateBy !== null && p.lateBy > 0 ? ` (${p.lateBy} min late on average)` : ""}
                        </div>
                      </div>
                      <Badge variant="outline" className="shrink-0 border-[#fab219]/60 font-semibold">{p.late}× late</Badge>
                      <span className="w-10 shrink-0 text-right tabular-nums text-muted-foreground">{p.punctuality}%</span>
                    </div>
                  ))}
                </CardContent>
              </Card>
            </BlurFade>
          </div>

          {/* everyone */}
          <BlurFade delay={0.25}>
            <Card className="overflow-hidden py-0">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/40 px-4 py-2.5">
                <span className="flex items-center gap-1 text-sm font-bold">
                  Every team member
                  <InfoHint title="Every team member">
                    <p>One row per active team member for the chosen range; the bottom row totals the team.</p>
                  </InfoHint>
                </span>
                <div className="flex items-center gap-2">
                  <Button variant="outline" size="sm" className="h-8 text-xs" onClick={() => setDetailed((d) => !d)}>
                    {detailed ? "Fewer columns" : "More detail"}
                  </Button>
                  <Select value={sort} onValueChange={(v) => setSort(v as SortKey)}>
                    <SelectTrigger className="h-8 w-44 text-xs"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {SORTS.map((o) => <SelectItem key={o.key} value={o.key}>{o.label}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="overflow-x-auto">
                {/* Six columns by default. Fifteen at once was a wall of
                    numbers nobody could read; the rest sit behind "More
                    detail" for when someone actually needs them. */}
                <table className={cn("w-full border-collapse text-xs", detailed ? "min-w-[940px]" : "min-w-[620px]")}>
                  <thead>
                    <tr className="border-b bg-muted/20 text-[11px] text-muted-foreground">
                      <th className="sticky left-0 z-10 bg-card px-3 py-2 text-left font-semibold"><Hinted label="Team member"><p>{COLUMN_INFO["Team member"]}</p></Hinted></th>
                      {["Days worked", "Late", "Absent", "Leave", "Hours", "Punctual", ...(detailed ? [] : ["Productive h", "Overtime h"])].map((h) => (
                        <th key={h} className="px-3 py-2 text-right font-semibold"><Hinted label={h}><p>{COLUMN_INFO[h]}</p></Hinted></th>
                      ))}
                      {detailed ? ["Half", "Week off", "Not rec.", "Avg h", "Check-in", "Training h", "Other h", "Break h", "Notes", "Productive h", "Overtime h"].map((h) => (
                        <th key={h} className="px-2 py-2 text-right font-semibold"><Hinted label={h}><p>{COLUMN_INFO[h]}</p></Hinted></th>
                      )) : null}
                    </tr>
                  </thead>
                  <tbody>
                    {people.map((p) => {
                      const weak = p.punctuality !== null && p.punctuality < 80;
                      return (
                        <tr key={p.id} className={cn("border-b last:border-0 hover:bg-muted/20", weak && "bg-[#fab219]/[0.06]")}>
                          <td className="sticky left-0 z-10 bg-card px-3 py-1.5">
                            <div className="flex items-center gap-2">
                              <UserAvatar name={p.name} className="size-6 text-[9px]" />
                              <div className="min-w-0">
                                <div className="truncate text-[13px] font-medium">{p.name}</div>
                                <div className="text-[10px] text-muted-foreground">{p.jobRole}{p.shiftTiming ? ` · ${p.shiftTiming}` : ""}</div>
                              </div>
                            </div>
                          </td>
                          <td className="px-3 py-1.5 text-right font-semibold tabular-nums">{p.onShift || "—"}</td>
                          <td className={cn("px-3 py-1.5 text-right tabular-nums", p.late && "font-semibold text-[#b07800] dark:text-[#fab219]")}>{p.late || "—"}</td>
                          <td className={cn("px-3 py-1.5 text-right tabular-nums", p.absent && "font-semibold text-[#d03b3b]")}>{p.absent || "—"}</td>
                          <td className="px-3 py-1.5 text-right tabular-nums">{p.leave || "—"}</td>
                          <td className="px-3 py-1.5 text-right tabular-nums">{p.hours ? p.hours.toFixed(1) : "—"}</td>
                          <td className={cn("px-3 py-1.5 text-right tabular-nums", weak && "font-semibold text-[#b07800] dark:text-[#fab219]")}>{p.punctuality !== null ? `${p.punctuality}%` : "—"}</td>
                          {detailed ? null : (
                            <>
                              <td className="px-3 py-1.5 text-right font-bold tabular-nums">{p.productive ? p.productive.toFixed(1) : "—"}</td>
                              <td className={cn("px-3 py-1.5 text-right tabular-nums", p.overtime && "font-semibold text-[#d03b3b]")}>{p.overtime ? p.overtime.toFixed(1) : "—"}</td>
                            </>
                          )}
                          {detailed ? (
                            <>
                              <td className="px-2 py-1.5 text-right tabular-nums">{p.halfDay || "—"}</td>
                              <td className="px-2 py-1.5 text-right tabular-nums">{p.weekOff || "—"}</td>
                              <td className="px-2 py-1.5 text-right tabular-nums text-muted-foreground">{p.notRecorded || "—"}</td>
                              <td className="px-2 py-1.5 text-right tabular-nums">{p.avgHours !== null ? p.avgHours.toFixed(1) : "—"}</td>
                              <td className="px-2 py-1.5 text-right tabular-nums">{p.avgCheckIn !== null ? fmtClock(p.avgCheckIn) : "—"}</td>
                              <td className="px-2 py-1.5 text-right tabular-nums">{p.training ? `${(p.training / 60).toFixed(2)}h` : "—"}</td>
                              <td className="px-2 py-1.5 text-right tabular-nums">{p.other ? `${(p.other / 60).toFixed(2)}h` : "—"}</td>
                              <td className="px-2 py-1.5 text-right tabular-nums">{p.breaks ? `${(p.breaks / 60).toFixed(2)}h` : "—"}</td>
                              <td className="px-2 py-1.5 text-right tabular-nums">{p.comments || "—"}</td>
                              <td className="px-2 py-1.5 text-right font-bold tabular-nums">{p.productive ? p.productive.toFixed(1) : "—"}</td>
                              <td className={cn("px-2 py-1.5 text-right tabular-nums", p.overtime && "font-semibold text-[#d03b3b]")}>{p.overtime ? p.overtime.toFixed(1) : "—"}</td>
                            </>
                          ) : null}
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    {/* Team totals — the same figures summed, so the column
                        can be reconciled without exporting. */}
                    <tr className="border-t bg-muted/30 text-[11px]">
                      <td className="sticky left-0 z-10 bg-muted/30 px-3 py-2 font-bold">
                        <Hinted label={`All ${people.length} team members`}>
                          <p>Team totals of the columns above. Punctual = worked days not Late ÷ all worked days{detailed ? "; Training, Other and Break totals are in minutes" : ""}.</p>
                        </Hinted>
                      </td>
                      <td className="px-3 py-2 text-right font-bold tabular-nums">{s.onShift}</td>
                      <td className="px-3 py-2 text-right font-bold tabular-nums">{s.counts.late || "—"}</td>
                      <td className="px-3 py-2 text-right font-bold tabular-nums">{s.counts.absent || "—"}</td>
                      <td className="px-3 py-2 text-right font-bold tabular-nums">{s.counts.leave || "—"}</td>
                      <td className="px-3 py-2 text-right font-bold tabular-nums">
                        {people.reduce((sum, p) => sum + p.hours, 0).toFixed(1)}
                      </td>
                      <td className="px-3 py-2 text-right font-bold tabular-nums">{s.punctuality !== null ? `${s.punctuality}%` : "—"}</td>
                      {detailed ? (
                        <>
                          <td className="px-2 py-2 text-right font-bold tabular-nums">{s.counts.half_day || "—"}</td>
                          <td className="px-2 py-2 text-right font-bold tabular-nums">{s.counts.week_off || "—"}</td>
                          <td className="px-2 py-2 text-right font-bold tabular-nums">{s.notRecorded || "—"}</td>
                          <td className="px-2 py-2" />
                          <td className="px-2 py-2" />
                          <td className="px-2 py-2 text-right font-bold tabular-nums">{s.training ? `${s.training}m` : "—"}</td>
                          <td className="px-2 py-2 text-right font-bold tabular-nums">{s.other ? `${s.other}m` : "—"}</td>
                          <td className="px-2 py-2 text-right font-bold tabular-nums">{s.breaks ? `${s.breaks}m` : "—"}</td>
                          <td className="px-2 py-2" />
                        </>
                      ) : null}
                      <td className="px-3 py-2 text-right font-bold tabular-nums">{s.productiveTotal.toFixed(1)}</td>
                      <td className="px-3 py-2 text-right font-bold tabular-nums">{s.overtimeTotal ? s.overtimeTotal.toFixed(1) : "—"}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
              <p className="border-t px-4 py-2 text-[11px] text-muted-foreground">
Hours = (check-out − check-in) − break, calculated · Productive hours are typed on the Day tab · Overtime = productive + training over 8h a day · Days worked = present, late or half day ·
                Punctual = worked days that weren&apos;t late · rows tinted amber are under 80% punctual
              </p>
            </Card>
          </BlurFade>

          {/* Roles across, outcomes down — the same table shape as the roster's
              headcount view, so the two read the same way. */}
          <BlurFade delay={0.28}>
            <Card className="overflow-hidden py-0">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/40 px-4 py-2.5">
                <span className="flex items-center gap-1 text-sm font-bold">
                  Attendance by role
                  <InfoHint title="Attendance by role">
                    <p>The same person-day counts grouped by job role; brackets show each role&apos;s active headcount.</p>
                  </InfoHint>
                </span>
                <Button variant="outline" size="sm" className="h-8 text-xs"
                  onClick={() => downloadCsv(`${slug}-attendance-by-role-${from}-to-${to}.csv`,
                    roleMatrix.cols.map((c) => ({
                      Role: c.role, People: c.people, "Days worked": c.onShift, Late: c.late,
                      "Half days": c.halfDay, Absent: c.absent, Leave: c.leave, "Week off": c.weekOff,
                      "Not recorded": c.notRecorded, Hours: c.hours.toFixed(1),
                      "Productive hours": c.productive.toFixed(1), "Training h": (c.training / 60).toFixed(2),
                      "Punctual %": c.punctuality ?? "",
                    })))}>
                  <Download className="size-3.5" /> Export
                </Button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[560px] border-collapse text-sm">
                  <thead>
                    <tr className="border-b bg-muted/20 text-[11px] text-muted-foreground">
                      <th className="sticky left-0 z-10 bg-card px-4 py-2 text-left font-semibold">
                        <Hinted label="Measure"><p>What each row counts. The ⓘ on each row says how.</p></Hinted>
                      </th>
                      {roleMatrix.cols.map((c) => (
                        <th key={c.role} className="px-3 py-2 text-right font-semibold">
                          {c.role}
                          <span className="ml-1 font-normal text-muted-foreground/70">({c.people})</span>
                        </th>
                      ))}
                      <th className="px-4 py-2 text-right font-semibold">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {([
                      { key: "onShift" as const, label: "Days worked", cls: "font-semibold", info: COLUMN_INFO["Days worked"] },
                      { key: "late" as const, label: "Late", cls: "text-[#b07800] dark:text-[#fab219]", info: COLUMN_INFO.Late },
                      { key: "halfDay" as const, label: "Half day", cls: "text-[#ec835a]", info: STATUS_ROWS[2].info },
                      { key: "absent" as const, label: "Absent", cls: "text-[#d03b3b]", info: COLUMN_INFO.Absent },
                      { key: "leave" as const, label: "On leave", cls: "text-[#2a78d6] dark:text-[#3987e5]", info: STATUS_ROWS[4].info },
                      { key: "weekOff" as const, label: "Week off", cls: "text-muted-foreground", info: STATUS_ROWS[5].info },
                      { key: "notRecorded" as const, label: "Not recorded", cls: "text-muted-foreground/70", info: "Days in the range with no mark at all, for everyone in the role." },
                    ]).map((row) => (
                      <tr key={row.key} className="border-b hover:bg-muted/20">
                        <td className="sticky left-0 z-10 bg-card px-4 py-2 font-medium"><Hinted label={row.label}><p>{row.info}</p></Hinted></td>
                        {roleMatrix.cols.map((c) => (
                          <td key={c.role} className={cn("px-3 py-2 text-right tabular-nums", row.cls)}>
                            {c[row.key] || "—"}
                          </td>
                        ))}
                        <td className={cn("px-4 py-2 text-right font-bold tabular-nums", row.cls)}>
                          {roleMatrix.totals[row.key] || "—"}
                        </td>
                      </tr>
                    ))}
                    <tr className="border-b bg-muted/10">
                      <td className="sticky left-0 z-10 bg-muted/10 px-4 py-2 font-medium">
                        <Hinted label="Punctual"><p>For the role: (days worked − late days) ÷ days worked.</p></Hinted>
                      </td>
                      {roleMatrix.cols.map((c) => (
                        <td key={c.role} className="px-3 py-2 text-right tabular-nums">
                          {c.punctuality !== null ? `${c.punctuality}%` : "—"}
                        </td>
                      ))}
                      <td className="px-4 py-2 text-right font-bold tabular-nums">
                        {roleMatrix.totals.punctuality !== null ? `${roleMatrix.totals.punctuality}%` : "—"}
                      </td>
                    </tr>
                    <tr className="hover:bg-muted/20">
                      <td className="sticky left-0 z-10 bg-card px-4 py-2 font-medium">
                        <Hinted label="Productive hours"><p>Productive hours typed on the Day tab, summed for the role. Training and other duties excluded.</p></Hinted>
                      </td>
                      {roleMatrix.cols.map((c) => (
                        <td key={c.role} className="px-3 py-2 text-right font-semibold tabular-nums">
                          {c.productive ? c.productive.toFixed(1) : "—"}
                        </td>
                      ))}
                      <td className="px-4 py-2 text-right font-bold tabular-nums">
                        {roleMatrix.totals.productive ? roleMatrix.totals.productive.toFixed(1) : "—"}
                      </td>
                    </tr>
                    {/* Training is tracked separately from productive hours (never
                        folded into it), so it gets its own row here too. */}
                    <tr className="hover:bg-muted/20">
                      <td className="sticky left-0 z-10 bg-card px-4 py-2 font-medium">
                        <Hinted label="Training hours"><p>Training hours for the role, typed or from Full-day training. Separate from Productive hours.</p></Hinted>
                      </td>
                      {roleMatrix.cols.map((c) => (
                        <td key={c.role} className="px-3 py-2 text-right tabular-nums">
                          {c.training ? (c.training / 60).toFixed(2) : "—"}
                        </td>
                      ))}
                      <td className="px-4 py-2 text-right font-bold tabular-nums">
                        {roleMatrix.totals.training ? (roleMatrix.totals.training / 60).toFixed(2) : "—"}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <p className="border-t px-4 py-2 text-[11px] text-muted-foreground">
                Counts are person-days over the selected range. The number beside each role is how many people it covers.
              </p>
            </Card>
          </BlurFade>

          {/* comments */}
          {s.comments.length ? (
            <BlurFade delay={0.3}>
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-base">
                    <MessageSquare className="size-4 text-primary" /> Latest comments
                    <InfoHint title="Latest comments">
                      <p>The 8 most recent attendance comments in the range, newest first.</p>
                    </InfoHint>
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-1.5">
                  {s.comments.map(({ row, name }) => (
                    <div key={`${row.employeeId}_${row.date}`} className="flex items-start gap-2 text-xs">
                      <span className="w-24 shrink-0 tabular-nums text-muted-foreground">{fmtDate(row.date)}</span>
                      <span className="w-40 shrink-0 truncate font-medium">{name}</span>
                      <span className="min-w-0 flex-1 text-muted-foreground">“{row.notes}”</span>
                    </div>
                  ))}
                </CardContent>
              </Card>
            </BlurFade>
          ) : null}
        </>
      )}
    </div>
  );
}
