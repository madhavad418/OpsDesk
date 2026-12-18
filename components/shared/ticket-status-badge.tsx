import { Badge } from "@/components/ui/badge";
import { TICKET_STATUS_LABELS, type TicketStatus } from "@/lib/constants";
import { cn } from "@/lib/utils";

const STYLES: Record<TicketStatus, string> = {
  open: "border-sky-300 bg-sky-50 text-sky-700 dark:border-sky-800 dark:bg-sky-950 dark:text-sky-300",
  in_progress: "border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300",
  resolved: "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
};

export function TicketStatusBadge({ status }: { status: string }) {
  const s = status as TicketStatus;
  return (
    <Badge variant="outline" className={cn("shrink-0 text-[10px]", STYLES[s])}>
      {TICKET_STATUS_LABELS[s] ?? status}
    </Badge>
  );
}
