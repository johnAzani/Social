/**
 * Reload PAST the service worker, not through it.
 *
 * The trap (owner's phone, 2026-12-30 07:19): the phone was still running the
 * 2026-12-18 bundle — its banner said so in words — two days and three
 * deploys after the fixes it was reporting missing. The stale-tab check in
 * that copy existed and was diligent, but its one escape was
 * `window.location.reload()`, and a reload navigates through the worker:
 * the worker is network-first for documents, and when that fetch fails it
 * answers from its cached "/" — the old shell — and posts
 * `elsku-served-from-cache`. So the escape hatch led back into the trap,
 * 30-second throttle and all, on every launch whose radio was still waking.
 *
 * This is only ever called when the network has just PROVEN itself — a
 * build verdict fetched successfully, or a human tapping "outdated — tap to
 * update" under that same verdict — so stepping past the worker is safe:
 * unregister it, purge every cache it could answer from, and only then
 * reload uncontrolled straight to the network. The next load re-registers
 * the worker (the shell's mount effect) and re-subscribes push (the
 * subscribe effect) exactly as a first visit does; the offline outbox lives
 * in IndexedDB, not CacheStorage, and is untouched.
 *
 * Order is load-bearing: the `elsku_sw_reloaded` guard is armed BEFORE
 * unregistering, because unregistering fires `controllerchange`, and the
 * shell's controllerchange handler reloads on that event — ours must be
 * the reload that happens, after the purge, not theirs before it.
 *
 * `reload` is a seam for tests: jsdom will not navigate.
 */
export async function forceFreshReload(
  reload: () => void = () => window.location.reload()
): Promise<void> {
  try {
    if (typeof sessionStorage !== "undefined") {
      sessionStorage.setItem("elsku_sw_reloaded", "1");
    }
  } catch {
    /* storage denied — the reload below still happens */
  }
  try {
    if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      await reg?.unregister();
    }
  } catch {
    /* no registration to step past — purge and reload anyway */
  }
  try {
    if (typeof caches !== "undefined") {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
  } catch {
    /* cache storage unreachable — the reload below still happens */
  }
  reload();
}
