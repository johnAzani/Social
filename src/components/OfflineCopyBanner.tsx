import React, { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";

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

  if (!servedFromCache) return null;

  return (
    <div role="status" className="fixed top-0 inset-x-0 z-[60] px-3 pt-2 pointer-events-none">
      <div className="pointer-events-auto mx-auto flex max-w-lg items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 py-2 text-[11px] text-amber-200 backdrop-blur">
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
