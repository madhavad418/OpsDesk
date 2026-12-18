"use client";

import { Loader2 } from "lucide-react";
import { useAnyFetching } from "@/hooks/use-api";
import { cn } from "@/lib/utils";

/** Small inline spinner with an optional label — for a panel or control whose
 *  data is reloading while the previous values stay on screen. */
export function Spinner({ label, className }: { label?: string; className?: string }) {
  return (
    <span role="status" aria-live="polite" className={cn("inline-flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground", className)}>
      <Loader2 className="size-3.5 animate-spin text-primary" aria-hidden />
      {label ? <span>{label}</span> : <span className="sr-only">Loading</span>}
    </span>
  );
}

/** App-wide loading signal: a thin animated bar across the top of the window
 *  plus a "Loading…" pill, shown while any page data is being fetched. Waits
 *  a beat before appearing so fast responses don't flash it. */
export function FetchProgress() {
  if (!useAnyFetching()) return null;
  // .fetch-progress fades in after a short delay (globals.css), so a fast
  // response never flashes it.
  return (
    <div className="fetch-progress">
      <div className="pointer-events-none fixed inset-x-0 top-0 z-[100] h-0.5 overflow-hidden bg-primary/15" aria-hidden>
        <div className="fetch-progress-bar h-full w-1/3 rounded-full bg-primary" />
      </div>
      <div className="pointer-events-none fixed bottom-4 right-4 z-[100] rounded-full border bg-card/95 px-3 py-1.5 shadow-md backdrop-blur">
        <Spinner label="Loading…" />
      </div>
    </div>
  );
}
