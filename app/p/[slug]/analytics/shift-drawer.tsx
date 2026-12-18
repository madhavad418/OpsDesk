"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRight, Clock3, Search, ShieldAlert, Users, X } from "lucide-react";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { UserAvatar } from "@/components/shared/user-avatar";
import { fmtDate } from "@/lib/format";
import { cn } from "@/lib/utils";

export type ShiftPersonStatus = "present" | "late" | "half_day" | "absent" | "unmarked" | "week_off" | "leave";

export interface ShiftPerson {
  id: string; name: string; role: string; status: ShiftPersonStatus;
  checkIn?: string; checkOut?: string; note?: string; leaveType?: string;
  pending?: boolean; onTeam: boolean;
}

export interface ShiftRow {
  shift: string; plannedHc: number; present: number;
  teamsReady: number; teamsPlanned: number; carsReady: number; carsRequired: number;
  started: boolean; ended: boolean; ragLabel: string; ragColor: string;
  breakdown: { absent: number; unmarked: number; weekOff: number; leave: number };
  people: ShiftPerson[];
  blockerCount: number;
}

/** Display order: the people who need action first. */
export const STATUS_META: Record<ShiftPersonStatus, { label: string; color: string; chip: string }> = {
  absent: { label: "Absent", color: "#d03b3b", chip: "bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300" },
  unmarked: { label: "Not marked", color: "#94a3b8", chip: "bg-slate-100 text-slate-600 border border-dashed border-slate-300 dark:bg-transparent dark:text-slate-300" },
  late: { label: "Late", color: "#eda100", chip: "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300" },
  half_day: { label: "Half day", color: "#2a78d6", chip: "bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300" },
  present: { label: "Present", color: "#0ca30c", chip: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300" },
  leave: { label: "On leave", color: "#8b5cf6", chip: "bg-violet-100 text-violet-800 dark:bg-violet-500/15 dark:text-violet-300" },
  week_off: { label: "Week off", color: "#cbd5e1", chip: "bg-slate-100 text-slate-600 dark:bg-slate-500/15 dark:text-slate-300" },
};
const ORDER = Object.keys(STATUS_META) as ShiftPersonStatus[];

/** What a person's row says under their name — the "why" for anyone not working. */
function reasonOf(p: ShiftPerson, started: boolean): string {
  switch (p.status) {
    case "absent": return p.note ? p.note : "Marked absent — no reason recorded";
    case "unmarked": return started ? "Not marked yet — shift has started" : "Not marked yet — shift not started";
    case "leave": return p.leaveType ?? "On approved leave";
    case "week_off": return p.note ?? "Scheduled rest day";
    default: return p.note ?? "";
  }
}

/** Everything about one shift today: the numbers, the mix of statuses, and
 *  each person with their times and the reason they are not working. */
export function ShiftDrawer({ row, date, slug, onClose, onShowBlockers }: {
  row: ShiftRow | null; date: string; slug: string;
  onClose: () => void; onShowBlockers: () => void;
}) {
  const [filter, setFilter] = useState<ShiftPersonStatus | "not_present" | null>(null);
  const [query, setQuery] = useState("");

  const counts = useMemo(() => {
    const m = new Map<ShiftPersonStatus, number>();
    for (const p of row?.people ?? []) m.set(p.status, (m.get(p.status) ?? 0) + 1);
    return m;
  }, [row]);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...(row?.people ?? [])]
      .filter((p) => !filter || (filter === "not_present" ? p.status === "absent" || p.status === "unmarked" : p.status === filter))
      .filter((p) => !q || p.name.toLowerCase().includes(q) || p.role.toLowerCase().includes(q))
      .sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || a.name.localeCompare(b.name));
  }, [row, filter, query]);

  if (!row) return null;
  const notPresent = row.plannedHc - row.present;
  const off = row.breakdown.weekOff + row.breakdown.leave;
  const total = row.people.length || 1;
  const stats: { label: string; value: string; sub?: string; tone?: string; onClick?: () => void }[] = [
    { label: "Planned HC", value: String(row.plannedHc), sub: off ? `+${off} off today` : "expected at work", onClick: () => setFilter(null) },
    { label: "Present", value: String(row.present), sub: row.plannedHc ? `${Math.round((row.present / row.plannedHc) * 100)}% of planned` : undefined, tone: "text-[#0a7d0a]", onClick: () => setFilter("present") },
    { label: "Not present", value: String(notPresent), sub: `${row.breakdown.absent} absent · ${row.breakdown.unmarked} not marked`, tone: notPresent && row.started ? "text-[#d03b3b]" : undefined, onClick: () => setFilter("not_present") },
    { label: "Off today", value: String(off), sub: `${row.breakdown.weekOff} week off · ${row.breakdown.leave} leave`, onClick: () => setFilter(row.breakdown.leave ? "leave" : "week_off") },
    { label: "Teams", value: row.teamsPlanned ? `${row.teamsReady} / ${row.teamsPlanned}` : "—", sub: row.teamsPlanned ? "ready / planned" : "nothing planned", tone: row.teamsPlanned && row.teamsReady < row.teamsPlanned ? "text-[#d03b3b]" : undefined },
    { label: "Cars", value: row.teamsPlanned ? `${row.carsReady} / ${row.carsRequired}` : "—", sub: row.teamsPlanned ? "ready / needed" : "nothing planned", tone: row.carsReady < row.carsRequired ? "text-[#d03b3b]" : undefined },
    { label: "Started", value: row.ended ? "Ended" : row.started ? "Yes" : "Not yet", sub: row.shift },
    { label: "Status", value: row.ragLabel, sub: row.blockerCount ? `${row.blockerCount} blocker${row.blockerCount === 1 ? "" : "s"}` : "no blockers" },
  ];
  const tabs: { key: ShiftPersonStatus | "not_present" | null; label: string; n: number }[] = [
    { key: null, label: "Everyone", n: row.people.length },
    { key: "not_present", label: "Not present", n: notPresent },
    ...ORDER.filter((st) => counts.get(st)).map((st) => ({ key: st, label: STATUS_META[st].label, n: counts.get(st)! })),
  ];

  return (
    <Dialog open onOpenChange={(o) => { if (!o) { setFilter(null); setQuery(""); onClose(); } }}>
      {/* Centred popup: header stays put, the body scrolls. */}
      <DialogContent className="flex max-h-[90vh] flex-col gap-0 p-0 sm:max-w-4xl">
        <DialogHeader className="border-b px-5 py-4">
          <DialogTitle className="flex items-center gap-2 text-base"><Clock3 className="size-4 text-primary" /> {row.shift} shift</DialogTitle>
          <DialogDescription>
            {fmtDate(date)} · {row.people.length} people rostered · {row.ended ? "shift has ended" : row.started ? "shift in progress" : "shift not started yet"}
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {/* the same numbers as the table row, each one a filter */}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {stats.map((s) => (
              <button key={s.label} type="button" disabled={!s.onClick} onClick={s.onClick}
                className={cn("rounded-lg border bg-card px-3 py-2 text-left", s.onClick && "press-scale hover:border-primary/40 hover:bg-primary/5")}>
                <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{s.label}</div>
                <div className={cn("text-lg font-bold tabular-nums leading-tight", s.tone)} style={s.label === "Status" ? { color: row.ragColor } : undefined}>{s.value}</div>
                {s.sub ? <div className="truncate text-[10px] text-muted-foreground">{s.sub}</div> : null}
              </button>
            ))}
          </div>

          {/* status mix */}
          <div>
            <div className="mb-1.5 text-xs font-semibold">Who is where</div>
            <div className="flex h-3 w-full overflow-hidden rounded-full bg-muted">
              {ORDER.map((st) => counts.get(st) ? (
                <button key={st} type="button" title={`${STATUS_META[st].label}: ${counts.get(st)}`} onClick={() => setFilter(st)}
                  className="h-full transition-opacity hover:opacity-80" style={{ width: `${(counts.get(st)! / total) * 100}%`, background: STATUS_META[st].color }} />
              ) : null)}
            </div>
            <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
              {ORDER.filter((st) => counts.get(st)).map((st) => (
                <span key={st} className="inline-flex items-center gap-1">
                  <span className="size-2 rounded-sm" style={{ background: STATUS_META[st].color }} />
                  {STATUS_META[st].label} <b className="tabular-nums text-foreground">{counts.get(st)}</b>
                </span>
              ))}
            </div>
          </div>

          {/* filter tabs + search */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-1 flex-wrap gap-1.5">
              {tabs.map((t) => {
                const on = filter === t.key;
                return (
                  <button key={String(t.key)} type="button" onClick={() => setFilter(t.key)} aria-pressed={on}
                    className={cn("rounded-full border px-2.5 py-0.5 text-[11px] font-medium",
                      on ? "border-primary bg-primary text-primary-foreground" : "bg-card text-muted-foreground hover:bg-muted hover:text-foreground")}>
                    {t.label} <span className="tabular-nums opacity-80">{t.n}</span>
                  </button>
                );
              })}
            </div>
            <label className="relative flex w-full items-center sm:w-56">
              <Search className="pointer-events-none absolute left-2 size-3.5 text-muted-foreground" />
              <input value={query} onChange={(ev) => setQuery(ev.target.value)} placeholder="Search name or role"
                aria-label="Search people on this shift"
                className="h-8 w-full rounded-md border bg-background pl-7 pr-7 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/50" />
              {query ? (
                <button type="button" aria-label="Clear search" onClick={() => setQuery("")} className="absolute right-1.5 rounded p-0.5 text-muted-foreground hover:bg-muted">
                  <X className="size-3.5" />
                </button>
              ) : null}
            </label>
          </div>

          {/* people */}
          <div className="grid gap-2 md:grid-cols-2">
            {list.map((p) => {
              const meta = STATUS_META[p.status];
              const reason = reasonOf(p, row.started);
              const times = p.checkIn ? `In ${p.checkIn}${p.checkOut ? ` · Out ${p.checkOut}` : " · still on shift"}` : null;
              return (
                <div key={p.id} className="flex items-start gap-2.5 rounded-lg border border-l-4 px-3 py-2" style={{ borderLeftColor: meta.color }}>
                  <UserAvatar name={p.name} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-[13px] font-medium">{p.name}</span>
                      {p.onTeam ? <span className="inline-flex items-center gap-0.5 rounded bg-primary/10 px-1 text-[9px] font-semibold text-primary"><Users className="size-2.5" />on a team</span> : null}
                      {p.pending ? <span className="inline-flex items-center gap-0.5 text-[10px] text-amber-600" title="Awaiting senior review"><Clock3 className="size-3" />review</span> : null}
                    </div>
                    <div className="text-[11px] text-muted-foreground">{p.role}{times ? ` · ${times}` : ""}</div>
                    {reason ? (
                      <div className={cn("mt-0.5 text-[11px]", p.status === "absent" ? "font-medium text-[#d03b3b]" : "text-foreground/80")}>
                        {p.status === "absent" || p.status === "unmarked" ? <ShieldAlert className="mr-1 inline size-3 align-[-2px]" /> : null}{reason}
                      </div>
                    ) : null}
                  </div>
                  <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold", meta.chip)}>{meta.label}</span>
                </div>
              );
            })}
            {!list.length ? <p className="col-span-full rounded-lg border border-dashed px-3 py-6 text-center text-xs text-muted-foreground">No one matches this filter.</p> : null}
          </div>

        </div>

        <div className="flex flex-wrap items-center gap-2 border-t bg-muted/30 px-5 py-3">
          <p className="mr-auto text-[10px] text-muted-foreground">
            Planned HC leaves out people on leave or week off. Reasons come from Attendance comments; leave shows its category only.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button asChild size="sm" className="press-scale">
              <Link href={`/p/${slug}/attendance?date=${date}&shift=${encodeURIComponent(row.shift)}`}>
                Mark attendance for this shift <ArrowRight className="size-3.5" />
              </Link>
            </Button>
            {row.blockerCount ? (
              <Button variant="outline" size="sm" onClick={onShowBlockers}>View {row.blockerCount} blocker{row.blockerCount === 1 ? "" : "s"}</Button>
            ) : null}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
