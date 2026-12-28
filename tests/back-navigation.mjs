// The Android Back button, and the back/forward cache, while signed in.
//
// Reported bug: "I signed in in Chrome, was on the home page, pressed Back on Android,
// and it took me back to select Google account."
//
// The guard that was supposed to prevent that existed and could not work, for three
// reasons that need to be reproduced to be believed:
//
//  1. `pushState` inside the `popstate` handler. A push during the pop makes Android's
//     gesture predictor treat the next Back as history navigation, so the app never
//     behaves like an app and the OAuth entry stays reachable.
//  2. No `pageshow` handling. The OAuth round trip returns through accounts.google.com;
//     Chrome may restore the page from the back/forward cache with no document load, so
//     an effect-registered guard is never registered again after it is torn down.
//  3. Everything hung off a single parked entry that any navigation wipes.
//
// The fake window below models a JS-visible history stack: `pushState`/`replaceState`
// write the stack, `back()` moves the pointer. `popstate` is dispatched by the test, not
// by the stack, so a *correct* guard genuinely cannot leave the entry — which is the
// difference between this code and the old one, and exactly what the assertions measure.
import assert from "node:assert/strict";
// KORA_GUARD_IMPL lets the rule-4 proof run this exact file against the pre-fix guard
// (`tests/lib/legacy-back-guard.mjs`) without maintaining a second copy of the suite.
const implUrl = process.env.KORA_GUARD_IMPL || "../src/lib/backGuard.ts";
const { installBackGuard, isGuardEntry } = await import(implUrl);

let checks = 0;
let failures = 0;
const check = (label, fn) => {
  checks += 1;
  try {
    fn();
    console.log(`  ok  ${label}`);
  } catch (err) {
    failures += 1;
    console.log(`  FAIL  ${label}\n        ${err.message}`);
  }
};

/**
 * A window whose history stack is observable.
 *
 * `entries` is what Back can actually walk to. The URL is deliberately not part of the
 * model: what matters here is entries, not addresses.
 */
function fakeWindow(initialUrl = "https://kora.social/") {
  const entries = [{ state: null, url: initialUrl }];
  let index = 0;
  const pushes = [];
  const listeners = { popstate: new Set(), pageshow: new Set() };

  const win = {
    history: {
      get state() {
        return entries[index].state;
      },
      get length() {
        return entries.length;
      },
      pushState(state, _unused, url) {
        pushes.push(url);
        // A push truncates any forward entries, exactly like a browser.
        entries.splice(index + 1);
        entries.push({ state, url: url ?? entries[index].url });
        index = entries.length - 1;
      },
      replaceState(state, _unused, url) {
        entries[index] = { state, url: url ?? entries[index].url };
      },
      back() {
        if (index === 0) return false;
        index -= 1;
        return true;
      },
    },
    addEventListener(type, fn) {
      listeners[type]?.add(fn);
    },
    removeEventListener(type, fn) {
      listeners[type]?.delete(fn);
    },
    // ── test-only affordances ───────────────────────────────────────────────
    _entries: entries,
    get _index() {
      return index;
    },
    get _pushes() {
      return pushes;
    },
    /** Android Back: the pointer moves, then popstate fires. */
    _pressBack() {
      const moved = win.history.back();
      if (moved) listeners.popstate.forEach((fn) => fn({ type: "popstate" }));
      return moved;
    },
    /** Chrome restoring this page from the back/forward cache. */
    _restoreFromCache() {
      listeners.pageshow.forEach((fn) => fn({ type: "pageshow", persisted: true }));
    },
    /** A normal load: `pageshow` with persisted === false. */
    _freshLoad() {
      listeners.pageshow.forEach((fn) => fn({ type: "pageshow", persisted: false }));
    },
    get _listenerCount() {
      return listeners.popstate.size + listeners.pageshow.size;
    },
  };
  return win;
}

function mount(win, onBack) {
  const actions = [];
  const guard = installBackGuard(win, {
    onBack: () => {
      const result = onBack ? onBack() : "home";
      actions.push(result);
      return result;
    },
  });
  return { guard, actions };
}

console.log("Back guard — the entry is claimed, and Back cannot leave the app");

