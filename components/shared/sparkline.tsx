"use client";

/** Tiny dependency-free attendance sparkline (area chart). */
export function Sparkline({
  points,
  width = 240,
  height = 56,
  className,
}: {
  points: { label: string; value: number; max: number }[];
  width?: number;
  height?: number;
  className?: string;
}) {
  if (!points.length) return null;
  const pad = 4;
  const w = width - pad * 2;
  const h = height - pad * 2;
  const step = points.length > 1 ? w / (points.length - 1) : 0;
  const y = (p: { value: number; max: number }) =>
    pad + h - (p.max > 0 ? (p.value / p.max) * h : 0);
  const coords = points.map((p, i) => [pad + i * step, y(p)] as const);
  const line = coords.map(([x, yy], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${yy.toFixed(1)}`).join(" ");
  const area = `${line} L${(pad + (points.length - 1) * step).toFixed(1)},${height - pad} L${pad},${height - pad} Z`;
  const last = coords[coords.length - 1];

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className={className}
      role="img"
      aria-label="Attendance trend"
      preserveAspectRatio="none"
    >
      <defs>
        <linearGradient id="sparkfill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--chart-1)" stopOpacity="0.35" />
          <stop offset="100%" stopColor="var(--chart-1)" stopOpacity="0.02" />
        </linearGradient>
      </defs>
      <path d={area} fill="url(#sparkfill)" />
      <path d={line} fill="none" stroke="var(--chart-1)" strokeWidth="2" strokeLinecap="round" />
      {last ? <circle cx={last[0]} cy={last[1]} r="3" fill="var(--chart-1)" /> : null}
    </svg>
  );
}
