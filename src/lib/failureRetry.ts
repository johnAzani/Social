/**
 * Surfaces that heal themselves: the backoff behind an automatic retry.
 *
 * The owner's screenshot carried two banners — "Elsku didn't send this back"
 * over a dead rail, "Showing the last copy that loaded" over a cached feed —
 * and both were waiting for a THUMB. The stamped clusters that put them there
 * last seconds; a human tap minutes later is not recovery, it is archaeology.
 * The big apps retry on a backoff and remove the notice when the retry
 * succeeds, and so does this: 4s, 8s, 16s … capped at five minutes, jittered
 * so a fleet of phones does not knock in unison.
 *
 * Only a SERVER failure (or an unclassified one) retries itself. A device
 * that knows it is offline waits for its own network event instead — polling
 * a radio that is off is a battery, not a retry.
 */
import React from "react";
import type { NetFailure } from "./net";

export const RETRY_BASE_MS = 4_000;
export const RETRY_CAP_MS = 5 * 60_000;

export function retryDelayMs(attempts: number, rand: () => number = Math.random): number {
  const exp = Math.min(Math.max(attempts, 0), 6);
  const base = RETRY_BASE_MS * 2 ** exp;
  const jitter = Math.floor(rand() * 1_000);
  return Math.min(RETRY_CAP_MS, base + jitter);
}

export function shouldAutoRetry(failure: NetFailure | null): boolean {
  return failure === "server" || failure === "unknown";
}

/**
 * The hook the shell rides for every surface that must heal itself: while a
 * retryable failure stands, schedule the next attempt on the backoff; a
 * success (the surface's own loader clearing its failure) resets the ladder;
 * a hidden tab sleeps and wakes on visibility instead of polling in the
 * dark. The attempt counter lives in state because the failure VALUE does
 * not change between attempts — "server" again is no re-render, and an
 * effect that never re-runs is a retry that fires once.
 */
export function useFailureAutoRetry(failure: NetFailure | null, retry: () => void): void {
  const [attempt, setAttempt] = React.useState(0);
  const retryRef = React.useRef(retry);
  retryRef.current = retry;
  React.useEffect(() => {
    if (!failure) {
      setAttempt((a) => (a === 0 ? a : 0));
      return;
    }
    if (!shouldAutoRetry(failure)) return;
    if (typeof document !== "undefined" && document.hidden) {
      const onVisible = () => {
        // Waking is itself the retry: the human is back, the episode has had
        // its whole dark window to end, and making them wait another rung of
        // the ladder for the page to heal is the archaeology this file
        // exists to prevent.
        if (!document.hidden) {
          setAttempt((a) => a + 1);
          void retryRef.current();
        }
      };
      document.addEventListener("visibilitychange", onVisible);
      return () => document.removeEventListener("visibilitychange", onVisible);
    }
    const delay = retryDelayMs(attempt);
    const t = window.setTimeout(() => {
      setAttempt((a) => a + 1);
      void retryRef.current();
    }, delay);
    return () => window.clearTimeout(t);
  }, [failure, attempt]);
}
