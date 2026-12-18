"use client";

import { useMemo } from "react";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { ATTENDANCE_LABELS, type AttendanceStatus } from "@/lib/constants";
import { planVsActual, type PlanDay } from "@/lib/plan-match";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { shiftIndex } from "@/lib/roster-plan";
import { weekdayIndex } from "../attendance/dates";
import type { ActualDay, RosterCellView, RosterGroup, RosterPerson } from "./types";

/** Attendance status dot — the same colours as the Attendance tab. */
const STATUS_DOT: Record<string, string> = {
  present: "bg-emerald-500", late: "bg-amber-500", half_day: "bg-sky-500",
  leave: "bg-violet-500", week_off: "bg-slate-400", absent: "bg-red-500",
};
const ON_SHIFT = new Set(["present", "late", "half_day"]);
const attendanceText = (a: ActualDay | undefined) => !a ? "no attendance marked"
  : `${ATTENDANCE_LABELS[a.status as AttendanceStatus] ?? a.status}${a.checkIn ? ` ${a.checkIn}${a.checkOut ? `–${a.checkOut}` : ""}` : ""}${a.approvalStatus === "pending" ? " (awaiting review)" : ""}`;

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const parse = (date: string) => {
  const [y, m, d] = date.split("-").map(Number);
  return { y: y!, m: m! - 1, d: d!, weekday: weekdayIndex(date) };
};
const shortDate = (date: string) => {
  const { m, d } = parse(date);
  return `${d} ${MONTHS[m]}`;
};
const monthOf = (date: string) => MONTHS[parse(date).m];

/** Per-shift tints so the grid reads at a glance. */
const SHIFT_TINT = [
  "bg-sky-100/80 text-sky-950 hover:bg-sky-200 dark:bg-sky-900/60 dark:text-sky-50",
  "bg-emerald-100/80 text-emerald-950 hover:bg-emerald-200 dark:bg-emerald-900/60 dark:text-emerald-50",
  "bg-amber-100/80 text-amber-950 hover:bg-amber-200 dark:bg-amber-900/60 dark:text-amber-50",
  "bg-violet-100/80 text-violet-950 hover:bg-violet-200 dark:bg-violet-900/60 dark:text-violet-50",
  "bg-teal-100/80 text-teal-950 hover:bg-teal-200 dark:bg-teal-900/60 dark:text-teal-50",
  "bg-rose-100/80 text-rose-950 hover:bg-rose-200 dark:bg-rose-900/60 dark:text-rose-50",
];
const OFF_TINT = "bg-rose-50 text-rose-700/70 hover:bg-rose-100 dark:bg-rose-950/40 dark:text-rose-200/70";
const HOLIDAY_TINT = "bg-red-100 text-red-800 hover:bg-red-200 dark:bg-red-950/60 dark:text-red-100";
const VACATION_TINT = "bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800/70 dark:text-slate-200";
const SICK_TINT = "bg-orange-100 text-orange-800 hover:bg-orange-200 dark:bg-orange-950/60 dark:text-orange-100";

function codeFor(cell: RosterCellView | undefined, shifts: string[]): string {
  if (!cell) return "";
  if (cell.kind === "work") return cell.shift ? `S${shiftIndex(shifts, cell.shift) + 1}` : "•";
  if (cell.kind === "off") return "–";
  if (cell.kind === "holiday") return "PH";
  if (cell.kind === "vacation") return "V";
  return "S";
}

function tintFor(cell: RosterCellView | undefined, shifts: string[]): string {
  if (!cell) return "bg-transparent";
  if (cell.kind === "work") return SHIFT_TINT[Math.max(0, shiftIndex(shifts, cell.shift)) % SHIFT_TINT.length]!;
  if (cell.kind === "holiday") return HOLIDAY_TINT;
  if (cell.kind === "vacation") return VACATION_TINT;
  if (cell.kind === "sick") return SICK_TINT;
  return OFF_TINT;
}

function titleFor(cell: RosterCellView | undefined): string {
  if (!cell) return "No entry — click to set";
  const parts = [cell.kind === "work" ? cell.shift ?? "Work" : cell.kind];
  if (cell.ot) parts.push("overtime");
  parts.push(`(${cell.source})`);
  return parts.join(" · ");
}

