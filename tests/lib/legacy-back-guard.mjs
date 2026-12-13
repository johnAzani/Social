// The Android Back guard as it shipped before this fix, reproduced so rule 4 can be
// honoured: `tests/back-navigation.mjs` runs against this copy as well as against the
// real `src/lib/backGuard.ts`, and must fail here.
//
// It lives in the repository rather than in a comment because a proof you cannot re-run
// decays into a claim. The body below is `main`'s effect body reshaped only to the
// interface the suite drives (`stay` did not exist: the push was unconditional).

export function installBackGuard(win, opts) {
  // The single entry parked on top of the page. Nothing ever re-creates it.
  win.history.pushState({ elskuGuard: true }, "");

  const onPopState = () => {
    // "Re-arm instantly" — a push issued from inside a popstate.
    win.history.pushState({ elskuGuard: true }, "");
    opts.onBack();
  };

  win.addEventListener("popstate", onPopState);

  return {
    stay() {
      /* no concept of an idempotent claim: the push above already happened */
    },
    dispose() {
      win.removeEventListener("popstate", onPopState);
    },
  };
}

export function isGuardEntry(state) {
  return Boolean(state && state.elskuGuard);
}