{
  // The signed-in page sits on top of the landing page (the OAuth return is `GET /`).
  const win = fakeWindow("https://kora.social/");
  const pageEntries = win._entries.length; // the page you signed in from
  const { guard } = mount(win);
  guard.stay("push");

  check("signed in, exactly one guard entry is added on top of the page", () => {
    assert.equal(win._entries.length, pageEntries + 1);
    assert.ok(isGuardEntry(win.history.state), "the current entry is not the guard entry");
  });

  const before = win._entries.length;
  const pushesBefore = win._pushes.length;
  win._pressBack();

  check("Back from Home does not leave the app", () => {
    assert.equal(win._entries.length, before, "the history stack shrank — Back escaped");
    assert.ok(isGuardEntry(win.history.state), "the guard entry was lost");
  });
  check("…and it does not re-arm with pushState (the bug that broke the gesture)", () => {
    // Measured by counting pushes, not entries: a push issued after a `back()` truncates
    // the forward stack, so the entry count stays the same and a length check cannot see
    // the damage. The push itself is what makes Android's gesture predictor treat the
    // next Back as a page navigation.
    assert.equal(win._pushes.length, pushesBefore, "pushState fired inside popstate");
  });
  check("no in-app navigation was reported for a Home no-op", () => {
    assert.equal(win._actions ?? 0, 0);
  });

  // Press Back many times: the app must never move and must never accumulate entries.
  for (let i = 0; i < 5; i++) win._pressBack();
  check("five more presses still leave the app on screen", () => {
    assert.equal(win._entries.length, before);
    assert.ok(isGuardEntry(win.history.state));
  });
}

console.log("Back guard — in-app Back still works");

{
  const win = fakeWindow();
  win.history.pushState(null, "", "/");
  let page = "home";
  const { guard, actions } = mount(win, () => {
    if (page !== "home") {
      page = "home";
      return "consumed";
    }
    return "home";
  });
  guard.stay("push");

  page = "settings";
  win._pressBack();
  check("Back from a sub-page asks the app to walk back", () => {
    assert.deepEqual(actions, ["consumed"]);
    assert.equal(page, "home");
  });
  check("…and the page did not leave, even while walking back", () => {
    assert.ok(isGuardEntry(win.history.state));
  });

  win._pressBack();
  check("the next press at Home is a no-op, not an exit", () => {
    assert.deepEqual(actions, ["consumed", "home"]);
    assert.ok(isGuardEntry(win.history.state));
  });
}

console.log("Back guard — an open chat closes first");

{
  const win = fakeWindow();
  const log = [];
  let chat = "conv_1";
  let page = "home";
  const { guard } = mount(win, () => {
    if (chat) {
      log.push(`closed ${chat}`);
      chat = null;
      return "consumed";
    }
    if (page !== "home") {
      page = "home";
      log.push("back to home");
      return "consumed";
    }
    return "home";
  });
  guard.stay("push");

  win._pressBack();
  check("Back closes the open conversation before anything else", () => {
    assert.deepEqual(log, ["closed conv_1"]);
  });
}

console.log("Back guard — re-registration does not stack entries");

{
  // The old effect depended on the whole `me` object and re-ran on every poll; each run
  // pushed another entry, so Back needed N presses before it did anything.
  const win = fakeWindow();
  const { guard } = mount(win);
  guard.stay("push");
  const afterFirst = win._entries.length;
  for (let i = 0; i < 30; i++) guard.stay("replace");
  check("thirty 'stay' calls add no further entries", () => {
    assert.equal(win._entries.length, afterFirst);
    assert.equal(afterFirst, 2, "expected the page plus one guard entry");
  });
}

console.log("Back guard — the back/forward-cache restore");

{
  // This is the reported case. Sign in, the OAuth round trip re-creates the document
  // from the cache, and no effect re-runs: the guard installed before is gone.
  const win = fakeWindow();
  const first = mount(win);
  first.guard.stay("push");
  assert.ok(isGuardEntry(win.history.state));

  // The round trip wiped the entry (a fresh document for the callback's redirect).
  win.history.replaceState(null, "", "/");
  first.guard.dispose();
  check("after the round trip the guard entry is gone (reproducing the report)", () => {
    assert.equal(isGuardEntry(win.history.state), false);
  });

  // Chrome restores rather than reloading; the new page mounts a new guard.
  const second = mount(win);
  second.guard.stay("push");
  win._restoreFromCache();
  check("a cache restore re-claims the entry without stacking another", () => {
    assert.equal(win._entries.length, 3, `expected 3 entries, saw ${win._entries.length}`);
    assert.ok(isGuardEntry(win.history.state));
  });

  win._pressBack();
  check("…so Back after a restore stays in Elsku instead of showing Google", () => {
    assert.equal(win._entries.length, 3);
    assert.ok(isGuardEntry(win.history.state));
  });
}

console.log("Back guard — pageshow repairs an entry that was lost");

{
  const win = fakeWindow();
  const { guard } = mount(win);
  guard.stay("push");
  // Something navigated behind the app's back and cleared the state (this is what the
  // OAuth round trip does to the entry the guard parked).
  win.history.replaceState(null, "", "/");
  const pushesBefore = win._pushes.length;
  check("the entry is gone before the restore (reproducing the loss)", () =>
    assert.equal(isGuardEntry(win.history.state), false));

  win._restoreFromCache();
  check("a bfcache restore repairs the missing entry", () => assert.ok(isGuardEntry(win.history.state)));
  check("…by rewriting the current entry, not by adding one", () => {
    assert.equal(win._pushes.length, pushesBefore);
    assert.equal(win._entries.length, 2);
  });
}