export function RosterGrid({
  group,
  days,
  today,
  onEdit,
  disabled,
  slug,
  actual,
}: {
  group: RosterGroup;
  days: string[];
  today?: string;
  onEdit: (person: RosterPerson, date: string) => void;
  disabled?: boolean;
  slug: string;
  /** Attendance per person per day (up to today); null/undefined hides it. */
  actual?: Record<string, Record<string, ActualDay>> | null;
}) {
  const showActual = !!actual;
  /** People on a shift-day who actually came in, for the coverage row. */
  const attendedOn = (date: string, shift: string) => group.people.filter((p) => {
    const c = p.cells[date];
    return c?.kind === "work" && shiftIndex(group.shifts, c.shift) === shiftIndex(group.shifts, shift)
      && ON_SHIFT.has(actual?.[p.id]?.[date]?.status ?? "");
  }).length;
  const coverage = useMemo(() => {
    const map = new Map(group.coverage.map((c) => [`${c.date}|${c.shift}`, c]));
    return map;
  }, [group.coverage]);

  const weeks = useMemo(() => {
    const out: string[][] = [];
    for (let i = 0; i < days.length; i += 7) out.push(days.slice(i, i + 7));
    return out;
  }, [days]);

  const shortSlots = group.coverage.filter((c) => c.need > c.have).length;

  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <div className="max-h-[68vh] overflow-auto">
        <table className="w-full border-separate border-spacing-0 text-[11px]">
          <thead>
            <tr>
              <th
                rowSpan={2}
                className="sticky left-0 top-0 z-40 min-w-[210px] max-w-[210px] border-b border-r bg-card px-3 py-1.5 text-left align-bottom font-semibold"
              >
                <div className="flex items-end justify-between gap-2">
                  <span>Team member</span>
                  <span className="text-[9px] font-normal text-muted-foreground">{group.people.length} people</span>
                </div>
              </th>
              {weeks.map((week) => (
                <th
                  key={week[0]}
                  colSpan={week.length}
                  className="sticky top-0 z-30 h-8 border-b border-r bg-muted/60 px-1 text-[9px] font-medium uppercase tracking-wide text-muted-foreground"
                >
                  {monthOf(week[0]!)} · {shortDate(week[0]!)} – {shortDate(week[week.length - 1]!)}
                </th>
              ))}
            </tr>
            <tr>
              {days.map((date) => {
                const { d, weekday } = parse(date);
                const weekend = weekday >= 5;
                return (
                  <th
                    key={date}
                    className={cn(
                      "sticky top-8 z-30 h-9 min-w-[34px] border-b border-r bg-card px-0.5 text-center align-middle font-medium",
                      weekend && "bg-muted/50",
                      date === today && "bg-primary/10 text-primary"
                    )}
                    title={date}
                  >
                    {showActual && today && date <= today ? (
                      <Link href={`/p/${slug}/attendance?date=${date}`} title={`Open attendance for ${date}`}
                        className="block rounded hover:bg-primary/10 hover:text-primary">
                        <div className="text-[9px] font-normal uppercase text-muted-foreground">{WEEKDAYS[weekday]}</div>
                        <div className="text-[11px] font-semibold leading-none underline decoration-dotted underline-offset-2">{d}</div>
                      </Link>
                    ) : (
                      <>
                        <div className="text-[9px] font-normal uppercase text-muted-foreground">{WEEKDAYS[weekday]}</div>
                        <div className="text-[11px] font-semibold leading-none">{d}</div>
                      </>
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {group.shifts.map((shift, si) => (
              <tr key={shift} className="bg-muted/25">
                <td className="sticky left-0 z-20 border-b border-r bg-muted/40 px-3 py-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5">
                      <span className={cn("inline-block size-2 rounded-sm", SHIFT_TINT[si % SHIFT_TINT.length])} />
                      <span className="text-[10px] font-semibold">S{si + 1}</span>
                      <span className="font-mono text-[9px] text-muted-foreground">{shift}</span>
                    </span>
                    <span className="text-[9px] text-muted-foreground">have / need</span>
                  </div>
                </td>
                {days.map((date) => {
                  const c = coverage.get(`${date}|${shift}`);
                  const have = c?.have ?? 0;
                  const need = c?.need ?? 0;
                  const short = need > have;
                  return (
                    <td
                      key={date}
                      className={cn(
                        "h-6 border-b border-r px-0.5 text-center align-middle",
                        need === 0 ? "text-muted-foreground/40" : short ? "bg-destructive/10 font-semibold text-destructive" : have > need ? "text-amber-700 dark:text-amber-400" : "text-emerald-700 dark:text-emerald-400"
                      )}
                      title={`${date} · ${shift}: ${have} rostered, ${need} needed${showActual && today && date <= today ? ` · ${attendedOn(date, shift)} attended` : ""}`}
                    >
                      {need === 0 ? "–" : `${have}/${need}`}
                    </td>
                  );
                })}
              </tr>
            ))}

            {group.people.map((p) => (
              <tr key={p.id} className="group/row hover:bg-muted/20">
                <td className="sticky left-0 z-20 border-b border-r bg-card px-3 py-1 group-hover/row:bg-muted/20">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-[12px] font-medium" title={p.name}>{p.name}</span>
                    {p.relief ? <Badge variant="outline" className="h-4 px-1 text-[8px]">Relief</Badge> : null}
                    {p.issues.length ? (
                      <span
                        className="ml-auto inline-flex shrink-0 items-center gap-0.5 text-[9px] font-semibold text-destructive"
                        title={p.issues.map((i) => `${i.date}: ${i.message}`).join("\n")}
                      >
                        <AlertTriangle className="size-3" />
                        {p.issues.length}
                      </span>
                    ) : null}
                  </div>
                  <div className="truncate text-[9px] text-muted-foreground">
                    {p.ldap ? `LDAP ${p.ldap}` : p.jobRole}
                    {p.currentShift ? ` · ${p.currentShift}` : ""}
                  </div>
                </td>
                {days.map((date) => {
                  const cell = p.cells[date];
                  const weekend = weekdayIndex(date) >= 5;
                  const empty = !cell;
                  const reached = showActual && !!today && date <= today;
                  const att = reached ? actual?.[p.id]?.[date] : undefined;
                  const match = reached ? planVsActual(cell as PlanDay | undefined, att?.status, date < today!) : undefined;
                  return (
                    <td key={date} className={cn("border-b border-r p-0.5", empty && weekend && "bg-muted/20", date === today && "ring-1 ring-inset ring-primary/40")}>
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={() => onEdit(p, date)}
                        title={`${p.name} · ${date} · ${titleFor(cell)}${reached ? `\nAttendance: ${attendanceText(att)}${match ? ` — ${match.label}` : ""}` : ""}`}
                        className={cn(
                          "relative h-[26px] w-full rounded-[4px] text-[10px] font-semibold leading-none transition-colors disabled:cursor-default",
                          tintFor(cell, group.shifts),
                          empty && "text-transparent hover:bg-muted",
                          cell?.ot && "ring-1 ring-inset ring-current/30",
                          match?.tone === "warn" && "ring-2 ring-inset ring-[#d03b3b]"
                        )}
                      >
                        {codeFor(cell, group.shifts) || "·"}
                        {cell?.ot ? <span className="absolute right-0.5 top-0.5 size-1 rounded-full bg-current opacity-70" /> : null}
                        {att ? <span className={cn("absolute bottom-0.5 left-1/2 size-1.5 -translate-x-1/2 rounded-full ring-1 ring-white/80 dark:ring-black/40", STATUS_DOT[att.status] ?? "bg-slate-400")} /> : null}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t px-3 py-1.5 text-[10px] text-muted-foreground">
        <span>
          Click any day to change it.{showActual ? <> Dot = attendance marked · <span className="font-medium text-[#d03b3b]">red outline</span> = attendance differs from the plan · click a date to open its attendance.</> : null} {shortSlots ? <span className="font-medium text-destructive">{shortSlots} shift-day(s) under demand.</span> : <span className="text-emerald-600 dark:text-emerald-400">Every shift-day meets demand.</span>}
        </span>
        <span className="font-mono">{group.key}</span>
      </div>
    </div>
  );
}
