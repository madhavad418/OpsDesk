"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  CalendarDays, ChevronLeft, ChevronRight, Plane, Clock3, CheckCircle2, User2,
} from "lucide-react";
import { useApi } from "@/hooks/use-api";
import { UserAvatar } from "@/components/shared/user-avatar";
import { InfoHint } from "@/components/shared/info-hint";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { fmtDate, fmtDateTime } from "@/lib/format";

export interface LeaveEntry {
  id: string; employeeId: string; employeeName: string; jobRole: string;
  ldap?: string; shiftTiming?: string; plannedType?: "planned" | "unplanned" | null;
  category: string; startDate: string; endDate: string; days: number;
  status: "pending" | "approved"; reason?: string;
  requestedByName?: string; decidedByName?: string; decidedAt?: string; decisionNote?: string;
  umbrella: number | null; remaining: number | null; used: number | null;
}
interface CalendarData {
  today: string; from: string; to: string;
  entries: LeaveEntry[];
  days: { date: string; approved: string[]; pending: string[] }[];
  summary: {
    onLeaveToday: number; pendingToday: number; upcomingWeek: number;
    pendingTotal: number; headcount: number;
  };
}

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function ymd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function monthLabel(y: number, m: number): string {
  return new Date(Date.UTC(y, m, 1)).toLocaleDateString(undefined, { month: "long", year: "numeric", timeZone: "UTC" });
}
/** Monday-first grid covering the whole month. */
function monthGrid(year: number, month: number): (string | null)[] {
  const first = new Date(Date.UTC(year, month, 1));
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const lead = (first.getUTCDay() + 6) % 7;
  const cells: (string | null)[] = Array(lead).fill(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(`${year}-${String(month + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`);
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

/** Shared leave calendar. `compact` renders the Overview/Daily-Control strip
 *  (today + the week ahead); the full variant renders the month grid. */
export function LeaveCalendar({
  slug, compact = false, canApprove = false,
}: { slug: string; compact?: boolean; canApprove?: boolean }) {
  const now = new Date();
  const [cursor, setCursor] = useState({ y: now.getFullYear(), m: now.getMonth() });
  const monthStart = `${cursor.y}-${String(cursor.m + 1).padStart(2, "0")}-01`;
  const monthEnd = ymd(new Date(Date.UTC(cursor.y, cursor.m + 1, 0)));

  const range = compact ? "" : `?from=${monthStart}&to=${monthEnd}`;
  const { data, loading } = useApi<CalendarData>(`/api/projects/${slug}/leave-calendar${range}`);
  const [selected, setSelected] = useState<string | null>(null);

  const byId = useMemo(() => new Map((data?.entries ?? []).map((e) => [e.id, e])), [data]);
  const dayMap = useMemo(() => new Map((data?.days ?? []).map((d) => [d.date, d])), [data]);
  const today = data?.today ?? ymd(now);

  function entriesOn(date: string): LeaveEntry[] {
    const d = dayMap.get(date);
    if (!d) return [];
    return [...d.approved, ...d.pending].map((id) => byId.get(id)).filter((e): e is LeaveEntry => !!e);
  }

  if (compact) {
    const todayEntries = entriesOn(today);
    const upcoming = (data?.entries ?? [])
      .filter((e) => e.startDate > today)
      .sort((a, b) => a.startDate.localeCompare(b.startDate))
      .slice(0, 4);
    return (
      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <CardTitle className="flex items-center gap-2 text-base">
            <CalendarDays className="size-4" /> Leave calendar
            <InfoHint title="Leave calendar">
              <p>Approved and pending leave from 7 days ago to 37 days ahead: who&rsquo;s off today, then what&rsquo;s coming up.</p>
            </InfoHint>
          </CardTitle>
          <Button asChild variant="ghost" size="sm">
            <Link href={`/p/${slug}/leave`}>Open</Link>
          </Button>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap gap-2 text-xs">
            <Badge variant="secondary" className="gap-1">
              <Plane className="size-3" /> {data?.summary.onLeaveToday ?? 0} off today
              <InfoHint title="Off today">
                <p>Approved leave requests that cover today — normally one per person.</p>
              </InfoHint>
            </Badge>
            {data?.summary.pendingToday ? (
              <Badge variant="outline" className="gap-1 border-amber-500/40 text-amber-700 dark:text-amber-300">
                <Clock3 className="size-3" /> {data.summary.pendingToday} unapproved today
                <InfoHint title="Unapproved today">
                  <p>Requests covering today still undecided. Not in Attendance or the leave cap until approved.</p>
                </InfoHint>
              </Badge>
            ) : null}
            <Badge variant="outline" className="gap-1 font-normal">
              {data?.summary.upcomingWeek ?? 0} starting this week
              <InfoHint title="Starting this week">
                <p>Requests (approved or awaiting approval) whose first day falls in the next 7 days, not counting today.</p>
              </InfoHint>
            </Badge>
            {data?.summary.pendingTotal ? (
              <Badge variant="outline" className="gap-1 font-normal">
                {data.summary.pendingTotal} awaiting approval
                <InfoHint title="Awaiting approval">
                  <p>Pending requests touching the window from 7 days ago to 37 days ahead.</p>
                </InfoHint>
              </Badge>
            ) : null}
          </div>

          {loading && !data ? (
            <p className="text-xs text-muted-foreground">Loading…</p>
          ) : todayEntries.length === 0 ? (
            <p className="text-xs text-muted-foreground">Nobody is on leave today.</p>
          ) : (
            <div className="space-y-1.5">
              {todayEntries.map((e) => <EntryRow key={e.id} e={e} today={today} />)}
            </div>
          )}

          {upcoming.length ? (
            <div className="space-y-1.5 border-t pt-2">
              <div className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Coming up
                <InfoHint title="Coming up">
                  <p>The next 4 requests starting after today, soonest first. &ldquo;X of Y days left&rdquo; is the person&rsquo;s leave balance.</p>
                </InfoHint>
              </div>
              {upcoming.map((e) => <EntryRow key={e.id} e={e} today={today} muted />)}
            </div>
          ) : null}
        </CardContent>
      </Card>
    );
  }

  const cells = monthGrid(cursor.y, cursor.m);
  const selectedEntries = selected ? entriesOn(selected) : [];
  // Vacation specifically, not sick/other leave — the kind a manager needs
  // to see coming so the roster can be covered ahead of it.
  const upcomingVacation = (data?.entries ?? [])
    .filter((e) => e.status === "approved" && e.endDate >= today && /vacation/i.test(e.category))
    .sort((a, b) => a.startDate.localeCompare(b.startDate));

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_minmax(0,320px)]">
      <Card>
        <CardHeader className="flex-row items-center justify-between space-y-0">
          <CardTitle className="flex items-center gap-2 text-base">
            <CalendarDays className="size-4" /> {monthLabel(cursor.y, cursor.m)}
            <InfoHint title="Leave calendar">
              <p>The number on each day counts approved plus pending leave requests. Blue = at least one approved; amber = only pending.</p>
            </InfoHint>
          </CardTitle>
          <div className="flex items-center gap-1">
            <Button variant="outline" size="icon" className="size-7" aria-label="Previous month"
              onClick={() => { setSelected(null); setCursor((c) => c.m === 0 ? { y: c.y - 1, m: 11 } : { y: c.y, m: c.m - 1 }); }}>
              <ChevronLeft className="size-4" />
            </Button>
            <Button variant="outline" size="sm" className="h-7"
              onClick={() => { setSelected(null); setCursor({ y: now.getFullYear(), m: now.getMonth() }); }}>
              Today
            </Button>
            <Button variant="outline" size="icon" className="size-7" aria-label="Next month"
              onClick={() => { setSelected(null); setCursor((c) => c.m === 11 ? { y: c.y + 1, m: 0 } : { y: c.y, m: c.m + 1 }); }}>
              <ChevronRight className="size-4" />
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold text-muted-foreground">
            {WEEKDAYS.map((d) => <div key={d} className="pb-1">{d}</div>)}
          </div>
          <div className="grid grid-cols-7 gap-1">
            {cells.map((date, i) => {
              if (!date) return <div key={`pad_${i}`} />;
              const day = dayMap.get(date);
              const approved = day?.approved.length ?? 0;
              const pending = day?.pending.length ?? 0;
              const total = approved + pending;
              const isToday = date === today;
              return (
                <button
                  key={date}
                  onClick={() => setSelected(date === selected ? null : date)}
                  title={total ? `${total} on leave — click for who` : "Nobody on leave"}
                  className={cn(
                    "press-scale min-h-20 rounded-md border p-1 text-left align-top transition-colors",
                    total === 0 && "bg-card hover:bg-accent",
                    approved > 0 && "border-sky-500/30 bg-sky-500/10 hover:bg-sky-500/20",
                    approved === 0 && pending > 0 && "border-amber-500/30 bg-amber-500/10 hover:bg-amber-500/20",
                    selected === date && "ring-2 ring-primary",
                    isToday && "border-primary"
                  )}
                >
                  <div className="flex items-center justify-between">
                    <span className={cn("text-[11px] font-semibold tabular-nums", isToday && "text-primary")}>
                      {Number(date.slice(8, 10))}
                    </span>
                    {total ? <span className="text-[10px] font-bold tabular-nums text-muted-foreground">{total}</span> : null}
                  </div>
                  {/* Who + LDAP + shift, right in the box — full detail (reason,
                      approver, etc.) still lives in the panel beside the grid. */}
                  {total ? (
                    <div className="mt-1 space-y-0.5">
                      {entriesOn(date).slice(0, 2).map((e) => (
                        <div key={e.id}
                          title={`${e.employeeName}${e.ldap ? ` · @${e.ldap}` : ""}${e.shiftTiming ? ` · ${e.shiftTiming}` : ""}`}
                          className={cn(
                            "truncate rounded px-1 text-[9px] font-semibold",
                            e.status === "approved"
                              ? "bg-sky-500/20 text-sky-800 dark:text-sky-200"
                              : "bg-amber-500/20 text-amber-800 dark:text-amber-200"
                          )}>
                          {e.ldap ? `@${e.ldap}` : e.employeeName.split(" ")[0]}{e.shiftTiming ? ` · ${e.shiftTiming}` : ""}
                        </div>
                      ))}
                      {total > 2 ? (
                        <div className="truncate rounded bg-muted px-1 text-[9px] font-medium text-muted-foreground">
                          +{total - 2} more
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </button>
              );
            })}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
            <span className="flex items-center gap-1">
              <span className="size-2.5 rounded-sm bg-sky-500/40" /> Approved
              <InfoHint title="Approved">
                <p>Signed-off leave — marked Leave in Attendance and counted towards the leave cap.</p>
              </InfoHint>
            </span>
            <span className="flex items-center gap-1">
              <span className="size-2.5 rounded-sm bg-amber-500/40" /> Awaiting approval
              <InfoHint title="Awaiting approval">
                <p>Requested but undecided — not in Attendance or the leave cap until approved.</p>
              </InfoHint>
            </span>
            <span>Click a day for the full detail.</span>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-1 text-base">
            {selected ? fmtDate(selected) : "Who's off"}
            <InfoHint title={selected ? fmtDate(selected) : "Who's off"}>
              <p>{selected
                ? "Everyone with approved or pending leave on this day."
                : "Today’s leave with approver, role, reason and note."} &ldquo;X of Y days left&rdquo; = leave umbrella minus pending and approved quota days.</p>
            </InfoHint>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {!selected ? (
            <>
              <div className="grid grid-cols-2 gap-2 text-center">
                <div className="rounded-lg border p-2">
                  <div className="text-lg font-bold tabular-nums">{data?.summary.onLeaveToday ?? 0}</div>
                  <div className="flex items-center justify-center gap-1 text-[11px] text-muted-foreground">
                    off today
                    <InfoHint title="Off today">
                      <p>Approved leave requests covering today. Counted from the month on screen, so accurate only on the current month.</p>
                    </InfoHint>
                  </div>
                </div>
                <div className="rounded-lg border p-2">
                  <div className="text-lg font-bold tabular-nums">{data?.summary.pendingTotal ?? 0}</div>
                  <div className="flex items-center justify-center gap-1 text-[11px] text-muted-foreground">
                    awaiting approval
                    <InfoHint title="Awaiting approval">
                      <p>Pending requests touching the month on screen — not every pending request in the project.</p>
                    </InfoHint>
                  </div>
                </div>
              </div>
              {entriesOn(today).length ? (
                <div className="space-y-1.5 pt-1">
                  {entriesOn(today).map((e) => <EntryRow key={e.id} e={e} today={today} detailed />)}
                </div>
              ) : (
                <p className="pt-1 text-xs text-muted-foreground">Nobody is on leave today.</p>
              )}
            </>
          ) : selectedEntries.length === 0 ? (
            <p className="text-xs text-muted-foreground">Nobody is on leave on this day.</p>
          ) : (
            selectedEntries.map((e) => <EntryRow key={e.id} e={e} today={today} detailed />)
          )}
          {canApprove && (data?.summary.pendingTotal ?? 0) > 0 ? (
            <Button asChild variant="outline" size="sm" className="w-full">
              <Link href={`/p/${slug}/approvals`}>Review {data!.summary.pendingTotal} pending request(s)</Link>
            </Button>
          ) : null}
        </CardContent>
      </Card>

      {/* Vacation days coming up, regardless of the month being browsed above
          — so staffing can be planned ahead of it, not discovered on the day. */}
      <Card className="lg:col-span-2">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Plane className="size-4" /> Upcoming vacation leave
            <InfoHint title="Upcoming vacation leave">
              <p>Approved, not-yet-ended leave with &ldquo;vacation&rdquo; in its type, soonest first. Only the month on screen is loaded.</p>
            </InfoHint>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {upcomingVacation.length ? (
            <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
              {upcomingVacation.map((e) => <EntryRow key={e.id} e={e} today={today} />)}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">No approved vacation leave coming up in the loaded range.</p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function EntryRow({ e, today, muted = false, detailed = false }: {
  e: LeaveEntry; today: string; muted?: boolean; detailed?: boolean;
}) {
  const isToday = e.startDate <= today && e.endDate >= today;
  return (
    <div className={cn("rounded-md border px-2.5 py-2", muted && "bg-muted/20")}>
      <div className="flex items-center gap-2">
        <UserAvatar name={e.employeeName} className="size-6 text-[10px]" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="truncate text-xs font-semibold">{e.employeeName}</span>
            {e.ldap ? <span className="text-[10px] text-muted-foreground">@{e.ldap}</span> : null}
            <Badge variant="secondary" className="font-normal">{e.category}</Badge>
            {e.plannedType ? (
              <Badge variant="outline" className={cn("font-normal", e.plannedType === "planned" ? "border-emerald-500/40 text-emerald-700 dark:text-emerald-300" : "border-amber-500/40 text-amber-700 dark:text-amber-300")}>
                {e.plannedType === "planned" ? "Planned" : "Unplanned"}
              </Badge>
            ) : null}
            {e.status === "approved" ? (
              <span className="flex items-center gap-0.5 text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="size-3" /> approved
              </span>
            ) : (
              <span className="flex items-center gap-0.5 text-[10px] font-medium text-amber-600 dark:text-amber-400">
                <Clock3 className="size-3" /> awaiting approval
              </span>
            )}
          </div>
          <div className="text-[11px] text-muted-foreground">
            {e.startDate === e.endDate ? fmtDate(e.startDate) : `${fmtDate(e.startDate)} → ${fmtDate(e.endDate)}`}
            {" · "}{e.days} day{e.days > 1 ? "s" : ""}
            {e.shiftTiming ? ` · ${e.shiftTiming}` : ""}
            {isToday ? " · off today" : ""}
            {e.remaining != null ? ` · ${e.remaining} of ${e.umbrella} days left` : " · no leave cap"}
          </div>
        </div>
      </div>
      {detailed ? (
        <div className="mt-1 space-y-0.5 border-t pt-1 text-[11px] text-muted-foreground">
          <div className="flex items-center gap-1">
            <User2 className="size-3" />
            {e.status === "approved"
              ? e.decidedByName
                ? <>Approved by <b className="font-semibold">{e.decidedByName}</b>{e.decidedAt ? ` on ${fmtDateTime(e.decidedAt)}` : ""}</>
                : <>Approved</>
              : <>Requested{e.requestedByName ? ` by ${e.requestedByName}` : ""} — not approved yet</>}
          </div>
          {e.jobRole ? <div>Role: {e.jobRole}</div> : null}
          {e.reason ? <div>Reason: &ldquo;{e.reason}&rdquo;</div> : null}
          {e.decisionNote ? <div>Note: {e.decisionNote}</div> : null}
        </div>
      ) : null}
    </div>
  );
}
