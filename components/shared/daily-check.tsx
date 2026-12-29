"use client";

import { Zap } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

/** Marks an older entry copied from the previous Daily check app (no longer
 *  synced; attendance now comes from the driver login).
 *  `lines` shows everything else the team lead recorded that day (clock-in,
 *  Alertmeter photo/completion, breathalyzer, early/duplicate flags). */
export function AutoMark({ note, lines }: { note?: string; lines?: string[] }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-sky-100 px-1 py-px text-[10px] font-semibold text-sky-700 dark:bg-sky-950 dark:text-sky-300">
          <Zap className="size-2.5" /> Auto
        </span>
      </TooltipTrigger>
      <TooltipContent>
        <span className="block max-w-64">{note || "Copied from the previous Daily check app"}</span>
        {lines?.length ? (
          <span className="mt-1 block space-y-0.5 border-t border-border/50 pt-1 text-[11px] opacity-90">
            {lines.map((l) => <span key={l} className="block">{l}</span>)}
          </span>
        ) : null}
        <span className="mt-1 block opacity-80">From the previous Daily check app. Change it and save to override.</span>
      </TooltipContent>
    </Tooltip>
  );
}
