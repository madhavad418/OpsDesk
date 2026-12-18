/** The client/partner lockup for the ops dashboard header: Waymo and the
 *  Spain program, with the shared safety tagline underneath. Sits in
 *  PageHeader's `brand` slot — see app/p/[slug]/analytics/page.tsx. */
export function OperationsBrand() {
  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex items-center gap-3">
        <img src="/waymo-mark.svg" alt="Waymo" className="h-6 w-auto" />
        <span className="h-5 w-px bg-border" aria-hidden />
        <span className="flex items-center gap-1.5">
          <img src="/spain-flag.png" alt="" className="h-4 w-6 shrink-0 rounded-[2px] object-cover shadow-sm ring-1 ring-black/10" />
          <span className="text-xs font-bold tracking-wide text-muted-foreground">SPAIN</span>
        </span>
      </div>
      <span className="text-[10px] font-medium tracking-wide text-muted-foreground">
        Safer Roads. Smarter Cities. Together.
      </span>
    </div>
  );
}
