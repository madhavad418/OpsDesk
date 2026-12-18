import { cn } from "@/lib/utils";
import { titleCase } from "@/lib/format";

const STYLES: Record<string, string> = {
  // attendance
  present: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300",
  absent: "bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300",
  late: "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300",
  half_day: "bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300",
  leave: "bg-violet-100 text-violet-800 dark:bg-violet-500/15 dark:text-violet-300",
  week_off: "bg-slate-100 text-slate-600 dark:bg-slate-500/15 dark:text-slate-300",
  unmarked: "bg-slate-100 text-slate-500 border border-dashed border-slate-300 dark:bg-transparent dark:text-slate-400 dark:border-slate-600",
  // compliance
  valid: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300",
  due_soon: "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300",
  overdue: "bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300",
  missing: "bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300",
  not_applicable: "bg-slate-100 text-slate-500 dark:bg-slate-500/15 dark:text-slate-400",
  // leave / documents / users / employees
  pending: "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300",
  approved: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300",
  rejected: "bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300",
  cancelled: "bg-slate-100 text-slate-600 dark:bg-slate-500/15 dark:text-slate-300",
  verified: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300",
  active: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300",
  pipeline: "bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300",
  inactive: "bg-slate-100 text-slate-600 dark:bg-slate-500/15 dark:text-slate-300",
  disabled: "bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300",
  pass: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300",
  fail: "bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300",
};

const LABELS: Record<string, string> = {
  due_soon: "Due soon",
  half_day: "Half day",
  week_off: "Week off",
  not_applicable: "N/A",
};

export function StatusBadge({ status, className }: { status: string; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap",
        STYLES[status] ?? "bg-slate-100 text-slate-600 dark:bg-slate-500/15 dark:text-slate-300",
        className
      )}
    >
      {LABELS[status] ?? titleCase(status)}
    </span>
  );
}
