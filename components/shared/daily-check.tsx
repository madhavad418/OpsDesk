"use client";

import { useEffect, useRef } from "react";
import { Zap } from "lucide-react";
import { apiSend } from "@/hooks/use-api";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

/** Pulls attendance from Daily check in the background when a page opens.
 *  The server ignores it when auto attendance is off or ran in the last 10 minutes. */
export function useDailyCheckPull(slug: string, onChange: () => void) {
  const changed = useRef(onChange);
  useEffect(() => { changed.current = onChange; });
  useEffect(() => {
    apiSend(`/api/projects/${slug}/attendance-sync`, "POST", { auto: true })
      .then((r) => { if (r.written || r.ldapsFilled) changed.current(); })
      .catch(() => { /* Settings shows sync errors */ });
  }, [slug]);
}

/** Marks an attendance entry that was filled automatically from Daily check.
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
        <span className="block max-w-64">{note || "Filled automatically from Daily check"}</span>
        {lines?.length ? (
          <span className="mt-1 block space-y-0.5 border-t border-border/50 pt-1 text-[11px] opacity-90">
            {lines.map((l) => <span key={l} className="block">{l}</span>)}
          </span>
        ) : null}
        <span className="mt-1 block opacity-80">Change it and save to override; the sync won&apos;t touch it after that.</span>
      </TooltipContent>
    </Tooltip>
  );
}