console.log("Back guard — lifecycle");

{
  const win = fakeWindow();
  const { guard, actions } = mount(win);
  guard.stay("push");
  guard.dispose();
  check("disposing removes both listeners", () => assert.equal(win._listenerCount, 0));

  win._pressBack();
  check("a disposed guard stops handling Back (signing out must not trap the user)", () => {
    assert.equal(win._index, 0, "Back did not move — the guard is still intercepting");
    assert.deepEqual(actions, []);
  });
}

{
  // A signed-out visitor is not guarded at all: Back from the landing page should go
  // wherever they came from, which is what a web page is supposed to do.
  const win = fakeWindow();
  check("no guard is installed while signed out", () => assert.equal(win._listenerCount, 0));
  win._pressBack();
  check("…so Back on the landing page is left alone", () => assert.equal(win._index, 0));
}

console.log("Back guard — a hostile history");

{
  // Sandboxed frames can throw on history writes. The guard must still deliver in-app
  // Back rather than taking the app down.
  const win = fakeWindow();
  win.history.pushState(null, "", "/previous-page"); // something to go back to
  win.history.pushState = () => {
    throw new Error("SecurityError");
  };
  win.history.replaceState = () => {
    throw new Error("SecurityError");
  };
  const actions = [];
  let guard = null;
  let threw = null;
  try {
    guard = installBackGuard(win, {
      onBack: () => {
        actions.push("hit");
        return "consumed";
      },
    });
    // `mount` installs; `stay` is a no-op for the legacy guard, so the failing push
    // happens at install time there.
    guard.stay("push");
    win._pressBack();
    win._restoreFromCache();
  } catch (err) {
    threw = err;
  }
  check("a history write that throws does not break Back handling", () => {
    assert.equal(threw, null, `install/stay threw: ${threw && threw.message}`);
    assert.deepEqual(actions, ["hit"]);
  });
}

console.log("The app wires both halves");

{
  // These two helpers are useless if ElskuApp does not call them. The shell is a 7,000-line
  // client component that cannot be mounted here, so the wiring is asserted against the
  // source: the guard is installed with an idempotent claim, and a bfcache restore
  // re-validates the session. Both are one grep away from silently disappearing in a
  // refactor, which is exactly how the first version of this bug survived.
  const { readFileSync } = await import("node:fs");
  const app = readFileSync(new URL("../src/components/ElskuApp.tsx", import.meta.url), "utf8");

  check("the shell installs the back guard", () => assert.ok(app.includes("installBackGuard(")));
  check("…claiming its entry idempotently rather than pushing on every run", () => {
    assert.ok(/guard\.stay\(\s*guardRegisteredRef\.current/.test(app), "stay() is not called with the re-run mode");
  });
  check("…and disposes on unmount/sign-out", () => assert.ok(/\.dispose\(\)/.test(app)));
  check("a bfcache restore re-validates the session", () => {
    assert.ok(/pageshow/.test(app), "no pageshow handler");
    assert.ok(/persisted/.test(app), "the pageshow handler ignores `persisted`");
    assert.ok(/void loadMe\(\)/.test(app), "a restore does not re-read the session");
  });
  check("profile Back returns to the saved feed scroll position", () => {
    const openProfile = app.slice(app.indexOf("const openProfile ="), app.indexOf("// Shared profile links"));
    assert.ok(openProfile.includes("profileReturnScrollRef.current = { view, scrollY: window.scrollY }"));
    assert.ok(app.includes("profileScrollRestoreRef.current = savedScroll?.view === target ? savedScroll : null"));
    assert.ok(app.includes('window.scrollTo({ top: restore.scrollY, behavior: "auto" })'));
  });
}

console.log("The reported sequence, end to end");

{
  // Sign in → land on Home → press Back once. Nothing may navigate, and the guard must
  // be intact so the next press behaves the same.
  const win = fakeWindow("https://kora.social/");
  const { guard } = mount(win, () => "home");
  guard.stay("push");

  const pushesBefore = win._pushes.length;
  const entriesBefore = win._entries.length;
  win._pressBack();

  check("sign in, Home, Back: still on Elsku, one entry, no new push", () => {
    assert.equal(win._entries.length, entriesBefore);
    assert.equal(win._pushes.length, pushesBefore);
    assert.ok(isGuardEntry(win.history.state));
  });
}

console.log(`\n${checks - failures}/${checks} back-navigation checks passed`);
if (failures > 0) process.exit(1);
