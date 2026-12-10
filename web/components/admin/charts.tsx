"use client";

import { useState } from "react";
import { eatHour } from "@/lib/admin/format";

/** Validated categorical order (dataviz reference palette, light mode). Assigned in order, never cycled. */
export const SERIES = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"];
export const OTHER = "#9aa1b2";

/** Single-series line of votes per hour with a crosshair tooltip. */
export function VotesLine({ points }: { points: { hour_utc: string; votes: number }[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 820, H = 260, L = 48, R = 20, T = 20, B = 40;
  const max = Math.max(4, ...points.map((p) => p.votes));
  const step = Math.ceil(max / 4);
  const top = step * 4;
  const x = (i: number) => L + (i * (W - L - R)) / Math.max(1, points.length - 1);
  const y = (v: number) => T + (H - T - B) * (1 - v / top);
  const line = points.map((p, i) => `${x(i)},${y(p.votes)}`).join(" ");
  const labelEvery = Math.ceil(points.length / 8);
  const active = hover == null ? null : points[hover];

  return (
    <div className="relative w-full">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-64 w-full" role="img" aria-label={`Votes per hour over the last ${points.length} hours, peaking at ${max}.`}
        onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          const px = ((e.clientX - box.left) / box.width) * W;
          setHover(Math.max(0, Math.min(points.length - 1, Math.round(((px - L) / (W - L - R)) * (points.length - 1)))));
        }}>
        {[0, 1, 2, 3, 4].map((k) => (
          <g key={k}>
            <line x1={L} x2={W - R} y1={y(k * step)} y2={y(k * step)} stroke="#E2E5EE" strokeWidth={1} />
            <text x={L - 12} y={y(k * step) + 4} textAnchor="end" fill="#5E667D" fontSize={11}>{k * step}</text>
          </g>
        ))}
        {points.map((p, i) => i % labelEvery === 0 && <text key={p.hour_utc} x={x(i)} y={H - 14} textAnchor="middle" fill="#5E667D" fontSize={11}>{eatHour(p.hour_utc)}</text>)}
        {active && <line x1={x(hover!)} x2={x(hover!)} y1={T} y2={H - B} stroke="#CBD1E1" strokeWidth={1} />}
        <polyline fill="none" stroke={SERIES[0]} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" points={line} />
        {active && <circle cx={x(hover!)} cy={y(active.votes)} r={5} fill={SERIES[0]} stroke="#fff" strokeWidth={2} />}
      </svg>
      {active && (
        <div className="pointer-events-none absolute top-0 -translate-x-1/2 rounded-md border border-outline bg-surface-card px-3 py-2 text-body-sm shadow-lg" style={{ left: `${(x(hover!) / W) * 100}%` }}>
          <p className="text-muted-text">{eatHour(active.hour_utc)} EAT</p>
          <p className="text-label-md text-primary">{active.votes} vote{active.votes === 1 ? "" : "s"}</p>
        </div>
      )}
    </div>
  );
}

export type Slice = { label: string; value: number };

/** Donut for one category's share of votes; ≤ 7 named slices, the rest fold into "Other". */
export function Donut({ slices, title }: { slices: Slice[]; title: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const sorted = [...slices];
  const shown = sorted.length > 8 ? [...sorted.slice(0, 7), { label: "Other", value: sorted.slice(7).reduce((a, b) => a + b.value, 0) }] : sorted;
  const total = shown.reduce((a, b) => a + b.value, 0);
  const color = (i: number) => (shown[i].label === "Other" && sorted.length > 8 ? OTHER : SERIES[i]);
  let angle = -Math.PI / 2;
  const R = 70, r = 46, C = 80;
  const arcs = shown.map((s, i) => {
    const sweep = total ? (s.value / total) * Math.PI * 2 : 0;
    const a0 = angle, a1 = angle + sweep; angle = a1;
    const large = sweep > Math.PI ? 1 : 0;
    const p = (a: number, rad: number) => `${C + rad * Math.cos(a)},${C + rad * Math.sin(a)}`;
    const d = sweep >= Math.PI * 2 - 1e-6
      ? `M ${C} ${C - R} A ${R} ${R} 0 1 1 ${C - 0.01} ${C - R} L ${C - 0.01} ${C - r} A ${r} ${r} 0 1 0 ${C} ${C - r} Z`
      : `M ${p(a0, R)} A ${R} ${R} 0 ${large} 1 ${p(a1, R)} L ${p(a1, r)} A ${r} ${r} 0 ${large} 0 ${p(a0, r)} Z`;
    return { d, i, sweep };
  });
  return (
    <div className="flex flex-col items-center gap-5 xl:flex-row">
      <svg viewBox="0 0 160 160" className="h-40 w-40 shrink-0" role="img" aria-label={`${title}: share of votes`}>
        {total === 0 ? <circle cx={C} cy={C} r={(R + r) / 2} fill="none" stroke="#E8EBF2" strokeWidth={R - r} /> : arcs.filter((a) => a.sweep > 0).map((a) => (
          <path key={a.i} d={a.d} fill={color(a.i)} stroke="#fff" strokeWidth={2} opacity={hover == null || hover === a.i ? 1 : 0.45} onMouseEnter={() => setHover(a.i)} onMouseLeave={() => setHover(null)}>
            <title>{`${shown[a.i].label}: ${shown[a.i].value} votes`}</title>
          </path>
        ))}
        <text x={C} y={C - 2} textAnchor="middle" fontSize={20} fontWeight={700} fill="#2B3350">{total}</text>
        <text x={C} y={C + 16} textAnchor="middle" fontSize={11} fill="#5E667D">votes</text>
      </svg>
      <ul className="flex w-full min-w-0 flex-1 flex-col gap-1.5">
        {shown.map((s, i) => (
          <li key={s.label} className="flex items-center gap-2 text-body-sm" onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
            <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: color(i) }} />
            <span className="min-w-0 flex-1 truncate text-on-surface">{s.label}</span>
            <span className="tabular-nums text-muted-text">{s.value} · {total ? ((s.value / total) * 100).toFixed(1) : "0.0"}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Horizontal bars, one hue (magnitude), value labels in text ink. */
export function Bars({ slices }: { slices: Slice[] }) {
  const max = Math.max(1, ...slices.map((s) => s.value));
  return (
    <ul className="flex flex-col gap-2.5">
      {slices.map((s) => (
        <li key={s.label} className="grid grid-cols-[minmax(0,10rem)_1fr_auto] items-center gap-3 text-body-sm" title={`${s.label}: ${s.value} votes`}>
          <span className="truncate text-on-surface">{s.label}</span>
          <span className="h-4 rounded-r bg-surface-subtle"><span className="block h-full rounded-r" style={{ width: `${(s.value / max) * 100}%`, minWidth: s.value ? 4 : 0, background: SERIES[0] }} /></span>
          <span className="tabular-nums text-label-sm text-primary">{s.value}</span>
        </li>
      ))}
    </ul>
  );
}
