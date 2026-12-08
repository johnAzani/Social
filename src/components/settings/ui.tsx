"use client";

/**
 * Settings primitives.
 *
 * Extracted so the settings screens share one typography, one surface and one set of
 * control behaviours instead of the four slightly different ones the old single column
 * had. Every control here is keyboard- and screen-reader-correct by default:
 *
 *  - `Switch` is a real `role="switch"` with `aria-checked`, a visible focus ring, and
 *    Space/Enter activation, because it is a `<button>`.
 *  - `Segmented` is a `radiogroup`; arrow keys move the choice.
 *  - `Row` is either a button (when `onClick`) or a plain container, so a list item that
 *    is not interactive is not announced as if it were.
 *  - `Section` gives a heading with an id and labels its list with it.
 */

import React, { useId, useRef } from "react";
import { ChevronRight } from "lucide-react";

export interface Tone {
  dark: boolean;
}

/* ── surfaces ─────────────────────────────────────────────────────────────── */

export const surfaces = (dark: boolean) => ({
  page: dark ? "bg-[#0b141a] text-[#e9edef]" : "bg-zinc-50 text-zinc-900",
  card: dark ? "bg-[#111b21] border-[#222e35]" : "bg-white border-zinc-200",
  inset: dark ? "bg-[#0b141a] border-[#222e35]" : "bg-zinc-50 border-zinc-200",
  hairline: dark ? "divide-[#222e35]" : "divide-zinc-200",
  text: dark ? "text-zinc-100" : "text-zinc-900",
  subtle: dark ? "text-zinc-400" : "text-zinc-500",
  faint: dark ? "text-zinc-500" : "text-zinc-500",
  hover: dark ? "hover:bg-[#202c33]" : "hover:bg-zinc-100",
  focus:
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70 focus-visible:ring-offset-0",
  input: dark
    ? "bg-[#0b141a] border-[#2a3942] text-zinc-100 placeholder-zinc-500 focus:border-emerald-500"
    : "bg-white border-zinc-300 text-zinc-900 placeholder-zinc-400 focus:border-emerald-500",
});

/* ── section shell ────────────────────────────────────────────────────────── */

export function Section({
  dark,
  title,
  description,
  children,
  id,
}: Tone & { title: string; description?: string; children: React.ReactNode; id?: string }) {
  const s = surfaces(dark);
  const autoId = useId();
  const headingId = id || autoId;
  return (
    <section className="space-y-2" aria-labelledby={headingId}>
      <header className="px-1">
        <h2 id={headingId} className={`text-[11px] font-bold uppercase tracking-[0.14em] ${s.subtle}`}>
          {title}
        </h2>
        {description ? <p className={`mt-0.5 text-[11px] leading-snug ${s.faint}`}>{description}</p> : null}
      </header>
      <div className={`rounded-2xl border overflow-hidden ${s.card}`}>{children}</div>
    </section>
  );
}

/* ── rows ─────────────────────────────────────────────────────────────────── */

