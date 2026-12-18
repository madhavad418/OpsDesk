"use client";

/** Donut — part-to-whole for a handful of categories. Inline SVG, no chart
 *  library: each slice is a stroked arc offset around the circle, with a 2px
 *  gap so touching slices stay separable. Identity must never rest on colour
 *  alone, so callers pair this with a legend carrying label + number. */
export function Donut({
  slices, total, centerValue, centerLabel, size = 148,
}: {
  slices: { key: string; label: string; value: number; className: string }[];
  total: number;
  centerValue: string;
  centerLabel: string;
  size?: number;
}) {
  const stroke = 20;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const GAP = 2; // px of surface between slices
  const drawn = slices.filter((s) => s.value > 0);
  // Each slice starts where the previous ones ended — the running sum is
  // derived, never accumulated in a mutable local during render.
  const arcs = drawn.map((s, i) => ({
    ...s,
    len: total ? (s.value / total) * c : 0,
    offset: total ? (drawn.slice(0, i).reduce((sum, p) => sum + p.value, 0) / total) * c : 0,
  }));

  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img"
      aria-label={`${centerLabel}: ${centerValue}`}>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} className="stroke-muted" />
      {arcs.map((s) => {
        const dash = Math.max(0, s.len - (arcs.length > 1 ? GAP : 0));
        return (
          <circle key={s.key} cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke}
            className={s.className} strokeDasharray={`${dash} ${c - dash}`} strokeDashoffset={-s.offset}
            transform={`rotate(-90 ${size / 2} ${size / 2})`}>
            <title>{`${s.label}: ${s.value}${total ? ` (${Math.round((s.value / total) * 100)}%)` : ""}`}</title>
          </circle>
        );
      })}
      <text x="50%" y="47%" textAnchor="middle" dominantBaseline="middle"
        className="fill-foreground text-[22px] font-bold">{centerValue}</text>
      <text x="50%" y="63%" textAnchor="middle" dominantBaseline="middle"
        className="fill-muted-foreground text-[10px]">{centerLabel}</text>
    </svg>
  );
}
