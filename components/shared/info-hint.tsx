"use client";

import type { ReactNode } from "react";
import { Info } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

/** The ⓘ next to a number: what it counts, how it is worked out and what to
 *  do about it. A popover rather than a tooltip so it also works on touch,
 *  and it swallows the click so it never triggers the card underneath. */
export function InfoHint({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`What does “${title}” mean?`}
          onClick={(e) => e.stopPropagation()}
          className={cn(
            "press-scale relative inline-flex size-4 shrink-0 items-center justify-center rounded-full text-muted-foreground/60 after:absolute after:-inset-2 after:content-[''] transition-colors hover:bg-accent hover:text-foreground",
            className
          )}
        >
          <Info className="size-3.5" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 gap-1.5 text-xs" onClick={(e) => e.stopPropagation()}>
        <div className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">{title}</div>
        <div className="space-y-1.5 leading-relaxed text-foreground/90">{children}</div>
      </PopoverContent>
    </Popover>
  );
}
