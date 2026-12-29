"use client";

/**
 * Load states.
 *
 * A list has four states, not two. This app rendered `ready` and `empty`, which
 * means a request that was still in flight, and a request that failed, both
 * rendered as "there is nothing here". On a bad connection that is the worst
 * available answer: the feed says *"No posts here yet. Be the first to share
 * something!"* to somebody whose posts simply have not arrived, and the chats
 * list says *"No conversations found."* to somebody with forty of them.
 *
 * So every surface here goes through one decision (`loadPhase`) and one set of
 * rendered states:
 *
 *   loading → a skeleton shaped like the thing that is coming
 *   failed  → why, and a button to try again — never the empty copy
 *   empty   → the honest empty state, reached only when a request succeeded
 *   ready   → the list
 *
 * `failed` outranks `empty` on purpose: an empty list is a fact about the world,
 * and a failed request is not a fact about anything.
 *
 * Two further rules, because "serious network problem" usually means *slow*
 * rather than *dead*:
 *
 *   - A load that is taking a long time says so (SlowHint) instead of sitting
 *     still. Somebody on 2G otherwise has no way to tell a slow request from a
 *     frozen app, and closes it.
 *   - When a surface has cached data and the refresh fails, the cached data
 *     stays on screen with a StaleStrip above it. Taking content away because a
 *     refresh failed is a worse outcome than showing last-known content and
 *     saying how old it is.
 *
 * Class strings carry both themes in one literal, the way the rest of ElskuApp
 * does, so nothing here can render light-only or dark-only.
 */

import React, { useEffect, useState } from "react";
import { CloudOff, Loader2, RefreshCw, ServerCrash, WifiOff } from "lucide-react";
import { SLOW_HINT_MS, failureMessage, failurePhrase, type NetFailure } from "@/lib/net";

export type LoadPhase = "loading" | "failed" | "empty" | "ready";

/**
 * The one decision every list surface makes. Pure, so it can be tested against
 * every combination instead of being implied by a chain of ternaries in JSX.
 *
 * The order is the point, and it is not the obvious one:
 *
 *   1. `wrongTarget` — the knowledge on screen belongs to something else (another
 *      chat, another profile), so nothing is known about *this* target yet. That is
 *      a load in flight even when the flags say otherwise, and it outranks
 *      everything: rendering the previous target's content in the new target's
 *      frame is showing somebody the wrong data.
 *   2. `count > 0` — **content beats a spinner, always.** A placeholder stands in
 *      for content that is not there yet; when it is there, replacing it with a
 *      skeleton takes the screen backwards. Refreshes are routine here — an open
 *      chat is polled every 3.5s and the chat list reloads on every send — so a
 *      rule that lets a refresh empty the screen makes real content blink out
 *      during ordinary use. A refresh deserves an overlay (`isStale`), not a
 *      takeover.
 *   3. `loading`, then `failed`, then `empty`: with nothing on screen, a load in
 *      flight outranks a failure (a retry shows its skeleton rather than the error
 *      it is retrying), and a failure outranks empty because an empty list is a
 *      fact about the world while a failed request is not a fact about anything.
 */
export function loadPhase(state: {
  loading: boolean;
  failed: boolean;
  count: number;
  wrongTarget?: boolean;
}): LoadPhase {
  if (state.wrongTarget) return "loading";
  if (state.count > 0) return "ready";
  if (state.loading) return "loading";
  if (state.failed) return "failed";
  return "empty";
}

/** Content on screen whose last refresh failed, so it may no longer be current. */
export function isStale(state: { failed: boolean; count: number }): boolean {
  return state.failed && state.count > 0;
}

export type TargetPhase = "pending" | "ready" | "failed" | "missing";

/**
 * The same decision for a surface showing ONE thing — a profile, a conversation —
 * where "empty" is not a state but an answer: *this does not exist*.
 *
 * `loadedFor` is the target the current knowledge belongs to. Until it matches the
 * target on screen, nothing is known yet, so the answer is `pending` and never
 * `missing`. That distinction is the whole function: without it, the frame between
 * a navigation and the effect that fetches tells the reader the person they just
 * tapped does not exist — and it says so on every profile view, because effects run
 * after paint.
 */
