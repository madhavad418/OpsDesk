"use client";

import { useMemo, useState } from "react";
import { Download, FileSpreadsheet, Users, Timer, CalendarClock, Hourglass, Search, ChevronDown } from "lucide-react";
import { useApi } from "@/hooks/use-api";
import { Spinner } from "@/components/shared/fetch-progress";
import { StatCard } from "@/components/shared/stat-card";
import { PageSkeleton, LoadError } from "@/components/shared/loading";
import { EmptyState } from "@/components/shared/empty-state";
import { UserAvatar } from "@/components/shared/user-avatar";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { fmtDate } from "@/lib/format";
import { downloadUrl } from "@/lib/csv";
import type { OvertimeReport, OvertimeRow } from "@/lib/overtime";
import { todayLocal, shiftDate } from "./dates";

const ALL = "__all__";
const hhmm = (m: number) => `${Math.floor(m / 60)}h ${String(Math.round(m % 60)).padStart(2, "0")}m`;
const firstOfMonth = (d: string) => d.slice(0, 8) + "01";
const lastOfMonth = (d: string) => {
  const x = new Date(Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)), 0));
  return x.toISOString().slice(0, 10);
};
const STATUS_TONE: Record<string, string> = {
  Worked: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300",
  Planned: "bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300",
  Today: "bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300",
  Absent: "bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300",
};

/** Attendance → Overtime: who did overtime, on which day and shift, for how
 *  long — with CSV / Excel downloads of the full metrics. */