export function Row({
  dark,
  icon,
  title,
  description,
  onClick,
  trailing,
  href,
  destructive,
  badge,
  disabled,
}: Tone & {
  icon?: React.ReactNode;
  title: string;
  description?: React.ReactNode;
  onClick?: () => void;
  trailing?: React.ReactNode;
  href?: string;
  destructive?: boolean;
  badge?: React.ReactNode;
  disabled?: boolean;
}) {
  const s = surfaces(dark);
  const body = (
    <>
      {icon ? (
        <span
          className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
            destructive
              ? "bg-rose-500/12 text-rose-400"
              : dark
                ? "bg-white/5 text-zinc-300"
                : "bg-zinc-100 text-zinc-600"
          }`}
        >
          {icon}
        </span>
      ) : null}
      <span className="min-w-0 flex-1">
        <span className={`flex items-center gap-2 text-[13px] font-semibold ${destructive ? "text-rose-400" : s.text}`}>
          <span className="truncate">{title}</span>
          {badge}
        </span>
        {description ? (
          <span className={`mt-0.5 block text-[11px] leading-snug ${s.subtle}`}>{description}</span>
        ) : null}
      </span>
      {trailing ? <span className="shrink-0 flex items-center gap-2">{trailing}</span> : null}
      {onClick || href ? <ChevronRight className={`w-4 h-4 shrink-0 ${s.faint}`} aria-hidden /> : null}
    </>
  );

  const cls = `w-full flex items-center gap-3 px-4 py-3 text-left transition ${
    onClick || href ? `${s.hover} ${s.focus} active:bg-black/5` : ""
  } ${disabled ? "opacity-50 pointer-events-none" : ""}`;

  if (href && !onClick) {
    return (
      <a href={href} className={cls}>
        {body}
      </a>
    );
  }
  if (onClick) {
    return (
      <button type="button" onClick={onClick} disabled={disabled} className={cls}>
        {body}
      </button>
    );
  }
  return <div className={cls}>{body}</div>;
}

/* ── switch ───────────────────────────────────────────────────────────────── */

export function Switch({
  checked,
  onChange,
  label,
  disabled,
  busy,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  /** Accessible name — the visible row title is a sibling, so this must be explicit. */
  label: string;
  disabled?: boolean;
  busy?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      aria-busy={busy || undefined}
      disabled={disabled || busy}
      onClick={() => onChange(!checked)}
      className={`relative w-11 h-6 rounded-full transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70 disabled:opacity-50 ${
        checked ? "bg-emerald-500" : "bg-zinc-400/50 dark:bg-zinc-600"
      }`}
    >
      <span
        aria-hidden
        className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow-sm transition-all ${
          checked ? "left-[22px]" : "left-0.5"
        } ${busy ? "animate-pulse" : ""}`}
      />
    </button>
  );
}

/* ── segmented control ────────────────────────────────────────────────────── */

export function Segmented<T extends string>({
  dark,
  value,
  options,
  onChange,
  label,
  size = "md",
}: Tone & {
  value: T;
  options: Array<{ value: T; label: string; hint?: string }>;
  onChange: (next: T) => void;
  label: string;
  size?: "sm" | "md";
}) {
  const s = surfaces(dark);
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const index = Math.max(0, options.findIndex((o) => o.value === value));

  const move = (delta: number) => {
    const next = (index + delta + options.length) % options.length;
    onChange(options[next].value);
    refs.current[next]?.focus();
  };

  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={`inline-grid grid-flow-col auto-cols-fr gap-0.5 rounded-xl p-0.5 border ${
        dark ? "bg-[#0b141a] border-[#2a3942]" : "bg-zinc-100 border-zinc-200"
      }`}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight" || e.key === "ArrowDown") {
          e.preventDefault();
          move(1);
        } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
          e.preventDefault();
          move(-1);
        }
      }}
    >
      {options.map((opt, i) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={active ? 0 : -1}
            title={opt.hint}
            onClick={() => onChange(opt.value)}
            className={`rounded-[10px] font-semibold transition ${
              size === "sm" ? "px-2.5 py-1 text-[11px]" : "px-3.5 py-1.5 text-xs"
            } ${
              active
                ? "bg-emerald-600 text-white shadow-sm"
                : `${s.subtle} hover:text-zinc-900 dark:hover:text-zinc-100`
            } focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

/* ── misc ─────────────────────────────────────────────────────────────────── */

export function Pill({ tone = "neutral", children }: { tone?: "neutral" | "good" | "warn" | "bad" | "info"; children: React.ReactNode }) {
  const tones = {
    neutral: "bg-zinc-500/15 text-zinc-400",
    good: "bg-emerald-500/15 text-emerald-400",
    warn: "bg-amber-500/15 text-amber-400",
    bad: "bg-rose-500/15 text-rose-400",
    info: "bg-sky-500/15 text-sky-400",
  } as const;
  return (
    <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wide ${tones[tone]}`}>
      {children}
    </span>
  );
}

export function EmptyState({ dark, icon, title, body }: Tone & { icon?: React.ReactNode; title: string; body?: string }) {
  const s = surfaces(dark);
  return (
    <div className="py-10 px-4 text-center">
      {icon ? <div className="mx-auto w-10 h-10 rounded-2xl bg-emerald-500/10 text-emerald-500 flex items-center justify-center">{icon}</div> : null}
      <p className={`mt-2.5 text-[13px] font-semibold ${s.text}`}>{title}</p>
      {body ? <p className={`mt-0.5 text-[11px] leading-snug ${s.subtle} mx-auto max-w-xs`}>{body}</p> : null}
    </div>
  );
}
