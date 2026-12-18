"use client";

import { cn } from "@/lib/utils";

/** Renders a validated chart spec from the AI analyst.
 *
 *  This component is the reason the assistant cannot break the page: it never
 *  evaluates anything the model produced, it only reads numbers out of an
 *  already-validated object. Bad input degrades to a table or to nothing —
 *  never to a runtime error. */

export interface ChartSpec {
  type: "bar" | "line" | "donut" | "table";
  title: string;
  xLabel?: string;
  yLabel?: string;
  series: string[];
  rows: { label: string; values: number[] }[];
  note?: string;
}

// Validated categorical theme, fixed order — identity, never status.
const SERIES = ["#2a78d6", "#eb6834", "#1baf7a", "#eda100"];

const fmt = (n: number) =>
  Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);

function Legend({ series }: { series: string[] }) {
  if (series.length < 2) return null;
  return (
    <div className="mb-2 flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
      {series.map((s, i) => (
        <span key={s} className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm" style={{ background: SERIES[i % SERIES.length] }} />
          {s}
        </span>
      ))}
    </div>
  );
}

function BarChart({ spec }: { spec: ChartSpec }) {
  const max = Math.max(1, ...spec.rows.flatMap((r) => r.values.map((v) => Math.abs(v))));
  return (
    <div className="space-y-1.5">
      {spec.rows.map((r) => (
        <div key={r.label} className="grid grid-cols-[minmax(70px,150px)_1fr] items-center gap-2">
          <span className="truncate text-[11px] text-muted-foreground" title={r.label}>{r.label}</span>
          <div className="space-y-0.5">
            {r.values.map((v, i) => (
              <div key={i} className="flex items-center gap-1.5">
                <div
                  className="h-3.5 rounded-r-[3px] transition-[width]"
                  style={{
                    width: `${Math.max(1, (Math.abs(v) / max) * 100)}%`,
                    background: SERIES[i % SERIES.length],
                  }}
                />
                <span className="shrink-0 text-[11px] font-semibold tabular-nums">{fmt(v)}</span>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function LineChart({ spec }: { spec: ChartSpec }) {
  const W = 640, H = 160, PAD = 6;
  const all = spec.rows.flatMap((r) => r.values);
  const max = Math.max(...all, 0);
  const min = Math.min(...all, 0);
  const span = max - min || 1;
  const x = (i: number) => (spec.rows.length === 1 ? W / 2 : PAD + (i / (spec.rows.length - 1)) * (W - PAD * 2));
  const y = (v: number) => H - PAD - ((v - min) / span) * (H - PAD * 2);

  return (
    <div className="overflow-x-auto">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-40 w-full min-w-[320px]" role="img" aria-label={spec.title}>
        {[0, 0.5, 1].map((f) => (
          <line key={f} x1={0} x2={W} y1={PAD + f * (H - PAD * 2)} y2={PAD + f * (H - PAD * 2)}
            className="stroke-border" strokeWidth={1} />
        ))}
        {spec.series.map((_, si) => (
          <polyline
            key={si}
            fill="none"
            stroke={SERIES[si % SERIES.length]}
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
            points={spec.rows.map((r, i) => `${x(i)},${y(r.values[si] ?? 0)}`).join(" ")}
          />
        ))}
        {spec.rows.map((r, i) =>
          spec.series.map((_, si) => (
            <circle key={`${i}_${si}`} cx={x(i)} cy={y(r.values[si] ?? 0)} r={2.5}
              fill={SERIES[si % SERIES.length]}>
              <title>{`${r.label}: ${fmt(r.values[si] ?? 0)}`}</title>
            </circle>
          ))
        )}
      </svg>
      <div className="flex justify-between text-[10px] text-muted-foreground">
        <span>{spec.rows[0]?.label}</span>
        <span>{spec.rows[spec.rows.length - 1]?.label}</span>
      </div>
    </div>
  );
}

function DonutChart({ spec }: { spec: ChartSpec }) {
  const values = spec.rows.map((r) => Math.max(0, r.values[0] ?? 0));
  const total = values.reduce((a, b) => a + b, 0);
  if (!total) return <p className="text-sm text-muted-foreground">Nothing to plot — every value is zero.</p>;
  const R = 52, C = 2 * Math.PI * R;
  // Offsets derived, never mutated during render.
  const offsets = values.map((_, i) => values.slice(0, i).reduce((a, b) => a + b, 0));

  return (
    <div className="flex flex-wrap items-center gap-5">
      <svg viewBox="0 0 130 130" className="size-32 shrink-0 -rotate-90" role="img" aria-label={spec.title}>
        {values.map((v, i) => (
          <circle key={i} cx={65} cy={65} r={R} fill="none" strokeWidth={16}
            stroke={SERIES[i % SERIES.length]}
            strokeDasharray={`${(v / total) * C} ${C}`}
            strokeDashoffset={-(offsets[i]! / total) * C}>
            <title>{`${spec.rows[i]!.label}: ${fmt(v)}`}</title>
          </circle>
        ))}
      </svg>
      <div className="min-w-0 flex-1 space-y-1">
        {spec.rows.map((r, i) => (
          <div key={r.label} className="flex items-center justify-between gap-3 text-xs">
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <span className="size-2.5 shrink-0 rounded-sm" style={{ background: SERIES[i % SERIES.length] }} />
              <span className="truncate">{r.label}</span>
            </span>
            <span className="shrink-0 tabular-nums">
              <b>{fmt(values[i]!)}</b>
              <span className="ml-1 text-muted-foreground">{Math.round((values[i]! / total) * 100)}%</span>
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function SpecTable({ spec }: { spec: ChartSpec }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b text-[11px] text-muted-foreground">
            <th className="py-1.5 text-left font-semibold">{spec.xLabel ?? ""}</th>
            {spec.series.map((s) => <th key={s} className="py-1.5 text-right font-semibold">{s}</th>)}
          </tr>
        </thead>
        <tbody>
          {spec.rows.map((r) => (
            <tr key={r.label} className="border-b last:border-0 hover:bg-muted/20">
              <td className="py-1.5 font-medium">{r.label}</td>
              {r.values.map((v, i) => (
                <td key={i} className="py-1.5 text-right tabular-nums">{fmt(v)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function SpecChart({ spec, className }: { spec: ChartSpec; className?: string }) {
  return (
    <div className={cn("rounded-lg border bg-card p-3", className)}>
      <div className="mb-2 text-xs font-bold">{spec.title}</div>
      {spec.type !== "table" ? <Legend series={spec.series} /> : null}
      {spec.type === "bar" ? <BarChart spec={spec} />
        : spec.type === "line" ? <LineChart spec={spec} />
        : spec.type === "donut" ? <DonutChart spec={spec} />
        : <SpecTable spec={spec} />}
      {spec.note ? <p className="pt-2 text-[11px] text-muted-foreground">{spec.note}</p> : null}
    </div>
  );
}