export function OvertimeView({ slug, shift, shiftName }: { slug: string; shift: string; shiftName: string }) {
  const today = todayLocal();
  const [from, setFrom] = useState(firstOfMonth(today));
  const [to, setTo] = useState(lastOfMonth(today));
  const [q, setQ] = useState("");
  const [type, setType] = useState<"all" | OvertimeRow["type"]>("all");
  const [onlyCounted, setOnlyCounted] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const { data, error, loading, refresh, fetching } = useApi<OvertimeReport & { canExport: boolean }>(
    `/api/projects/${slug}/attendance/overtime?from=${from}&to=${to}`,
  );

  const rows = useMemo(() => (data?.rows ?? []).filter((r) =>
    (shift === ALL || r.group === shift) &&
    (type === "all" || r.type === type) &&
    (!onlyCounted || r.overtimeMinutes > 0) &&
    (!q || `${r.name} ${r.ldap}`.toLowerCase().includes(q.toLowerCase())),
  ), [data, shift, type, onlyCounted, q]);

  const people = useMemo(() => {
    const m = new Map<string, { id: string; name: string; ldap: string; role: string; worked: number; dayOff: number; extra: number; planned: number; missed: number; minutes: number; rows: OvertimeRow[] }>();
    for (const r of rows) {
      const p = m.get(r.employeeId) ?? { id: r.employeeId, name: r.name, ldap: r.ldap, role: r.jobRole, worked: 0, dayOff: 0, extra: 0, planned: 0, missed: 0, minutes: 0, rows: [] };
      if (r.type === "Extra time") p.extra++;
      else if (r.type === "Day-off work") p.dayOff++;
      else if (r.status === "Worked") p.worked++;
      else if (r.status === "Planned" || r.status === "Today") p.planned++;
      else p.missed++;
      p.minutes += r.overtimeMinutes;
      p.rows.push(r);
      m.set(r.employeeId, p);
    }
    return [...m.values()].sort((a, b) => b.minutes - a.minutes || a.name.localeCompare(b.name));
  }, [rows]);
  const totals = {
    people: people.filter((p) => p.minutes > 0).length,
    worked: people.reduce((n, p) => n + p.worked, 0),
    dayOff: people.reduce((n, p) => n + p.dayOff, 0),
    extra: people.reduce((n, p) => n + p.extra, 0),
    planned: people.reduce((n, p) => n + p.planned, 0),
    minutes: people.reduce((n, p) => n + p.minutes, 0),
  };
  const maxMin = Math.max(1, ...people.map((p) => p.minutes));

  const setMonth = (n: number) => {
    const d = shiftDate(firstOfMonth(from), 0);
    const x = new Date(Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1 + n, 1)).toISOString().slice(0, 10);
    setFrom(x); setTo(lastOfMonth(x));
  };
  const download = (format: "csv" | "xlsx") =>
    downloadUrl(`/api/projects/${slug}/attendance/overtime?from=${from}&to=${to}&format=${format}`);

  if (loading && !data) return <PageSkeleton />;
  if (error && !data) return <LoadError message={error} onRetry={refresh} />;

  return (
    <div className="space-y-4">
      {/* Period + downloads */}
      <Card className="flex flex-wrap items-end gap-3 p-4">
        <label className="text-xs font-semibold text-muted-foreground">From
          <input type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)}
            className="mt-1 block h-9 rounded-md border bg-background px-2 text-sm text-foreground" />
        </label>
        <label className="text-xs font-semibold text-muted-foreground">To
          <input type="date" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)}
            className="mt-1 block h-9 rounded-md border bg-background px-2 text-sm text-foreground" />
        </label>
        <div className="flex gap-1">
          <Button variant="outline" size="sm" onClick={() => setMonth(-1)}>‹ Prev month</Button>
          <Button variant="outline" size="sm" onClick={() => { setFrom(firstOfMonth(today)); setTo(lastOfMonth(today)); }}>This month</Button>
          <Button variant="outline" size="sm" onClick={() => setMonth(1)}>Next month ›</Button>
        </div>
        {fetching ? <Spinner /> : null}
        {data?.canExport ? (
          <div className="ml-auto flex gap-2">
            <Button variant="outline" onClick={() => download("csv")}><Download className="size-4" /> CSV</Button>
            <Button onClick={() => download("xlsx")}><FileSpreadsheet className="size-4" /> Excel (full metrics)</Button>
          </div>
        ) : null}
      </Card>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Total overtime" value={hhmm(totals.minutes)} icon={Timer} tone="warning" />
        <StatCard label="People with overtime" value={totals.people} icon={Users} />
        <StatCard label="OT shifts worked" value={totals.worked} icon={CalendarClock} hint={[totals.dayOff && `+ ${totals.dayOff} days off worked`, totals.extra && `+ ${totals.extra} extra-time days`].filter(Boolean).join(" · ") || undefined} />
        <StatCard label="OT shifts still planned" value={totals.planned} icon={Hourglass} />
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or LDAP"
            className="h-9 w-56 rounded-md border bg-background pl-8 pr-2 text-sm" />
        </div>
        {(["all", "Overtime shift", "Day-off work", "Extra time"] as const).map((t) => (
          <button key={t} onClick={() => setType(t)}
            className={cn("h-8 rounded-full border px-3 text-xs font-semibold", type === t ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted")}>
            {t === "all" ? "All types" : t}
          </button>
        ))}
        <label className="flex items-center gap-1.5 text-xs font-medium">
          <input type="checkbox" checked={onlyCounted} onChange={(e) => setOnlyCounted(e.target.checked)} /> Only worked overtime
        </label>
        <span className="ml-auto text-xs text-muted-foreground">{shiftName} · {fmtDate(from)} – {fmtDate(to)}</span>
      </div>

      {!people.length ? (
        <EmptyState icon={Timer} title="No overtime in this period"
          description="Overtime shifts come from OT days in the Shift Roster Plan; extra time from check-outs later than the planned shift." />
      ) : (
        <Card className="overflow-hidden p-0">
          <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 border-b bg-muted/40 px-4 py-2 text-xs font-semibold text-muted-foreground sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_repeat(4,5.5rem)_6.5rem]">
            <span>Driver</span>
            <span className="hidden sm:block">Overtime</span>
            <span className="hidden text-right sm:block">OT shifts</span>
            <span className="hidden text-right sm:block">Days off</span>
            <span className="hidden text-right sm:block">Extra time</span>
            <span className="hidden text-right sm:block">Planned</span>
            <span className="text-right">Total</span>
          </div>
          {people.map((p) => (
            <div key={p.id} className="border-b last:border-b-0">
              <button onClick={() => setOpen(open === p.id ? null : p.id)}
                className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 py-2.5 text-left text-sm hover:bg-muted/40 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_repeat(4,5.5rem)_6.5rem]">
                <span className="flex min-w-0 items-center gap-2.5">
                  <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition", open === p.id && "rotate-180")} />
                  <UserAvatar name={p.name} />
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{p.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">{p.ldap || "—"} · {p.role}</span>
                  </span>
                </span>
                <span className="hidden h-2 overflow-hidden rounded-full bg-muted sm:block">
                  <span className="block h-full rounded-full bg-primary" style={{ width: `${(p.minutes / maxMin) * 100}%` }} />
                </span>
                <span className="hidden text-right tabular-nums sm:block">{p.worked}{p.missed ? <span className="text-red-600"> ({p.missed} missed)</span> : null}</span>
                <span className="hidden text-right tabular-nums sm:block">{p.dayOff || "—"}</span>
                <span className="hidden text-right tabular-nums sm:block">{p.extra || "—"}</span>
                <span className="hidden text-right tabular-nums text-muted-foreground sm:block">{p.planned || "—"}</span>
                <span className="text-right font-semibold tabular-nums">{hhmm(p.minutes)}</span>
              </button>
              {open === p.id ? (
                <div className="overflow-x-auto bg-muted/20 px-4 pb-3">
                  <table className="w-full min-w-[760px] text-xs">
                    <thead className="text-left text-muted-foreground">
                      <tr><th className="py-1.5 font-semibold">Day</th><th className="font-semibold">Shift</th><th className="font-semibold">Type</th><th className="font-semibold">Status</th><th className="font-semibold">In → Out</th><th className="text-right font-semibold">Shift length</th><th className="text-right font-semibold">Worked</th><th className="text-right font-semibold">Overtime</th><th className="pl-3 font-semibold">Basis</th></tr>
                    </thead>
                    <tbody>
                      {p.rows.map((r) => (
                        <tr key={r.date + r.type} className="border-t">
                          <td className="py-1.5 font-medium">{fmtDate(r.date)}</td>
                          <td className="tabular-nums">{r.shift || "—"}</td>
                          <td><Badge variant={r.type === "Extra time" ? "secondary" : "default"} className="text-[10px]">{r.type}</Badge></td>
                          <td><span className={cn("rounded px-1.5 py-0.5 text-[10px] font-semibold", STATUS_TONE[r.status] ?? "bg-muted")}>{r.status}</span></td>
                          <td className="tabular-nums">{r.checkIn ? `${r.checkIn} → ${r.checkOut ?? "…"}` : "—"}</td>
                          <td className="text-right tabular-nums text-muted-foreground">{r.plannedMinutes != null ? hhmm(r.plannedMinutes) : "—"}</td>
                          <td className="text-right tabular-nums">{r.actualMinutes != null ? hhmm(r.actualMinutes) : "—"}</td>
                          <td className="text-right font-semibold tabular-nums">{r.overtimeMinutes ? hhmm(r.overtimeMinutes) : "—"}</td>
                          <td className="pl-3 text-muted-foreground">{r.basis}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </div>
          ))}
        </Card>
      )}
      <p className="text-xs text-muted-foreground">
        <b>Overtime shift</b> = a day marked OT in the Shift Roster Plan. <b>Day-off work</b> = worked on a scheduled day off or holiday.
        For both, the shift&apos;s working hours are overtime — the 1 h meal break is not counted (9 h shift = 8 h overtime): check-in → check-out
        minus the meal break, or the planned shift length minus the meal break if there&apos;s no check-out;
        counted once the person is marked present, late or half day. <b>Extra time</b> = on a normal shift, only the time beyond the
        planned shift length (e.g. 9 h shift, 11 h worked → 2 h), when it&apos;s 15 min or more. Approved and pending marks are both included.
      </p>
    </div>
  );
}
