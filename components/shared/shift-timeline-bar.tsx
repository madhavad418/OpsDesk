"use client";

import { cn } from "@/lib/utils";

const STATUS_COLOR: Record<string, string> = {
  present: "bg-emerald-500",
  late: "bg-amber-500",
  half_day: "bg-sky-500",
  leave: "bg-violet-500",
  absent: "bg-red-400",
  unmarked: "bg-slate-400",
  week_off: "bg-slate-300",
};

/** One horizontal shift bar positioned on a shared 24h track — the "Gantt"
 *  visualization from the reference Daily Control mockup. `trackStart`/
 *  `trackEnd` define the visible window (hours) shared across all rows so
 *  bars line up into columns. */
export function ShiftTimelineBar({
  startHour, endHour, status, trackStart, trackEnd,
}: {
  startHour: number | null;
  endHour: number | null;
  status: string;
  trackStart: number;
  trackEnd: number;
}) {
  const span = trackEnd - trackStart;
  if (startHour === null || endHour === null || span <= 0) {
    return <div className="h-6 w-full rounded bg-muted/40" />;
  }
  const left = Math.max(0, ((startHour - trackStart) / span) * 100);
  const right = Math.max(0, ((trackEnd - endHour) / span) * 100);
  const width = Math.max(2, 100 - left - right);

  return (
    <div className="relative h-6 w-full rounded bg-muted/30">
      <div
        className={cn("absolute inset-y-0 rounded", STATUS_COLOR[status] ?? "bg-slate-400")}
        style={{ left: `${left}%`, width: `${width}%` }}
        title={`${startHour.toFixed(1)}h–${endHour.toFixed(1)}h`}
      />
    </div>
  );
}

/** Hour-tick header row shared above a stack of ShiftTimelineBar rows. */
export function TimelineHeader({ trackStart, trackEnd }: { trackStart: number; trackEnd: number }) {
  // Cap at ~6 labels regardless of span so ticks never crowd into each
  // other — a 4-6h step reads cleanly at the column widths this renders in.
  const span = trackEnd - trackStart;
  const step = span > 18 ? 6 : span > 10 ? 4 : 2;
  const ticks = [];
  for (let h = Math.ceil(trackStart / step) * step; h <= trackEnd; h += step) ticks.push(h);
  return (
    <div className="relative h-4 w-full text-[10px] text-muted-foreground">
      {ticks.map((h) => (
        <span
          key={h}
          className="absolute -translate-x-1/2"
          style={{ left: `${((h - trackStart) / (trackEnd - trackStart)) * 100}%` }}
        >
          {String(h % 24).padStart(2, "0")}:00
        </span>
      ))}
    </div>
  );
}
