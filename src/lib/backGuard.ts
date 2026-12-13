/**
 * Android hardware-Back handling while signed in.
 *
 * The bug this exists for: sign in with Google in Chrome on Android, land on Home, press
 * Back — and you are looking at Google's account chooser. The guard that was supposed to
 * prevent exactly that was there, and it could not work:
 *
 *  1. **It re-armed with `pushState` on every popstate.** Firing `pushState` from inside
 *     a popstate handler makes Android's gesture predictor treat the next Back as a
 *     *history* navigation rather than a page exit, so Back never behaves like Back.
 *  2. **It never handled `pageshow`.** After a cross-origin round trip through
 *     accounts.google.com and back, Chrome restores the page from the back/forward
 *     cache with **no new document load** — `useEffect` does not re-run, so the guard
 *     that was registered on the first mount is not registered again, and the single
 *     entry it had parked is gone.
 *  3. **It relied on that one parked entry.** Any navigation re-created (the OAuth round
 *     trip, a notification deep link, `replaceState` for `?payment=`) wiped it.
 *
 * The replacement owns the history entry instead of noticing it was lost: `stay(push)`
 * claims one entry, and `onPop` puts it straight back **without pushing**. A `popstate`
 * already means the history pointer moved, so the entry we claim needs no new navigation
 * — the page stays put and Back stops at the app, which is the intended behaviour for a
 * signed-in SPA on a phone.
 *
 * Deliberately framework-free and DOM-injected so the semantics can be exercised without
 * a browser: `installBackGuard` takes the window it should operate on. The app passes
 * the real one; the suite passes a faithful fake.
 */

export interface GuardWindow {
  history: {
    state: unknown;
    pushState(state: unknown, unused: string, url?: string): void;
    replaceState(state: unknown, unused: string, url?: string): void;
    back(): void;
  };
  addEventListener(type: "popstate" | "pageshow", listener: (event: Event) => void): void;
  removeEventListener(type: "popstate" | "pageshow", listener: (event: Event) => void): void;
}

/** True when this history entry is the one the guard owns. */
export function isGuardEntry(state: unknown): boolean {
  return Boolean(state && typeof state === "object" && (state as { elskuGuard?: unknown }).elskuGuard);
}

export interface BackGuardOptions {
  /**
   * In-app Back. Return `"consumed"` when the press did something (closed a chat, went
   * back a screen); return `"home"` when there is nowhere left to go, in which case the
   * page stays put and Back is a no-op — it must never leave Elsku.
   */
  onBack: () => "consumed" | "home";
}

export interface BackGuard {
  /**
   * Ensure exactly one guard entry exists.
   *
   * @param mode `"push"` adds an entry (first registration); `"replace"` rewrites the
   *   current one (a React effect re-run must not stack entries — 30 network updates
   *   once produced 30 of them, so Back needed 30 presses to do anything).
   */
  stay(mode: "push" | "replace"): void;
  dispose(): void;
}

export function installBackGuard(win: GuardWindow, opts: BackGuardOptions): BackGuard {
  const claim = (mode: "push" | "replace") => {
    try {
      if (mode === "push") {
        win.history.pushState({ elskuGuard: true }, "", undefined);
      } else {
        // With `undefined` as the URL this is a state-only write: the address bar keeps
        // whatever the app has put there (`/post/abc` and the like). The previous code
        // passed `""`, which resolves to the current href and is fine, but `undefined`
        // says what is meant.
        win.history.replaceState({ elskuGuard: true }, "", undefined);
      }
    } catch {
      // A sandboxed frame can refuse history writes; then there is nothing to guard and
      // the in-app handler below still runs.
    }
  };

  const onPopState = () => {
    // Re-claim the entry *without a push*. A popstate means the pointer already moved,
    // so writing state here keeps us where we are instead of predicting a new step.
    if (!isGuardEntry(win.history.state)) claim("replace");

    if (opts.onBack() === "home") return; // stay: Back at Home is a no-op
  };

  const onPageShow = (event: Event) => {
    // Restored from the back/forward cache: no React effect re-runs, so the entry parked
    // before the round trip may be gone. Re-claim it without creating a second one.
    const persisted = Boolean((event as Event & { persisted?: boolean }).persisted);
    if (persisted || !isGuardEntry(win.history.state)) claim("replace");
  };

  win.addEventListener("popstate", onPopState);
  win.addEventListener("pageshow", onPageShow);

  return {
    stay: claim,
    dispose() {
      win.removeEventListener("popstate", onPopState);
      win.removeEventListener("pageshow", onPageShow);
    },
  };
}
