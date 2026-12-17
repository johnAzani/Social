"use client";

/**
 * Shared building blocks for the admin screens (Overview tab, Console tab and
 * the campaign drill-down). Extracted so every admin surface reads identically:
 * same card chrome, same money/percent formatting, same hand-rolled SVG charts
 * (no chart dependency — the bundle stays lean).
 */
import React from "react";

export const usd = (cents: unknown) => `$${(Number(cents || 0) / 100).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
export const compact = (v: unknown) => Number(v || 0).toLocaleString();
export const pct1 = (v: unknown) => `${Number(v || 0).toFixed(1)}%`;
export const hours = (v: unknown) => {
  const h = Number(v || 0);
  if (h <= 0) return "—";
  return h >= 48 ? `${(h / 24).toFixed(1)}d` : `${h.toFixed(1)}h`;
};
export const ago = (ts: unknown) => {
  const t = Number(ts || 0);
  if (!t) return "never";
  const mins = Math.round((Date.now() - t) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  if (mins < 1440) return `${Math.round(mins / 60)}h ago`;
  return `${Math.round(mins / 1440)}d ago`;
};
export const stamp = (ts: unknown) => {
  const t = Number(ts || 0);
  if (!t) return "—";
  try {
    return new Date(t).toISOString().slice(0, 16).replace("T", " ");
  } catch {
    return "—";
  }
};

export const CARD = "rounded-2xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950";
export const SUBTLE = "text-zinc-500 dark:text-zinc-400";

export function Delta({ value, invert = false }: { value: number; invert?: boolean }) {
  const v = Number(value || 0);
  if (!Number.isFinite(v) || Math.abs(v) < 0.05) return <span className={`text-[10px] ${SUBTLE}`}>flat</span>;
  const up = v > 0;
  const good = invert ? !up : up;
  return (
    <span className={`text-[10px] font-bold ${good ? "text-emerald-500" : "text-rose-500"}`}>
      {up ? "▲" : "▼"} {Math.abs(v).toFixed(1)}%
    </span>
  );
}

export function Kpi({
  label,
  value,
  hint,
  delta,
  invert,
  tone = "default",
}: {
  label: string;
  value: string;
  hint?: string;
  delta?: number;
  invert?: boolean;
  tone?: "default" | "good" | "warn" | "bad";
}) {
  const toneCls =
    tone === "good" ? "text-emerald-500" : tone === "warn" ? "text-amber-500" : tone === "bad" ? "text-rose-500" : "text-zinc-900 dark:text-zinc-100";
  return (
    <div className="rounded-xl border border-zinc-200/80 bg-zinc-50/60 p-2.5 dark:border-zinc-800/80 dark:bg-zinc-900/40">
      <div className={`text-[10px] uppercase tracking-wide ${SUBTLE}`}>{label}</div>
      <div className="flex items-baseline gap-1.5">
        <span className={`text-lg font-black tabular-nums leading-tight ${toneCls}`}>{value}</span>
        {delta !== undefined && <Delta value={delta} invert={invert} />}
      </div>
      {hint && <div className={`text-[10px] ${SUBTLE} truncate`}>{hint}</div>}
    </div>
  );
}

export function Section({ title, right, children }: { title: string; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className={`${CARD} p-3.5 space-y-2.5`}>
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h3 className="text-xs font-black uppercase tracking-wide text-emerald-500 dark:text-emerald-400">{title}</h3>
        {right}
      </div>
      {children}
    </section>
  );
}

/** Minimal SVG line chart. */
export function LineChart({ series, labels, height = 64, color = "#10b981" }: { series: number[]; labels: string[]; height?: number; color?: string }) {
  const w = 300;
  const max = Math.max(1, ...series);
  const pts = series.map((v, i) => {
    const x = series.length > 1 ? (i / (series.length - 1)) * w : 0;
    const y = height - (v / max) * (height - 6) - 3;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const area = `0,${height} ${pts.join(" ")} ${w},${height}`;
  return (
    <div>
      <svg viewBox={`0 0 ${w} ${height}`} className="w-full" style={{ height }} preserveAspectRatio="none" role="img">
        <polygon points={area} fill={color} opacity={0.12} />
        <polyline points={pts.join(" ")} fill="none" stroke={color} strokeWidth={1.8} vectorEffect="non-scaling-stroke" />
      </svg>
      <div className={`flex justify-between text-[9px] ${SUBTLE} tabular-nums`}>
        <span>{labels[0] || ""}</span>
        <span>peak {compact(max)}</span>
        <span>{labels[labels.length - 1] || ""}</span>
      </div>
    </div>
  );
}

/** Minimal SVG bar chart. */
export function BarChart({ series, labels, height = 64, color = "#f59e0b" }: { series: number[]; labels: string[]; height?: number; color?: string }) {
  const max = Math.max(1, ...series);
  const bw = 300 / Math.max(1, series.length);
  return (
    <div>
      <svg viewBox={`0 0 300 ${height}`} className="w-full" style={{ height }} preserveAspectRatio="none" role="img">
        {series.map((v, i) => {
          const h = (v / max) * (height - 4);
          return <rect key={i} x={i * bw + 0.6} y={height - h} width={Math.max(0.8, bw - 1.2)} height={Math.max(v > 0 ? 1 : 0, h)} fill={color} opacity={v > 0 ? 0.85 : 0.15} rx={0.6} />;
        })}
      </svg>
      <div className={`flex justify-between text-[9px] ${SUBTLE} tabular-nums`}>
        <span>{labels[0] || ""}</span>
        <span>peak {compact(max)}</span>
        <span>{labels[labels.length - 1] || ""}</span>
      </div>
    </div>
  );
}

/** Horizontal share bar for a breakdown (audience bands, variant split, placements). */
export function ShareBar({ label, value, total, note }: { label: string; value: number; total: number; note?: string }) {
  const share = total > 0 ? (value / total) * 100 : 0;
  return (
    <div className="space-y-0.5">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[11px] font-bold truncate">{label}</span>
        <span className={`text-[10px] ${SUBTLE} tabular-nums shrink-0`}>
          {compact(value)} · {share.toFixed(0)}%{note ? ` · ${note}` : ""}
        </span>
      </div>
      <div className="h-1.5 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
        <div className="h-full rounded-full bg-emerald-500" style={{ width: `${Math.min(100, share)}%` }} />
      </div>
    </div>
  );
}

/** One labelled count list — the telemetry mixes beside Top countries. */
export function MixList({
  title,
  rows,
  empty,
  subtle,
}: {
  title: string;
  rows: Array<{ label: string; users: number }>;
  empty: string;
  subtle: string;
}) {
  return (
    <div>
      <div className={`text-[10px] font-bold uppercase ${subtle}`}>{title}</div>
      <div className="space-y-1 pt-1">
        {rows.map((r) => (
          <div key={r.label} className="flex items-center justify-between text-[11px]">
            <span className="font-semibold truncate pr-2">{r.label}</span>
            <span className={subtle}>{compact(r.users)}</span>
          </div>
        ))}
        {rows.length === 0 && <p className={`text-[11px] ${subtle}`}>{empty}</p>}
      </div>
    </div>
  );
}
