import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { cn } from "@/lib/utils";
import type { PortalCheck } from "@/lib/portal-check";

const TONE = {
  ok: "text-muted-foreground",
  warn: "text-amber-700 dark:text-amber-400",
  bad: "font-semibold text-destructive",
} as const;

/** A driver's portal day in one line: check-in, Alertmeter, breathalyzer,
 *  check-out, then what is missing. Shown on Attendance and Approvals. */
export function PortalCheckLine({ check, className }: { check: PortalCheck; className?: string }) {
  return (
    <div className={cn("flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] leading-snug", className)}>
      {check.items.map((i, n) => (
        <span key={i.label} className={TONE[i.tone]}>
          {n ? <span className="mr-1.5 text-muted-foreground/50">·</span> : null}
          {i.text}
        </span>
      ))}
      {check.missing.length ? (
        <span className="inline-flex items-center gap-0.5 rounded bg-destructive/10 px-1 font-semibold text-destructive">
          <AlertTriangle className="size-3" /> Missing: {check.missing.join(", ")}
        </span>
      ) : (
        <span className="inline-flex items-center gap-0.5 rounded bg-emerald-500/10 px-1 font-medium text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 className="size-3" /> All checks done
        </span>
      )}
    </div>
  );
}
