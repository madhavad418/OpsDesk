"use client";

/** Horizontal bar breakdown — direct-labeled categories (no legend needed,
 *  each bar names itself), rounded data-ends, value shown at the bar end.
 *  Pass explicit `color` per row: status colors for state data (valid/
 *  overdue/…), categorical slots for identity data (role/type/…). */
export function BarBreakdown({
  rows, height = 26,
}: {
  rows: { label: string; value: number; color: string }[];
  height?: number;
}) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <div className="space-y-2.5">
      {rows.map((r) => (
        <div key={r.label} className="flex items-center gap-3">
          <span className="w-32 shrink-0 truncate text-xs font-medium text-muted-foreground" title={r.label}>
            {r.label}
          </span>
          <div className="relative flex-1 rounded-full bg-muted/40" style={{ height }}>
            <div
              className="flex items-center rounded-full px-2 transition-all"
              style={{
                width: `${Math.max((r.value / max) * 100, r.value > 0 ? 6 : 0)}%`,
                height,
                backgroundColor: r.color,
              }}
            >
              {r.value > 0 && (r.value / max) * 100 > 14 ? (
                <span className="text-[11px] font-bold tabular-nums text-white">{r.value}</span>
              ) : null}
            </div>
            {(r.value / max) * 100 <= 14 ? (
              <span className="absolute left-[calc(6%+6px)] top-1/2 -translate-y-1/2 text-[11px] font-bold tabular-nums"
                style={{ color: r.value > 0 ? r.color : "var(--muted-foreground)" }}>
                {r.value}
              </span>
            ) : null}
          </div>
        </div>
      ))}
    </div>
  );
}
