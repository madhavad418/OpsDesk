"use client";

import { useMemo } from "react";
import Link from "next/link";
import {
  Armchair, AlertTriangle, Car, Plane,
  CalendarClock, ShieldCheck, ClipboardCheck, ChevronRight, Clock3,
} from "lucide-react";
import { useApi } from "@/hooks/use-api";
import { PageHeader } from "@/components/shared/page-header";
import { LeaveLoadBar } from "@/components/shared/leave-load-bar";
import { StatusBadge } from "@/components/shared/status-badge";
import { UserAvatar } from "@/components/shared/user-avatar";
import { PageSkeleton, LoadError } from "@/components/shared/loading";
import { EmptyState } from "@/components/shared/empty-state";
import { ShiftTimelineBar, TimelineHeader } from "@/components/shared/shift-timeline-bar";
import { LeaveCalendar } from "@/components/shared/leave-calendar";
import { InfoHint } from "@/components/shared/info-hint";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { BlurFade } from "@/components/ui/blur-fade";
import {
  Tooltip, TooltipContent, TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

interface Row {
  employeeId: string; name: string; jobRole: string; car: string; shiftTiming: string;
  startHour: number | null; endHour: number | null; attendance: string;
  attendanceApproval?: "pending" | "approved" | "rejected";
  checkIn?: string;
  weeklyHours: number; weeklyStatus: "ok" | "warn" | "alert";
}
interface DailyControl {
  project: { name: string; city?: string; client: string };
  today: string;
  kpis: { scheduled: number; checkedIn: number; openSeats: number; pendingLeave: number; pendingReview: number };
  rows: Row[];
  openSeats: { car: string; shiftTiming: string }[];
  coverageByShift: { shift: string; filled: number; total: number }[];
  alerts: {
    overWeeklyLimit: { name: string; hours: number }[];
    openSeatsToday: number;
    pendingAttendanceReview: number;
    pendingComplianceRecords: number;
  };
  complianceControlCount: number;
}

const WEEKLY_BADGE: Record<Row["weeklyStatus"], { label: string; className: string }> = {
  ok: { label: "OK", className: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300" },
  warn: { label: "Warn", className: "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300" },
  alert: { label: "Alert", className: "bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300" },
};

/** The live operations board — shared by the Overview homepage and the
 *  Daily Control page (same data, same layout, per the client's reference
 *  design: KPIs, shift-timeline roster coverage, alerts and quick actions). */
export function DailyControlBoard({ slug, showHeader = true }: { slug: string; showHeader?: boolean }) {
  const { data, error, loading, refresh } = useApi<DailyControl>(`/api/projects/${slug}/daily-control`);

  const byShift = useMemo(() => {
    if (!data) return [];
    const groups = new Map<string, Row[]>();
    for (const r of data.rows) groups.set(r.shiftTiming, [...(groups.get(r.shiftTiming) ?? []), r]);
    for (const s of data.openSeats) {
      const key = s.shiftTiming;
      groups.set(key, groups.get(key) ?? []);
    }
    return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [data]);

  const track = useMemo(() => {
    if (!data || data.rows.length === 0) return { start: 6, end: 24 };
    const starts = data.rows.map((r) => r.startHour).filter((h): h is number => h !== null);
    const ends = data.rows.map((r) => r.endHour).filter((h): h is number => h !== null);
    if (!starts.length) return { start: 6, end: 24 };
    return {
      start: Math.max(0, Math.floor(Math.min(...starts)) - 1),
      end: Math.min(30, Math.ceil(Math.max(...ends)) + 1),
    };
  }, [data]);

  if (loading) return <PageSkeleton />;
  if (error || !data) return <LoadError message={error ?? "Failed to load"} onRetry={refresh} />;

  const openSeatsByShift = new Map<string, { car: string; shiftTiming: string }[]>();
  for (const s of data.openSeats) {
    openSeatsByShift.set(s.shiftTiming, [...(openSeatsByShift.get(s.shiftTiming) ?? []), s]);
  }

  const alertCount =
    data.alerts.overWeeklyLimit.length +
    (data.alerts.openSeatsToday > 0 ? 1 : 0) +
    (data.alerts.pendingAttendanceReview > 0 ? 1 : 0) +
    (data.alerts.pendingComplianceRecords > 0 ? 1 : 0);

  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_320px]">
      <div className="min-w-0 space-y-4">
        {showHeader ? (
          <PageHeader
            title="Daily Control"
            description={`${data.project.client} · ${data.today}`}
            info={<p>Today&rsquo;s live shift board: everyone with a car and a shift, grouped by shift, with attendance on a timeline, weekly hours and check-in, plus open seats and alerts.</p>}
          />
        ) : null}

        {/* Same leave-cap gauge as Overview — a shift board is exactly where
            being short-handed matters. */}
        <LeaveLoadBar slug={slug} date={data.today} />

        <BlurFade delay={0.1}>
          <Card>
            <CardHeader className="flex-row items-center justify-between">
              <CardTitle className="flex items-center gap-1.5 text-base">Roster coverage<InfoHint title="Roster coverage">
                <p>Active people with a car and a shift timing set in Team &amp; Roster, grouped by shift; bars are coloured by today&rsquo;s attendance. Dashed rows are open car seats.</p>
              </InfoHint></CardTitle>
              <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                {data.rows.length} team member{data.rows.length === 1 ? "" : "s"}
                <InfoHint title="Team members"><p>People shown below: active, with both a car and a shift assigned.</p></InfoHint>
              </span>
            </CardHeader>
            <CardContent>
              {byShift.length === 0 ? (
                <EmptyState icon={Car} title="No shift assignments yet"
                  description="Assign cars and shifts to team members in the roster." />
              ) : (
                <div className="space-y-5">
                  {byShift.map(([shift, rows]) => {
                    const seats = openSeatsByShift.get(shift) ?? [];
                    return (
                      <div key={shift}>
                        <div className="mb-1.5 flex items-center justify-between">
                          <span className="text-sm font-bold text-primary">{shift}</span>
                          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                            {rows.length}/{rows.length + seats.length} filled
                            <InfoHint title="Filled">
                              <p>People assigned / (people assigned + open seats). Each car with nobody assigned on this shift is one open seat.</p>
                            </InfoHint>
                          </span>
                        </div>
                        <div className="overflow-x-auto">
                          <div className="min-w-[800px]">
                            <div className="grid grid-cols-[200px_80px_1fr_88px_70px] gap-2 border-b pb-1.5 text-[11px] font-semibold text-muted-foreground">
                              <span className="inline-flex items-center gap-1">Team member<InfoHint title="Team member"><p>Active people with a car and this shift on their profile, sorted by name.</p></InfoHint></span>
                              <span className="inline-flex items-center gap-1">Status<InfoHint title="Status">
                                <p>Today&rsquo;s attendance from the Attendance page — “unmarked” until recorded. A clock icon means it awaits senior review.</p>
                              </InfoHint></span>
                              <TimelineHeader trackStart={track.start} trackEnd={track.end} />
                              <span className="inline-flex items-center justify-end gap-1">
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <span className="cursor-help text-right underline decoration-dotted underline-offset-2">
                                    Weekly hrs
                                  </span>
                                </TooltipTrigger>
                                <TooltipContent className="max-w-64">
                                  Hours worked in the last 7 days (today included), from senior-approved
                                  attendance only. Amber over 40h, red over 48h — the EU Working Time
                                  Directive average weekly limit.
                                </TooltipContent>
                              </Tooltip>
                              <InfoHint title="Weekly hrs">
                                <p>Shift hours over the last 7 days from senior-approved present, late or half-day entries (half-day counts half). Warn over 40h, Alert over 48h (EU weekly limit).</p>
                              </InfoHint>
                              </span>
                              <span className="inline-flex items-center justify-end gap-1">Check-in<InfoHint title="Check-in"><p>Today&rsquo;s check-in time from the attendance entry; — if none has been recorded yet.</p></InfoHint></span>
                            </div>
                            {/* Each shift scrolls on its own past ~8 rows, instead of the
                                whole page growing when there are several busy shifts. */}
                            <div className="max-h-72 divide-y overflow-y-auto">
                              {rows.map((r) => (
                                <div key={r.employeeId}
                                  className="grid grid-cols-[200px_80px_1fr_88px_70px] items-center gap-2 py-1.5">
                                  <span className="flex min-w-0 items-center gap-2">
                                    <UserAvatar name={r.name} className="size-6 text-[9px]" />
                                    <span className="truncate text-xs font-medium">{r.name}</span>
                                  </span>
                                  <span className="flex items-center gap-1">
                                    <StatusBadge status={r.attendance} className="w-fit scale-90" />
                                    {r.attendanceApproval === "pending" ? (
                                      <Tooltip>
                                        <TooltipTrigger asChild>
                                          <Clock3 className="size-3 shrink-0 text-amber-500" />
                                        </TooltipTrigger>
                                        <TooltipContent>Awaiting senior review</TooltipContent>
                                      </Tooltip>
                                    ) : null}
                                  </span>
                                  <ShiftTimelineBar
                                    startHour={r.startHour} endHour={r.endHour}
                                    status={r.attendance} trackStart={track.start} trackEnd={track.end}
                                  />
                                  <span className="text-right text-xs"
                                    title={`${r.name} worked ${r.weeklyHours}h across the last 7 days (approved attendance only). Limit: 48h/week.`}>
                                    <span className="mr-1 tabular-nums">{r.weeklyHours}h</span>
                                    <Badge className={cn("scale-90", WEEKLY_BADGE[r.weeklyStatus].className)} variant="secondary">
                                      {WEEKLY_BADGE[r.weeklyStatus].label}
                                    </Badge>
                                  </span>
                                  <span className="text-right text-xs tabular-nums text-muted-foreground">
                                    {r.checkIn ?? "—"}
                                  </span>
                                </div>
                              ))}
                              {seats.map((s, i) => (
                                <div key={`seat_${i}`}
                                  className="grid grid-cols-[200px_80px_1fr_88px_70px] items-center gap-2 py-1.5 opacity-70">
                                  <span className="text-xs font-medium italic text-muted-foreground">— unfilled —</span>
                                  <Badge variant="outline" className="w-fit scale-90 border-dashed">Open seat</Badge>
                                  <div className="h-6 w-full rounded border border-dashed border-amber-400/50 bg-[repeating-linear-gradient(45deg,transparent,transparent_4px,rgba(217,119,6,0.15)_4px,rgba(217,119,6,0.15)_8px)]" />
                                  <span />
                                  <span />
                                </div>
                              ))}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </BlurFade>
      </div>

      {/* Right rail: alerts + control actions */}
      <div className="space-y-4">
        <BlurFade delay={0.1}>
          <Card className={alertCount > 0 ? "border-red-200 dark:border-red-500/30" : ""}>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base text-red-700 dark:text-red-400">
                <AlertTriangle className="size-4" />
                {alertCount} alert{alertCount === 1 ? "" : "s"}
                <InfoHint title="Alerts">
                  <p>One per person over 48 approved hours in 7 days, plus one each for open seats today, attendance awaiting review and compliance records awaiting review.</p>
                </InfoHint>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {alertCount === 0 ? (
                <p className="text-sm text-muted-foreground">Nothing needs attention right now.</p>
              ) : (
                <>
                  {data.alerts.overWeeklyLimit.map((a) => (
                    <div key={a.name} className="text-sm">
                      <span className="inline-flex items-center gap-1 font-semibold">Team member over weekly hours limit<InfoHint title="Over weekly hours limit"><p>More than 48 senior-approved hours in the last 7 days — the EU Working Time Directive weekly limit.</p></InfoHint></span>
                      <div className="text-xs text-muted-foreground">{a.name} ({a.hours}h)</div>
                    </div>
                  ))}
                  {data.alerts.openSeatsToday > 0 ? (
                    <div className="text-sm">
                      <span className="inline-flex items-center gap-1 font-semibold">{data.alerts.openSeatsToday} open seats today<InfoHint title="Open seats"><p>Car × shift slots with nobody assigned — the dashed rows under Roster coverage.</p></InfoHint></span>
                    </div>
                  ) : null}
                  {data.alerts.pendingAttendanceReview > 0 ? (
                    <div className="flex items-center gap-1">
                      <Link href={`/p/${slug}/approvals`} className="text-sm hover:underline">
                        <span className="font-semibold">{data.alerts.pendingAttendanceReview} attendance entries awaiting review</span>
                      </Link>
                      <InfoHint title="Attendance awaiting review"><p>Today&rsquo;s attendance entries for people on this board that a senior hasn&rsquo;t approved yet. Until approved they don&rsquo;t count towards weekly hours.</p></InfoHint>
                    </div>
                  ) : null}
                  {data.alerts.pendingComplianceRecords > 0 ? (
                    <div className="flex items-center gap-1">
                      <Link href={`/p/${slug}/approvals`} className="text-sm hover:underline">
                        <span className="font-semibold">{data.alerts.pendingComplianceRecords} compliance checks awaiting review</span>
                      </Link>
                      <InfoHint title="Compliance awaiting review"><p>Compliance records anywhere in the project waiting for senior approval. Until approved they don&rsquo;t count in the compliance matrix.</p></InfoHint>
                    </div>
                  ) : null}
                </>
              )}
            </CardContent>
          </Card>
        </BlurFade>

        <BlurFade delay={0.15}>
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-1.5 text-base">Today&apos;s control actions<InfoHint title="Today's control actions"><p>Shortcuts to the day&rsquo;s routine jobs; the figure on each row is live.</p></InfoHint></CardTitle>
            </CardHeader>
            <CardContent className="space-y-1">
              <ActionRow icon={Armchair} label="Fill open seats" detail={`${data.kpis.openSeats} open`}
                href={`/p/${slug}/roster`} info={<p>Car × shift slots nobody is assigned to (see Roster coverage).</p>} />
              <ActionRow icon={Plane} label="Review leave requests" detail={`${data.kpis.pendingLeave} pending`}
                href={`/p/${slug}/approvals`} info={<p>Leave requests across the project still waiting for a decision.</p>} />
              <ActionRow icon={CalendarClock} label="Mark attendance" detail="Open board"
                href={`/p/${slug}/attendance`} info={<p>Opens the Attendance page to record today&rsquo;s check-ins and check-outs.</p>} />
              <ActionRow icon={ShieldCheck} label="Compliance check" detail={`${data.complianceControlCount} controls`}
                href={`/p/${slug}/compliance`} info={<p>The number of active compliance controls.</p>} />
              <ActionRow icon={ClipboardCheck} label="Open approvals" detail={data.kpis.pendingReview ? `${data.kpis.pendingReview} pending` : "Inbox"}
                href={`/p/${slug}/approvals`} info={<p>Today&rsquo;s attendance entries awaiting review for people on this board + compliance records awaiting review. Leave is counted separately above.</p>} />
            </CardContent>
          </Card>
        </BlurFade>

        <BlurFade delay={0.2}>
          <LeaveCalendar slug={slug} compact />
        </BlurFade>
      </div>
    </div>
  );
}

function ActionRow({
  icon: Icon, label, detail, href, info,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  detail: string;
  href: string;
  /** The ⓘ beside the row — outside the link, never nested in it. */
  info?: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-1">
      <Link href={href}
        className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2 py-2 text-sm transition-colors hover:bg-accent">
        <Icon className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate font-medium">{label}</span>
        <span className="shrink-0 text-xs text-muted-foreground">{detail}</span>
        <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
      </Link>
      {info ? <InfoHint title={label}>{info}</InfoHint> : null}
    </div>
  );
}
