"use client";

import { useState, useRef } from "react";
import { fmtDate } from "@/lib/format";

interface Point {
  date: string;
  value: number;
}

/** Single-series area/line trend with a hover crosshair + tooltip. Sequential
 *  blue hue (one series, so no legend — the card title names it), per the
 *  dataviz mark specs: 2px rounded line, gridlines recessive, ≥8px hit target. */
export function TrendAreaChart({
  points, height = 180, valueSuffix = "%", maxValue = 100,
}: {
  points: Point[];
  height?: number;
  valueSuffix?: string;
  maxValue?: number;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  if (!points.length) return null;

  const width = 600;
  const padL = 8, padR = 8, padT = 12, padB = 20;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;
  const step = points.length > 1 ? innerW / (points.length - 1) : 0;
  const x = (i: number) => padL + i * step;
  const y = (v: number) => padT + innerH - (Math.min(v, maxValue) / maxValue) * innerH;

  const linePath = points.map((p, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(" ");
  const areaPath = `${linePath} L${x(points.length - 1).toFixed(1)},${padT + innerH} L${x(0).toFixed(1)},${padT + innerH} Z`;

  function handleMove(e: React.MouseEvent<SVGSVGElement>) {
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * width;
    const i = Math.round((relX - padL) / (step || 1));
    setHover(Math.max(0, Math.min(points.length - 1, i)));
  }

  const gridLines = [0, 0.25, 0.5, 0.75, 1];

  return (
    <div className="relative">
      <svg
        ref={svgRef}
        viewBox={`0 0 ${width} ${height}`}
        className="w-full"
        preserveAspectRatio="none"
        role="img"
        aria-label="Trend chart"
        onMouseMove={handleMove}
        onMouseLeave={() => setHover(null)}
      >
        <defs>
          <linearGradient id="trend-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--chart-1)" stopOpacity="0.25" />
            <stop offset="100%" stopColor="var(--chart-1)" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {gridLines.map((g) => (
          <line key={g} x1={padL} x2={width - padR} y1={padT + innerH * g} y2={padT + innerH * g}
            stroke="var(--border)" strokeWidth="1" />
        ))}
        <path d={areaPath} fill="url(#trend-fill)" />
        <path d={linePath} fill="none" stroke="var(--chart-1)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        {hover !== null ? (
          <>
            <line x1={x(hover)} x2={x(hover)} y1={padT} y2={padT + innerH} stroke="var(--muted-foreground)" strokeWidth="1" strokeDasharray="3,3" />
            <circle cx={x(hover)} cy={y(points[hover]!.value)} r="4" fill="var(--chart-1)" stroke="var(--card)" strokeWidth="2" />
          </>
        ) : null}
      </svg>
      {hover !== null ? (
        <div
          className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full rounded-md border bg-popover px-2.5 py-1.5 text-xs shadow-md"
          style={{ left: `${(x(hover) / width) * 100}%`, top: `${(y(points[hover]!.value) / height) * 100}%` }}
        >
          <div className="font-semibold">{points[hover]!.value}{valueSuffix}</div>
          <div className="text-muted-foreground">{fmtDate(points[hover]!.date)}</div>
        </div>
      ) : null}
    </div>
  );
}