export function targetPhase(state: {
  loadedFor: string | null;
  target: string | null;
  ready: boolean;
  failed: boolean;
  loading?: boolean;
}): TargetPhase {
  if (!state.target) return "missing";
  if (state.loadedFor !== state.target) return "pending";
  // Content beats a spinner, here as in loadPhase: a refresh of the profile already
  // on screen — after a follow, say — must not replace it with a skeleton.
  if (state.ready) return "ready";
  // Nothing on screen and a retry in flight: pending, not the failure it is retrying
  // and certainly not "missing", which is an answer only a finished load can give.
  if (state.loading) return "pending";
  if (state.failed) return "failed";
  return "missing";
}

/** Placeholder shapes, keyed by the surface they stand in for. */
const SHAPES = {
  /** A post card in the feed. */
  card: "h-36 rounded-2xl border bg-white border-zinc-200 dark:bg-zinc-900/90 dark:border-zinc-800",
  /** A conversation, notification or list row. */
  row: "h-16 rounded-xl border bg-white border-zinc-200 dark:bg-zinc-900/90 dark:border-zinc-800",
  /** A console table row. */
  line: "h-10 rounded-lg border bg-white border-zinc-200 dark:bg-zinc-900/90 dark:border-zinc-800",
  /** A story ring or media tile. */
  tile: "h-24 w-24 shrink-0 rounded-2xl border bg-white border-zinc-200 dark:bg-zinc-900/90 dark:border-zinc-800",
  /** A status circle or avatar in a horizontal rail. */
  avatar: "h-14 w-14 shrink-0 rounded-full border bg-white border-zinc-200 dark:bg-zinc-900/90 dark:border-zinc-800",
  /** A stat tile in the console. */
  stat: "h-20 rounded-xl border bg-white border-zinc-200 dark:bg-zinc-900/90 dark:border-zinc-800",
} as const;

export type SkeletonShape = keyof typeof SHAPES;

/**
 * Placeholders shaped like what is coming, so the layout does not jump when it
 * arrives. Announced once as a status with a label; the shapes themselves are
 * hidden from assistive tech, because four pulsing rectangles are not four
 * items.
 */
export function Skeleton({
  rows = 3,
  shape = "card",
  label = "Loading",
  className = "",
  rowClassName = "",
}: {
  rows?: number;
  shape?: SkeletonShape;
  label?: string;
  className?: string;
  rowClassName?: string;
}) {
  const count = Math.max(1, Math.min(12, Math.round(rows)));
  return (
    <div role="status" aria-live="polite" aria-label={label} className={className}>
      <div
        aria-hidden="true"
        className={shape === "tile" || shape === "avatar" ? "flex gap-3 overflow-hidden" : "space-y-3"}
      >
        {Array.from({ length: count }, (_, i) => (
          <div key={i} className={`${SHAPES[shape]} animate-pulse ${rowClassName}`} />
        ))}
      </div>
    </div>
  );
}

/**
 * True once a load has been running longer than `ms`.
 *
 * Resets when the load finishes, so a second attempt gets its own grace period
 * before the reader is told the connection is slow again.
 */
export function useSlowHint(active: boolean, ms: number = SLOW_HINT_MS): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!active) {
      setSlow(false);
      return;
    }
    const timer = setTimeout(() => setSlow(true), ms);
    return () => clearTimeout(timer);
  }, [active, ms]);
  return slow;
}

/** "Still working" — shown while a load is slow, before it has failed. */
export function SlowHint({ visible, className = "" }: { visible: boolean; className?: string }) {
  if (!visible) return null;
  return (
    <div
      role="status"
      className={`flex items-center justify-center gap-2 px-3 py-2 text-[11px] font-semibold text-zinc-500 dark:text-zinc-400 ${className}`}
    >
      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
      Still loading — your connection is slow. Nothing is broken.
    </div>
  );
}

/**
 * A load that failed, with the reason in plain words and a way to try again.
 *
 * `role="alert"` so it is announced rather than appearing silently in a place the
 * reader is not looking. The retry control is a real button: it has to be
 * reachable and pressable by keyboard, because the person most likely to need it
 * is the one whose screen reader is the only thing telling them what happened.
 */
