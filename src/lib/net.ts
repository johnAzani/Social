/**
 * Network reads that fail on purpose.
 *
 * A phone on a bad connection does not usually get an error — it gets a request
 * that hangs. `fetch` will wait for minutes, and a screen waiting on it shows
 * nothing at all, which the reader cannot distinguish from "there is nothing
 * here". This wraps reads with a generous timeout and turns the failure into
 * something a component can render: a reason, and a way to try again.
 *
 * The contract is deliberately the same as `fetch` on success — a Response, with
 * HTTP statuses left for the caller to interpret. A 403 from the console is an
 * answer ("you may not see this"), not a broken network, and must not be dressed
 * up as one. Only transport-level failures throw.
 */

/**
 * How long a read may take before it is called a failure.
 *
 * Generous on purpose. On 2G a request can legitimately take fifteen seconds, and
 * timing out early would show a failure for a request that was about to succeed.
 * The user is told the connection is slow well before this (SLOW_HINT_MS), so the
 * wait is not silent — and when it does end, it ends as a state with a retry
 * button rather than a blank screen that never resolves.
 */
import { BRAND_NAME } from "./brand";

export const NET_TIMEOUT_MS = 25_000;

/** How long a load may run before the reader is told it is still working. */
export const SLOW_HINT_MS = 6_000;

/**
 * Why a read failed, in terms a person can be told.
 *
 * `offline`, `timeout` and `network` are the reader's connection. `server` is
 * ours: the request arrived and came back empty-handed. Keeping them apart
 * matters because the advice is opposite — one says "check your WiFi", the other
 * says "your WiFi is fine, we dropped it".
 */
export type NetFailure = "offline" | "timeout" | "network" | "server" | "unknown";

export class NetError extends Error {
  readonly failure: NetFailure;
  constructor(failure: NetFailure, message: string) {
    super(message);
    this.name = "NetError";
    this.failure = failure;
  }
}

/**
 * True when the caller's own abort caused this — a request superseded by a newer
 * one, or a component that unmounted. That is not a failure and must not be
 * rendered as one; the newer request owns the screen now.
 */
export function isAbort(err: unknown): boolean {
  return (err as { name?: string } | null)?.name === "AbortError";
}

export function isNetError(err: unknown): err is NetError {
  return err instanceof NetError;
}

/** The failure behind any thrown value, for callers that catch broadly. */
export function failureOf(err: unknown): NetFailure {
  if (isNetError(err)) return err.failure;
  if (isAbort(err)) return "unknown";
  return browserOnline() === false ? "offline" : "network";
}

/**
 * What the device claims about connectivity. `navigator.onLine` is famously
 * optimistic — it stays true behind a captive portal and on WiFi with no
 * upstream — so it is only ever used to *confirm* offline, never to claim online.
 */
function browserOnline(): boolean | null {
  if (typeof navigator === "undefined") return null;
  return navigator.onLine;
}

/**
 * Whether an HTTP status means "this could not be loaded".
 *
 * Returns null when the status is an *answer* rather than a failure — 401 and 403
 * belong to the app's auth flow, and turning them into "check your connection"
 * would send the reader debugging a network that was never the problem.
 */
export function httpFailure(status: number): NetFailure | null {
  if (status >= 200 && status < 400) return null;
  if (status === 401 || status === 403) return null;
  return "server";
}

/**
 * `fetch` with a timeout and a classified failure.
 *
 * The caller's own signal is honoured alongside the timer: whichever fires first
 * wins, and only the timer produces a NetError. An abort the caller caused is
 * rethrown untouched so superseded requests stay invisible.
 */
export async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
  ms: number = NET_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const callerSignal = init.signal ?? null;

  // A caller-supplied signal (a superseded request, an unmounted component) still
  // has to win: wire it to this controller so aborting either cancels the fetch.
  let timedOut = false;
  const onCallerAbort = () => controller.abort();
  if (callerSignal) {
    if (callerSignal.aborted) controller.abort();
    else callerSignal.addEventListener("abort", onCallerAbort, { once: true });
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // Race the deadline instead of only aborting on it. A stalled socket, a
    // captive portal, or an implementation that ignores `signal` would otherwise
    // leave the caller awaiting forever — and a forever-await is what renders as
    // a blank screen with nothing to tap.
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
        reject(new NetError("timeout", `Request did not finish within ${Math.round(ms / 1000)}s`));
      }, ms);
    });

    const request = fetch(input, { ...init, signal: controller.signal });
    // The losing side of the race can still settle later. Both are handled here so
    // neither can surface as an unhandled rejection after the caller moved on.
    request.then(undefined, () => undefined);
    timeout.catch(() => undefined);

    return await Promise.race([request, timeout]);
  } catch (err) {
    // The deadline fired first. Report that, and nothing else.
    if (timedOut) {
      throw err instanceof NetError
        ? err
        : new NetError("timeout", `Request did not finish within ${Math.round(ms / 1000)}s`);
    }
    // The caller gave up first. Let that propagate untouched: `isAbort()` is how
    // the rest of the app decides to stay silent about a superseded request, and a
    // race between two loads must not paint an error over the newer one.
    if (isAbort(err)) throw err;

    const failure: NetFailure = browserOnline() === false ? "offline" : "network";
    const detail = err instanceof Error ? err.message : String(err);
    throw new NetError(failure, detail.slice(0, 140));
  } finally {
    clearTimeout(timer);
    if (callerSignal) callerSignal.removeEventListener("abort", onCallerAbort);
  }
}

/**
 * The same failure as a short clause, for a sentence that already has a subject
 * ("Showing the last copy that loaded — the request timed out.").
 */
export function failurePhrase(failure: NetFailure | null): string {
  switch (failure) {
    case "offline":
      return "you're offline";
    case "timeout":
      return "the request timed out";
    case "network":
      return "the connection dropped";
    case "server":
      return "the server didn't send it back";
    default:
      return "it couldn't be refreshed";
  }
}

/**
 * What the reader is told, per failure. Plain words, no blame, and no stack
 * traces: somebody on a bad connection is already having a worse day than the
 * person who wrote this.
 */
export function failureMessage(failure: NetFailure | null): string {
  switch (failure) {
    case "offline":
      return "You're offline. This will load itself the moment you're back online.";
    case "timeout":
      return "This is taking longer than usual — your connection looks slow.";
    case "network":
      return `Couldn't reach ${BRAND_NAME}. Your connection dropped before this loaded.`;
    case "server":
      return `${BRAND_NAME} didn't send this back. Your connection is fine — try again in a moment.`;
    default:
      return "Couldn't load this.";
  }
}
