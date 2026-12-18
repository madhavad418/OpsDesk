"use client";

import type { LucideIcon } from "lucide-react";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { InfoHint } from "@/components/shared/info-hint";

export interface SummaryStat {
  label: string;
  value: number | string;
  icon?: LucideIcon;
  hint?: string;
  tone?: "default" | "success" | "warning" | "danger";
  /** Clicking a stat should narrow the page to exactly what it counts. */
  onClick?: () => void;
  active?: boolean;
  /** Where the figure comes from — an ⓘ beside it (never inside the button). */
  info?: React.ReactNode;
}

const TONE: Record<string, string> = {
  default: "text-foreground",
  success: "text-emerald-600 dark:text-emerald-400",
  warning: "text-[#b07800] dark:text-[#fab219]",
  danger: "text-[#d03b3b]",
};

/** A single row of figures that answers "what am I looking at?" before the
 *  user reads any table. Deliberately one compact card rather than a grid of
 *  big tiles: these sit above dense pages that already fill the screen. */
export function SummaryStrip({
  stats, className, note,
}: {
  stats: SummaryStat[];
  className?: string;
  note?: string;
}) {
  const shown = stats.filter((s) => s.value !== "" && s.value !== undefined);
  if (!shown.length) return null;
  return (
    <Card className={cn("mb-3 px-4 py-3", className)}>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        {shown.map((s) => {
          const Icon = s.icon;
          const Wrap = s.onClick ? "button" : "div";
          return (
            <span key={s.label} className="inline-flex items-center gap-1">
              <Wrap
                {...(s.onClick ? { onClick: s.onClick, type: "button" as const } : {})}
                title={s.hint}
                className={cn(
                  "flex items-center gap-2 rounded-md text-left",
                  s.onClick && "press-scale -mx-1.5 px-1.5 py-0.5 hover:bg-accent",
                  s.active && "bg-primary/10 ring-1 ring-primary/40"
                )}
              >
                {Icon ? <Icon className="size-4 shrink-0 text-muted-foreground" /> : null}
                <span>
                  <span className={cn("text-lg font-bold leading-none tabular-nums", TONE[s.tone ?? "default"])}>
                    {s.value}
                  </span>
                  <span className="ml-1.5 text-xs text-muted-foreground">{s.label}</span>
                  {s.hint ? <span className="block text-[11px] text-muted-foreground/80">{s.hint}</span> : null}
                </span>
              </Wrap>
              {s.info ? <InfoHint title={s.label}>{s.info}</InfoHint> : null}
            </span>
          );
        })}
      </div>
      {note ? <p className="mt-2 text-[11px] text-muted-foreground">{note}</p> : null}
    </Card>
  );
}
