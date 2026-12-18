"use client";

import { Plane, AlertTriangle, CheckCircle2 } from "lucide-react";
import { useApi } from "@/hooks/use-api";
import { InfoHint } from "@/components/shared/info-hint";
import { cn } from "@/lib/utils";

interface Capacity {
  activeHeadcount: number;
  capPercent: number;
  cap: number;
  days: { date: string; onLeave: number }[];
}

/** How much of the roster is off today, against the cap the approver is
 *  warned about. The rule already existed at approval time — this puts the
 *  same number on the pages people actually watch, so a project drifting
 *  towards the cap is visible before someone hits it.
 *
 *  Status is never carried by colour alone: the bar ships with an icon and a
 *  sentence, so it reads the same in greyscale or with any colour vision. */
export function LeaveLoadBar({
  slug, date, className,
}: {
  slug: string;
  /** YYYY-MM-DD. Defaults to today. */
  date: string;
  className?: string;
}) {
  const { data } = useApi<Capacity>(`/api/projects/${slug}/leave/capacity?from=${date}&to=${date}`);
  if (!data || !data.activeHeadcount) return null;

  const onLeave = data.days[0]?.onLeave ?? 0;
  const pct = Math.round((onLeave / data.activeHeadcount) * 100);
  const capPct = data.capPercent;
  const over = pct > capPct;
  // "Close to the cap" gets its own state so the jump to red isn't a surprise.
  const near = !over && pct >= capPct * 0.75;

  const tone = over
    ? { bar: "bg-[#d03b3b]", text: "text-[#d03b3b]", ring: "border-[#d03b3b]/40 bg-[#d03b3b]/10", Icon: AlertTriangle }
    : near
      ? { bar: "bg-[#b07800] dark:bg-[#fab219]", text: "text-[#b07800] dark:text-[#fab219]", ring: "border-[#b07800]/40 bg-[#b07800]/10", Icon: AlertTriangle }
      : { bar: "bg-[#0ca30c]", text: "text-[#0ca30c]", ring: "border-transparent bg-transparent", Icon: CheckCircle2 };
  const { Icon } = tone;

  // The bar is scaled so the cap sits at 70% of the width — under-cap values
  // stay readable instead of hugging the left edge, and going over is visibly
  // past the marker rather than off the end.
  const scale = (v: number) => Math.min(100, (v / (capPct / 0.7)) * 100);

  return (
    <div className={cn("rounded-lg border px-3 py-2.5", tone.ring, className)}>
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <span className="flex items-center gap-1.5 text-xs">
          <Plane className="size-3.5 text-muted-foreground" />
          <b className={cn("tabular-nums", tone.text)}>{pct}%</b>
          <span className="text-muted-foreground">
            of the workforce on leave — {onLeave} of {data.activeHeadcount}
          </span>
          <InfoHint title="Leave load">
            <p>Approved leave today as a share of the active roster (week-offs excluded). The marker is the {capPct}% cap — approvals past it are warned, not blocked.</p>
          </InfoHint>
        </span>
        <span className={cn("flex items-center gap-1 text-[11px] font-semibold", tone.text)}>
          <Icon className="size-3.5" />
          {over
            ? `Over the ${capPct}% cap`
            : near
              ? `Close to the ${capPct}% cap`
              : `Within the ${capPct}% cap`}
          <InfoHint title="Cap status">
            <p><b>Within</b> &lt;{Math.round(capPct * 0.75)}%, <b>Close</b> {Math.round(capPct * 0.75)}–{capPct}%, <b>Over</b> &gt;{capPct}% on approved leave. Cap = {capPct}% of {data.activeHeadcount} active, rounded down = {data.cap} people.</p>
          </InfoHint>
        </span>
      </div>

      <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-muted">
        <div
          className={cn("h-full rounded-full transition-[width]", tone.bar)}
          style={{ width: `${scale(pct)}%` }}
        />
        {/* Cap marker — a line, not a colour change, so it survives greyscale. */}
        <div
          className="absolute inset-y-0 w-0.5 bg-foreground/70"
          style={{ left: `${scale(capPct)}%` }}
          title={`${capPct}% cap — ${data.cap} people`}
        />
      </div>

      <div className="mt-1 flex items-center justify-between text-[10px] text-muted-foreground">
        <span>0%</span>
        <span>
          cap {capPct}% ({data.cap} {data.cap === 1 ? "person" : "people"})
          {over ? ` · ${onLeave - data.cap} over` : ` · ${Math.max(0, data.cap - onLeave)} left`}
        </span>
      </div>
    </div>
  );
}
