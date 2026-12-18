"use client";

import type { LucideIcon } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { NumberTicker } from "@/components/ui/number-ticker";
import { cn } from "@/lib/utils";
import { InfoHint } from "@/components/shared/info-hint";

interface StatCardProps {
  label: string;
  /** A number animates up on mount; a preformatted string ("94%", "8.5h")
   *  renders as-is — the ticker can only count numbers. */
  value: number | string;
  icon: LucideIcon;
  hint?: string;
  tone?: "default" | "success" | "warning" | "danger";
  onClick?: () => void;
  /** Where the number comes from — the ⓘ beside the label. */
  info?: React.ReactNode;
}

const TONES = {
  default: "text-primary bg-primary/10",
  success: "text-emerald-600 bg-emerald-500/10 dark:text-emerald-400",
  warning: "text-amber-600 bg-amber-500/10 dark:text-amber-400",
  danger: "text-red-600 bg-red-500/10 dark:text-red-400",
};

export function StatCard({ label, value, icon: Icon, hint, tone = "default", onClick, info }: StatCardProps) {
  return (
    <Card
      className={cn("hover-lift py-4", onClick && "cursor-pointer")}
      onClick={onClick}
      role={onClick ? "button" : undefined}
    >
      <CardContent className="flex items-center gap-3 px-4">
        <div className={cn("flex size-10 shrink-0 items-center justify-center rounded-xl", TONES[tone])}>
          <Icon className="size-5" />
        </div>
        <div className="min-w-0">
          <div className="text-2xl font-bold leading-tight tabular-nums">
            {typeof value === "string" ? value : value === 0 ? "0" : <NumberTicker value={value} />}
          </div>
          <div className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
            <span className="truncate">{label}</span>
            {info ? <InfoHint title={label}>{info}</InfoHint> : null}
          </div>
          {hint ? <div className="truncate text-[11px] text-muted-foreground/70">{hint}</div> : null}
        </div>
      </CardContent>
    </Card>
  );
}
