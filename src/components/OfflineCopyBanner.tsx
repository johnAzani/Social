import React, { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { BUILD_ID } from "@/generated/build-id";

/**
 * "You are looking at an older copy of Elsku."
 *
 * The service worker answers a navigation from cache when the network cannot —
 * correct offline-first behaviour, and completely silent. On a flaky connection
 * that silence is a phone running last week's bundle while believing it is live,
 * which is how "I fixed it" and "it still did not work" coexist for days. The
 * worker now posts `elsku-served-from-cache` at that moment; this holds the
 * message on screen with a way out, because a banner a person can act on beats a
 * diagnosis they have to guess.
 *
 * Two refinements earned by the 2026-12-29 screenshot ("Why am I getting these
 * warnings — I have internet, and why so many?"):
 *
 *  - IN FLOW, IN THE HEADER. This used to be a `fixed` overlay card, which sat
 *    ON the sticky header and, in the build that screenshot ran, clipped the
 *    connection banner peeking out from underneath it. It now renders as a
 *    strip in the header's own flow, in the slot family the connection banner
 *    occupies (the shell suppresses that banner while this one shows), so the
 *    two notices share one flow and can never overlap.
 *  - PROVEN CURRENT, STEPS DOWN. The worker knows only that the network
 *    failed — not the age of what it served. A launch-moment radio blip serves
 *    this morning's copy and the old banner called it an older offline copy
 *    until a human tapped Reload, however healthy the connection later became.
 *    The server can settle it: `/api/build` serves the live build id, and when
 *    it matches the running bundle the copy IS current, so the banner clears
 *    itself (and tells the shell, freeing its connection banner). Unreachable
 *    server proves nothing, so the banner stays; an `online` event re-asks.
 *
 * `onReload` is a seam for tests: reloading is the one thing jsdom will not do.
 */
export function OfflineCopyBanner({
  onReload,
  connectionTrouble = false,
  onServedFromCacheChange,
}: {
  onReload?: () => void;
  connectionTrouble?: boolean;
  onServedFromCacheChange?: (servedFromCache: boolean) => void;
}) {
  const [servedFromCache, setServedFromCache] = useState(false);

  useEffect(() => {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
    const onMsg = (event: Event) => {
      const data = (event as MessageEvent).data as { type?: string } | null;
      if (data && data.type === "elsku-served-from-cache") {
        setServedFromCache(true);
        onServedFromCacheChange?.(true);
      }
    };
    navigator.serviceWorker.addEventListener("message", onMsg);
    return () => navigator.serviceWorker.removeEventListener("message", onMsg);
  }, [onServedFromCacheChange]);

  // A copy that proves itself current needs no alarm. The check runs when the
  // worker speaks, and again on every `online` transition — a verdict asked
  // for on a dead radio is not a verdict (the stale-tab check in the shell
  // follows the same rule).
  useEffect(() => {
    if (!servedFromCache) return;
    let cancelled = false;
    const check = async () => {
      try {
        const res = await fetch(`/api/build?cb=${Date.now()}`, { cache: "no-store" });
        if (!res.ok) return;
        const d = (await res.json().catch(() => null)) as { id?: string } | null;
        const live = String(d?.id || "");
        if (cancelled || !live || !BUILD_ID || live !== BUILD_ID) return;
        setServedFromCache(false);
        onServedFromCacheChange?.(false);
      } catch {
        /* unreachable proves nothing either way — the banner stays */
      }
    };
    void check();
    const onOnline = () => void check();
    if (typeof window !== "undefined") window.addEventListener("online", onOnline);
    return () => {
      cancelled = true;
      if (typeof window !== "undefined") window.removeEventListener("online", onOnline);
    };
  }, [servedFromCache, onServedFromCacheChange]);

  if (!servedFromCache) return null;

  return (
    <div
      role="status"
      className="bg-amber-500/20 border-t border-amber-500/30 px-3 py-1.5"
    >
      <div className="mx-auto flex max-w-lg items-center gap-2 text-[11px] text-amber-200">
        <span className="flex-1">
          {connectionTrouble
            ? "Older offline copy; connection trouble. Some updates may be missing. Retry any failed panel."
            : "You're on an older offline copy of Elsku — newer fixes and photo handling aren't here."}
        </span>
        <button
          type="button"
          onClick={() => (onReload ? onReload() : window.location.reload())}
          className="flex shrink-0 items-center gap-1 rounded-lg bg-amber-500/25 px-2 py-1 font-semibold text-amber-100 active:scale-95"
        >
          <RefreshCw className="h-3 w-3" aria-hidden="true" /> Reload
        </button>
      </div>
    </div>
  );
}
