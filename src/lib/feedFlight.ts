/**
 * One in-flight load per key; a re-trigger JOINS it instead of aborting it.
 *
 * The pulse diary carried the same line in every digest, on every build:
 * `GET /api/feed AbortError` at ~200-270ms. That is not the network failing —
 * that is the app aborting its own in-flight feed load, because loadFeed
 * opened with `feedAbortRef.current?.abort()` on EVERY call: a poll tick, a
 * retry-ladder attempt or a refresh landing while a load was still in flight
 * killed it a fifth of a second in, spent the radio for nothing, and wrote
 * an error line into the diary that reads as failure and is bookkeeping.
 * The messages loader already knew better (it aborts only on switch or
 * force); the feed never learned the lesson.
 *
 * So: same key in flight → return the same promise (the data is fresher than
 * the second request would be). Different key in flight → cancel it, because
 * a tab the reader left is radio spent on posts they will not see. When the
 * flight settles the slot clears, so the next trigger is a real request
 * again.
 */
export interface Flight {
  key: string;
  promise: Promise<void>;
  cancel: () => void;
}

export interface FlightSlot {
  current: Flight | null;
}

export function runFlight(
  slot: FlightSlot,
  key: string,
  start: (registerCancel: (fn: () => void) => void) => Promise<void>
): Promise<void> {
  const cur = slot.current;
  if (cur && cur.key === key) return cur.promise;
  if (cur) cur.cancel();
  let cancelFn: () => void = () => {};
  const promise = start((fn) => {
    cancelFn = fn;
  }).finally(() => {
    if (slot.current && slot.current.promise === promise) slot.current = null;
  });
  slot.current = { key, promise, cancel: () => cancelFn() };
  return promise;
}