export function LoadFailed({
  onRetry,
  reason = null,
  retrying = false,
  title = "This didn't load",
  variant = "panel",
  quiet = false,
  className = "",
}: {
  onRetry?: (() => void) | null;
  reason?: NetFailure | null;
  retrying?: boolean;
  title?: string;
  /**
   * `panel` owns the space where the content would have been. `inline` is a single
   * strip, for rails, toolbars and narrow console lists where a centred panel with
   * a big icon would be louder than the thing it is describing.
   */
  variant?: "panel" | "inline";
  /**
   * The shell's global notice is already on screen saying why — a panel
   * repeating the sentence under it is the stack in the 2026-12-29
   * screenshot (three announcements of one outage). Quiet keeps the icon,
   * the retry button and a screen-reader-only copy of the reason, and
   * drops the visible prose. Inline only: a `panel` is the sole content
   * when nothing loaded, and hushing it would resurrect silence-as-empty.
   */
  quiet?: boolean;
  className?: string;
}) {
  // The icon carries the same distinction the copy does: is this the reader's
  // connection, or ours? Guessing wrong sends them resetting a router for nothing.
  const Icon = reason === "offline" ? WifiOff : reason === "server" ? ServerCrash : CloudOff;

  if (variant === "inline") {
    if (quiet) {
      return (
        <div
          role="status"
          className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/5 px-3 py-2 ${className}`}
        >
          <span className="sr-only">{failureMessage(reason)}</span>
          <Icon className="w-3.5 h-3.5 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              disabled={retrying}
              className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 px-2 py-1 text-[10px] font-bold text-amber-600 hover:bg-amber-500/10 disabled:opacity-60 dark:text-amber-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70"
            >
              {retrying ? (
                <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
              ) : (
                <RefreshCw className="w-3 h-3" aria-hidden="true" />
              )}
              {retrying ? "Retrying…" : "Retry"}
            </button>
          )}
        </div>
      );
    }
    return (
      <div
        role="alert"
        className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/5 px-3 py-2 ${className}`}
      >
        <span className="flex items-center gap-2 text-[11px] font-semibold text-amber-600 dark:text-amber-400">
          <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          {failureMessage(reason)}
        </span>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            disabled={retrying}
            className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 px-2 py-1 text-[10px] font-bold text-amber-600 hover:bg-amber-500/10 disabled:opacity-60 dark:text-amber-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70"
          >
            {retrying ? (
              <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="w-3 h-3" aria-hidden="true" />
            )}
            {retrying ? "Retrying…" : "Retry"}
          </button>
        )}
      </div>
    );
  }

  return (
    <div
      role="alert"
      className={`rounded-2xl border border-amber-500/30 bg-amber-500/5 p-5 text-center space-y-2.5 ${className}`}
    >
      <div className="w-10 h-10 mx-auto rounded-full bg-amber-500/15 flex items-center justify-center">
        <Icon className="w-5 h-5 text-amber-500 dark:text-amber-400" aria-hidden="true" />
      </div>
      <p className="text-sm font-bold text-zinc-800 dark:text-zinc-100">{title}</p>
      <p className="text-xs text-zinc-500 dark:text-zinc-400">{failureMessage(reason)}</p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          disabled={retrying}
          className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-[11px] font-bold text-emerald-600 dark:text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70"
        >
          {retrying ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
          )}
          {retrying ? "Trying again…" : "Try again"}
        </button>
      )}
    </div>
  );
}

/**
 * Shown above content that came from the cache because the refresh failed. The
 * content stays — losing it would be worse than admitting it is not current.
 */
export function StaleStrip({
  onRetry,
  reason = null,
  quiet = false,
  className = "",
}: {
  onRetry?: (() => void) | null;
  reason?: NetFailure | null;
  /**
   * A global notice above this strip already says the connection is down.
   * Quiet keeps the strip's retry button and a screen-reader-only copy of
   * the sentence, and drops the visible repetition (see LoadFailed).
   */
  quiet?: boolean;
  className?: string;
}) {
  return (
    <div
      role="status"
      className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-[11px] dark:border-zinc-800 dark:bg-zinc-900/70 ${className}`}
    >
      {quiet ? (
        <span className="sr-only">Showing the last copy that loaded — {failurePhrase(reason)}.</span>
      ) : (
        <span className="font-semibold text-zinc-500 dark:text-zinc-400">
          Showing the last copy that loaded — {failurePhrase(reason)}.
        </span>
      )}
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex items-center gap-1 rounded-lg border border-zinc-300 px-2 py-1 text-[10px] font-bold text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70"
        >
          <RefreshCw className="w-3 h-3" aria-hidden="true" />
          Retry
        </button>
      )}
    </div>
  );
}
