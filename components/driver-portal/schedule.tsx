"use client";

import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import { useApi } from "@/hooks/use-api";
import {
  type Ctx, type PortalDay, type MonthDay, card, eyebrow, longDate, rangeDate, weekday, span,
  dayTint, dayCode, dayLabel, CODE_TINT,
} from "./shared";

const WORKED = new Set(["present", "late", "half_day"]);

export function ScheduleView({ ctx }: { ctx: Ctx }) {
  const { weeks, templates } = ctx.data.portal;
  const today = ctx.data.date;
  const [picked, setPicked] = useState(today);
  const day = weeks.find((d) => d.date === picked);
  const changed = new Set(ctx.data.portal.changes.map((c) => c.date));
  const rows = useMemo(() => Array.from({ length: Math.ceil(weeks.length / 7) }, (_, i) => weeks.slice(i * 7, i * 7 + 7)), [weeks]);

  return (
    <div className="space-y-4">
      <section className={card}>
        <h2 className="text-xl font-bold">Your schedule</h2>
        <p className="text-sm text-muted-foreground">Only you can see it. Tap a day to see it in full.</p>
        <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1.5 text-xs">
          {templates.map((t, i) => (
            <span key={t} className="flex items-center gap-1.5">
              <span className={`size-3 rounded ${CODE_TINT[i % CODE_TINT.length]}`} />S{i + 1} {t.replace(/:00/g, "").replace("-", "–")}
            </span>
          ))}
          <span className="flex items-center gap-1.5"><span className="size-3 rounded bg-green-700" />VAC / leave</span>
          <span className="flex items-center gap-1.5"><span className="size-3 rounded bg-amber-200" />Public holiday</span>
          <span className="flex items-center gap-1.5"><span className="size-3 rounded border" />Day off</span>
        </div>

        {day ? (
          <div className="mt-4 rounded-xl border bg-muted/30 p-3">
            <div className={eyebrow}>{longDate(day.date)}{day.date === today ? " · Today" : ""}</div>
            <div className="mt-0.5 text-lg font-bold">{dayLabel(day)}</div>
            {changed.has(day.date) ? <div className="text-xs font-semibold text-amber-700 dark:text-amber-400">● Changed — see the Today tab</div> : null}
            {day.holiday ? <div className="text-sm text-amber-700 dark:text-amber-400">🎉 {day.holiday}</div> : null}
            {day.kind === "work" && day.date >= today ? (
              <div className="mt-1 text-xs text-muted-foreground">{day.confirmed ? "✅ You confirmed this shift" : "Not confirmed yet"}</div>
            ) : null}
          </div>
        ) : null}

        <div className="mt-4 space-y-4">
          {rows.map((week) => {
            const holidays = week.filter((d) => d.holiday);
            return (
              <div key={week[0].date}>
                <div className="mb-1.5 text-sm font-semibold">{rangeDate(week[0].date)} – {rangeDate(week[week.length - 1].date)}</div>
                <div className="grid grid-cols-7 gap-1">
                  {week.map((d) => (
                    <button key={d.date} onClick={() => setPicked(d.date)} title={changed.has(d.date) ? "Changed" : undefined}
                      className={`relative flex flex-col items-center rounded-lg py-1.5 text-center transition ${dayTint(d, templates)} ${
                        d.date === picked ? "ring-2 ring-primary ring-offset-1 ring-offset-background" : ""} ${d.date < today ? "opacity-55" : ""}`}>
                      <span className="text-[10px] font-semibold uppercase">{weekday(d.date)}</span>
                      <span className="text-base font-bold leading-tight">{Number(d.date.slice(8))}</span>
                      <span className="text-[10px] font-semibold">{dayCode(d, templates)}{d.ot ? "+" : ""}</span>
                      {changed.has(d.date) ? <span className="absolute -right-0.5 -top-0.5 size-2.5 rounded-full bg-amber-500 ring-2 ring-background" /> : null}
                    </button>
                  ))}
                </div>
                {holidays.map((h) => (
                  <div key={h.date} className="mt-1 rounded-md bg-amber-50 px-2 py-1 text-xs text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
                    🎉 {weekday(h.date)} {Number(h.date.slice(8))} {rangeDate(h.date).split(" ")[1]}: {h.holiday}
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      </section>

      <MonthCalendar ctx={ctx} />

      <details className={card} open>
        <summary className="cursor-pointer text-lg font-bold">All days as a list</summary>
        <div className="mt-3 space-y-4">
          {rows.map((week) => (
            <div key={week[0].date}>
              <div className={eyebrow}>{rangeDate(week[0].date)} → {rangeDate(week[week.length - 1].date)}</div>
              <div className="mt-1.5 divide-y overflow-hidden rounded-xl border">
                {week.map((d) => <ListRow key={d.date} d={d} today={today} />)}
              </div>
            </div>
          ))}
        </div>
      </details>
    </div>
  );
}

function ListRow({ d, today }: { d: PortalDay; today: string }) {
  const isToday = d.date === today;
  return (
    <div className={`flex items-center gap-3 px-3 py-2.5 ${isToday ? "border-l-4 border-l-amber-400 bg-amber-50 dark:bg-amber-500/10" : ""}`}>
      <div className="w-14 shrink-0">
        <div className="text-sm font-bold">{weekday(d.date)}</div>
        <div className="text-xs text-muted-foreground">{Number(d.date.slice(8))} {rangeDate(d.date).split(" ")[1]}</div>
      </div>
      <div className="min-w-0 flex-1">
        <div className={`text-sm ${d.kind === "work" ? "font-semibold" : "text-muted-foreground"}`}>{dayLabel(d)}</div>
        {d.holiday ? <div className="text-xs text-amber-700 dark:text-amber-400">🎉 {d.holiday}</div> : null}
      </div>
      {isToday ? <span className="rounded bg-foreground px-1.5 py-0.5 text-[10px] font-bold text-background">Today</span> : null}
      {!isToday && d.kind === "work" && d.date > today && d.confirmed ? <span className="text-xs text-emerald-700">✅</span> : null}
    </div>
  );
}

function MonthCalendar({ ctx }: { ctx: Ctx }) {
  const today = ctx.data.date;
  const { templates } = ctx.data.portal;
  const [month, setMonth] = useState(today.slice(0, 7));
  const { data, loading } = useApi<{ days: MonthDay[] }>(
    `/api/projects/${ctx.slug}/daily?employee=${ctx.employeeId}&month=${month}`,
  );
  const step = (n: number) => {
    const d = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + n, 1));
    setMonth(d.toISOString().slice(0, 7));
  };
  const days = data?.days ?? [];
  const lead = days.length ? (new Date(days[0].date + "T00:00:00Z").getUTCDay() + 6) % 7 : 0;
  const worked = days.filter((d) => d.status && WORKED.has(d.status));
  const sum = {
    worked: worked.length,
    ot: worked.filter((d) => d.ot).length,
    planned: days.filter((d) => d.kind === "work" && d.date >= today && !d.status).length,
    off: days.filter((d) => d.kind === "off" || d.kind === "holiday").length,
    vacation: days.filter((d) => d.kind === "vacation").length,
  };
  const title = new Date(month + "-01T12:00:00Z").toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

  return (
    <details className={card} open>
      <summary className="cursor-pointer text-lg font-bold">📅 My calendar</summary>
      <div className="mt-3 flex items-center justify-between">
        <button onClick={() => step(-1)} className="flex size-9 items-center justify-center rounded-full border hover:bg-muted" aria-label="Previous month"><ChevronLeft className="size-4" /></button>
        <div className="font-bold">{title}</div>
        <button onClick={() => step(1)} className="flex size-9 items-center justify-center rounded-full border hover:bg-muted" aria-label="Next month"><ChevronRight className="size-4" /></button>
      </div>
      <div className="mt-2 grid grid-cols-7 gap-1 text-center text-[11px] font-semibold text-muted-foreground">
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((w) => <div key={w}>{w}</div>)}
      </div>
      {loading && !data ? (
        <div className="flex justify-center py-10"><Loader2 className="size-5 animate-spin text-muted-foreground" /></div>
      ) : (
        <div className="mt-1 grid grid-cols-7 gap-1">
          {Array.from({ length: lead }, (_, i) => <div key={"x" + i} />)}
          {days.map((d) => {
            const past = d.date < today;
            const mark = d.status === "absent" ? "✗" : d.status && WORKED.has(d.status) ? "✓" : past && d.kind === "work" ? "·" : "";
            const top = d.kind === "work" ? `${d.shift?.slice(0, 5) ?? ""}${d.ot ? " OT" : ""}`
              : d.kind === "off" ? "Off" : d.kind === "holiday" ? "F" : d.kind === "vacation" ? "VAC" : d.kind === "sick" ? "Sick" : "Leave";
            const tint = ["vacation", "sick", "leave"].includes(d.kind) ? "bg-green-100 text-green-900 dark:bg-green-500/15 dark:text-green-200"
              : d.ot || d.holiday ? "bg-amber-50 dark:bg-amber-500/10" : d.kind === "work" ? "bg-muted/60" : "";
            return (
              <div key={d.date} title={d.holiday}
                className={`rounded-lg border px-0.5 py-1.5 text-center ${tint} ${d.date === today ? "border-2 border-primary" : ""}`}>
                <div className="text-sm font-bold leading-tight">{Number(d.date.slice(8))}{d.holiday ? <span className="text-amber-600">★</span> : null}</div>
                <div className="truncate text-[10px] text-muted-foreground">{top}</div>
                <div className={`h-4 text-xs font-bold ${mark === "✗" ? "text-red-600" : "text-foreground"}`}>{mark}</div>
              </div>
            );
          })}
        </div>
      )}
      <div className="mt-3 rounded-lg border-l-4 border-amber-400 bg-amber-50 px-3 py-2 text-sm dark:bg-amber-500/10">
        ✓ Worked <b>{sum.worked}</b> (⏱ {sum.ot} overtime) · 📅 Planned <b>{sum.planned}</b> · Off <b>{sum.off}</b> · 🏖️ Vacation <b>{sum.vacation}</b>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        ✓ worked · ✗ absent · · no check-in · OT overtime · ★ public holiday · VAC vacation. Only you can see this calendar.
        {templates.length ? ` Shift codes: ${templates.map((t, i) => `S${i + 1} ${span(t)}`).join(", ")}.` : ""}
      </p>
    </details>
  );
}
