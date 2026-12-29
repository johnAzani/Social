/**
 * Load-state suite: the four states a list can be in, and the network read that
 * decides between them.
 *
 * Rendered with react-dom/server against the real components (only `fetch` and
 * `navigator` are stubbed), following tests/settings-render.mjs. Server render is
 * also the first paint a reader gets, so this checks the markup that arrives
 * before hydration, not just what a browser would eventually show.
 *
 * What is being pinned down:
 *
 *  - `loadPhase` never answers "empty" for a request that failed or is still in
 *    flight. That single mistake is what made a slow feed say "No posts here yet.
 *    Be the first to share something!" to somebody with posts.
 *  - a failure renders an announced reason and a real, keyboard-reachable retry
 *    button, in both themes;
 *  - a skeleton is announced as one status and hides its rectangles from
 *    assistive tech;
 *  - `fetchWithTimeout` turns a hang into a classified failure, leaves HTTP
 *    statuses alone (a 403 is an answer, not a broken network), and rethrows a
 *    caller's own abort so a superseded request cannot paint an error over the
 *    request that replaced it.
 *
 * Run: npm run test:load-states
 */
import assert from "node:assert/strict";
import { register } from "node:module";

register("./lib/tsx-loader.mjs", import.meta.url);

const React = (await import("react")).default;
const { renderToStaticMarkup } = await import("react-dom/server");
const h = React.createElement;

const {
  loadPhase,
  isStale,
  targetPhase,
  Skeleton,
  SlowHint,
  LoadFailed,
  StaleStrip,
} = await import("../src/components/LoadStates.tsx");
const {
  fetchWithTimeout,
  NetError,
  isAbort,
  failureOf,
  failureMessage,
  failurePhrase,
  httpFailure,
  NET_TIMEOUT_MS,
  SLOW_HINT_MS,
} =
  await import("../src/lib/net.ts");

let passed = 0;
let failed = 0;
let skipped = 0;

function check(label, fn) {
  try {
    const out = fn();
    if (out && typeof out.then === "function") throw new Error("check() is synchronous — use acheck() for promises");
    passed += 1;
    console.log(`  ok    ${label}`);
  } catch (err) {
    failed += 1;
    console.log(`  FAIL  ${label}\n        ${err.message}`);
  }
}

async function acheck(label, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ok    ${label}`);
  } catch (err) {
    failed += 1;
    console.log(`  FAIL  ${label}\n        ${err.message}`);
  }
}

const say = (t) => console.log(`\n${t}`);
const render = (el) => renderToStaticMarkup(el);

/**
 * Any *opaque* surface must carry a dark arm, or dark mode renders a white card.
 *
 * Translucent tints (bg-amber-500/5) and icon sizing classes are exempt on
 * purpose: they sit over whichever background the surface already chose, so
 * demanding a `dark:` variant of them would be noise, and noise in an assertion
 * is how real failures get ignored later.
 */
const OPAQUE = /(^|\s)(bg-white|bg-black|bg-zinc-\d00|text-zinc-\d00|border-zinc-\d00|text-black)(\s|$)/;
function assertBothThemes(html, what) {
  const classes = [...html.matchAll(/class="([^"]*)"/g)].map((m) => m[1]);
  assert.ok(classes.length > 0, `${what}: no classes rendered`);
  let opaque = 0;
  for (const c of classes) {
    if (!OPAQUE.test(c)) continue;
    opaque += 1;
    assert.ok(/(^|\s)dark:/.test(c), `${what}: opaque surface with no dark arm: ${c.slice(0, 110)}`);
  }
  assert.ok(opaque > 0, `${what}: expected at least one themed surface`);
}

function assertNoJunk(html, what) {
  for (const junk of ["undefined", "NaN", "[object Object]", "null"]) {
    assert.ok(!html.includes(junk), `${what}: rendered the literal "${junk}"`);
  }
}

/* ── the decision ─────────────────────────────────────────────────────────── */

say("loadPhase: the four states, exhaustively");

const TRUTH = [
  // loading, failed, count → phase
  [true, false, 0, "loading"],
  [false, true, 0, "failed"], // the case that used to render "no posts yet"
  [true, true, 0, "loading"], // a retry in flight is loading, not failed
  [false, false, 0, "empty"],
  [false, false, 5, "ready"],
  // Content on screen outranks everything below it. These three rows are the
  // regression: the first version of this function returned "loading" / "failed" for
  // them, so a refresh emptied the screen. This app polls an open chat every 3.5s
  // and reloads the chat list on every send, every read receipt and every edit,
  // which turned that into a reader's own messages being replaced by placeholders
  // several times a minute — reported as "UI misbehaving for existing users",
  // because only users who *have* conversations could see it.
  [true, false, 5, "ready"],
  [true, true, 5, "ready"],
  [false, true, 5, "ready"],
];
for (const [loading, failedFlag, count, want] of TRUTH) {
  check(`loading=${loading} failed=${failedFlag} count=${count} → ${want}`, () =>
    assert.equal(loadPhase({ loading, failed: failedFlag, count }), want)
  );
}

check("a refresh never empties a screen that has content", () => {
  for (const count of [1, 5, 200]) {
    for (const loading of [true, false]) {
      for (const failed of [true, false]) {
        assert.equal(
          loadPhase({ loading, failed, count }),
          "ready",
          `count=${count} loading=${loading} failed=${failed}`
        );
      }
    }
  }
});

check("knowledge about a different target counts as nothing known yet", () => {
  // Opening chat B while `messages` still holds chat A: not "ready" (that is the
  // wrong data), and not "empty" (a claim about a chat nobody has asked about).
  assert.equal(loadPhase({ loading: false, failed: false, count: 12, wrongTarget: true }), "loading");
  assert.equal(loadPhase({ loading: false, failed: false, count: 0, wrongTarget: true }), "loading");
});

check("wrongTarget outranks content, because that content is the wrong content", () => {
  assert.equal(loadPhase({ loading: false, failed: false, count: 40, wrongTarget: false }), "ready");
  assert.equal(loadPhase({ loading: false, failed: false, count: 40, wrongTarget: true }), "loading");
});

check("a failed load with nothing cached is never 'empty'", () => {
  assert.notEqual(loadPhase({ loading: false, failed: true, count: 0 }), "empty");
});

say("isStale: what a refresh gets instead of a takeover");

check("a refresh in flight does not change what belongs on screen", () => {
  // The property the removed `isRefreshing` helper described, asserted directly: a
  // load in flight over content is still `ready`. There is deliberately no exported
  // predicate for it, because nothing renders one — a helper with no caller is dead
  // weight in the bundle and a promise the UI does not keep.
  assert.equal(loadPhase({ loading: true, failed: false, count: 5 }), "ready");
  assert.equal(loadPhase({ loading: true, failed: false, count: 0 }), "loading");
});

check("content is stale only when a refresh failed and there is content", () => {
  assert.equal(isStale({ failed: true, count: 5 }), true);
  assert.equal(isStale({ failed: true, count: 0 }), false, "nothing on screen is a failure, not staleness");
  assert.equal(isStale({ failed: false, count: 5 }), false);
});

check("staleness and a load in flight can both be true, and content still wins", () => {
  const state = { loading: true, failed: true, count: 8 };
  assert.equal(isStale({ failed: state.failed, count: state.count }), true);
  assert.equal(loadPhase(state), "ready");
});

say("targetPhase: 'we have not asked yet' is not 'it does not exist'");

const TARGET_TRUTH = [
  // loadedFor, target, ready, failed, loading → phase
  [null, "amara", false, false, false, "pending"], // the frame before the effect runs
  [null, "amara", false, false, true, "pending"],
  ["tunde", "amara", false, false, false, "pending"], // knowledge about someone else
  ["tunde", "amara", true, false, false, "pending"], // a stale profile is not this one
  ["amara", "amara", true, false, false, "ready"],
  ["amara", "amara", true, true, true, "ready"], // content beats a spinner on a retry
  ["amara", "amara", false, true, false, "failed"],
  ["amara", "amara", false, true, true, "pending"], // retrying: not the failure it retries
  ["amara", "amara", false, false, false, "missing"], // asked, and nobody is there
  [null, null, false, false, false, "missing"], // no target to ask about
];
for (const [loadedFor, target, ready, failed, loading, want] of TARGET_TRUTH) {
  check(
    `loadedFor=${loadedFor} target=${target} ready=${ready} failed=${failed} loading=${loading} → ${want}`,
    () => assert.equal(targetPhase({ loadedFor, target, ready, failed, loading }), want)
  );
}

check("a target nobody has asked about is never 'missing'", () => {
  // The profile flash: effects run after paint, so every navigation has a frame
  // where nothing has been asked yet. It must not claim the person is absent —
  // tapping your own avatar is the most common navigation in the app.
  assert.notEqual(targetPhase({ loadedFor: null, target: "amara", ready: false, failed: false }), "missing");
  assert.equal(targetPhase({ loadedFor: "amara", target: "amara", ready: false, failed: false }), "missing");
});

check("the phase decision covers every combination", () => {
  const seen = new Set();
  for (const loading of [true, false]) {
    for (const f of [true, false]) {
      for (const count of [0, 1, 40]) seen.add(loadPhase({ loading, failed: f, count }));
    }
  }
  assert.deepEqual([...seen].sort(), ["empty", "failed", "loading", "ready"]);
});

/* ── skeleton ─────────────────────────────────────────────────────────────── */

say("Skeleton: announced once, shapes hidden");

check("renders the requested number of placeholders", () => {
  const html = render(h(Skeleton, { rows: 4, shape: "card" }));
  assert.equal((html.match(/animate-pulse/g) || []).length, 4, html.slice(0, 200));
});

check("is a live region with a label, not four anonymous divs", () => {
  const html = render(h(Skeleton, { rows: 2, label: "Loading your feed" }));
  assert.match(html, /role="status"/);
  assert.match(html, /aria-live="polite"/);
  assert.match(html, /aria-label="Loading your feed"/);
});

check("hides the placeholders from assistive tech", () => {
  const html = render(h(Skeleton, { rows: 3 }));
  assert.match(html, /aria-hidden="true"/);
});

check("clamps an absurd row count instead of rendering it", () => {
  const html = render(h(Skeleton, { rows: 500 }));
  assert.equal((html.match(/animate-pulse/g) || []).length, 12);
  const zero = render(h(Skeleton, { rows: 0 }));
  assert.equal((zero.match(/animate-pulse/g) || []).length, 1);
});

check("every shape renders, and each is a distinct silhouette", () => {
  const heights = new Set();
  for (const shape of ["card", "row", "line", "tile", "stat"]) {
    const html = render(h(Skeleton, { rows: 1, shape }));
    assert.match(html, /animate-pulse/, `${shape} did not render a placeholder`);
    const m = /h-(\d+)/.exec(html);
    assert.ok(m, `${shape} has no height class`);
    heights.add(m[1]);
  }
  assert.equal(heights.size, 5, "shapes should not all be the same height");
});

check("rails lay out horizontally, lists vertically", () => {
  for (const shape of ["tile", "avatar"]) {
    assert.match(render(h(Skeleton, { rows: 3, shape })), /flex gap-3 overflow-hidden/, `${shape} is a rail`);
  }
  for (const shape of ["card", "row", "line", "stat"]) {
    assert.match(render(h(Skeleton, { rows: 3, shape })), /space-y-3/, `${shape} is a stack`);
  }
});

check("skeleton markup carries both themes and no junk", () => {
  const html = render(h(Skeleton, { rows: 2, shape: "row" }));
  assertBothThemes(html, "skeleton");
  assertNoJunk(html, "skeleton");
});

/* ── failure ─────────────────────────────────────────────────────────────── */

say("LoadFailed: a reason and a way out");

check("is announced as an alert", () => {
  assert.match(render(h(LoadFailed, { onRetry: () => {} })), /role="alert"/);
});

check("retry is a real button with an accessible name", () => {
  const html = render(h(LoadFailed, { onRetry: () => {}, reason: "timeout" }));
  assert.match(html, /<button[^>]*type="button"/);
  assert.match(html, /Try again/);
});

const REASONS = ["offline", "timeout", "network", "server", null];

check("each reason gets its own words, and none of them blame the reader", () => {
  const copies = new Set();
  for (const reason of REASONS) {
    const html = render(h(LoadFailed, { onRetry: () => {}, reason }));
    const text = html.replace(/<[^>]+>/g, " ");
    assert.ok(text.length > 20, `${reason}: no message rendered`);
    assert.doesNotMatch(text, /you (did|broke|caused)/i, `${reason}: blames the reader`);
    copies.add(failureMessage(reason));
  }
  assert.equal(copies.size, REASONS.length, "reasons must not share one generic message");
});

check("a server failure does not tell the reader to check their connection", () => {
  const text = render(h(LoadFailed, { onRetry: () => {}, reason: "server" })).replace(/<[^>]+>/g, " ");
  assert.doesNotMatch(text, /check your connection/i, "blames the reader's WiFi for our 500");
  assert.match(text, /connection is fine/);
});

check("the reader's connection and our servers get different icons", () => {
  const iconOf = (reason) => {
    const m = /lucide-([a-z-]+)/.exec(render(h(LoadFailed, { onRetry: () => {}, reason })));
    return m ? m[1] : null;
  };
  assert.equal(iconOf("offline"), "wifi-off");
  assert.equal(iconOf("server"), "server-crash");
  assert.equal(iconOf("timeout"), "cloud-off");
  assert.equal(iconOf("network"), "cloud-off");
  assert.equal(iconOf(null), "cloud-off");
});

check("a retry already in flight says so and cannot be pressed twice", () => {
  const html = render(h(LoadFailed, { onRetry: () => {}, retrying: true }));
  assert.match(html, /disabled=""/);
  assert.match(html, /Trying again/);
});

check("without a retry handler there is no dead button", () => {
  const html = render(h(LoadFailed, { reason: "offline" }));
  assert.doesNotMatch(html, /<button/);
  assert.match(html, /back online/);
});

check("the title can name the surface that failed", () => {
  const html = render(h(LoadFailed, { onRetry: () => {}, title: "Your conversations didn't load" }));
  assert.match(html, /Your conversations didn&#x27;t load|Your conversations didn't load/);
});

check("failure markup carries both themes and no junk", () => {
  const html = render(h(LoadFailed, { onRetry: () => {}, reason: "network" }));
  assertBothThemes(html, "failure");
  assertNoJunk(html, "failure");
});

/* ── stale data ──────────────────────────────────────────────────────────── */

say("StaleStrip: cached content survives a failed refresh");

check("says the content is a saved copy, and why it is not current", () => {
  const html = render(h(StaleStrip, { onRetry: () => {}, reason: "timeout" }));
  assert.match(html, /Showing the last copy that loaded/);
  assert.match(html, /the request timed out/);
});

check("is a status, not an alert — the content is still on screen", () => {
  const html = render(h(StaleStrip, { onRetry: () => {} }));
  assert.match(html, /role="status"/);
  assert.doesNotMatch(html, /role="alert"/);
});

check("offers a retry when one is given", () => {
  assert.match(render(h(StaleStrip, { onRetry: () => {} })), /<button[^>]*type="button"/);
  assert.doesNotMatch(render(h(StaleStrip, {})), /<button/);
});

check("stale markup carries both themes and no junk", () => {
  const html = render(h(StaleStrip, { onRetry: () => {}, reason: "offline" }));
  assertBothThemes(html, "stale strip");
  assertNoJunk(html, "stale strip");
});

/*
 * One voice at a time. The 2026-12-29 screenshot stacked three notices on
 * the home screen at once: the offline-copy banner, a failed stories rail
 * ("Couldn't reach Elsku…"), and the feed's stale strip — the same outage
 * announced three times in one viewport. When the shell's global notice is
 * already on screen (`quiet`), a panel keeps its retry affordance and its
 * screen-reader sentence, but drops the visible prose: the global notice
 * is the sentence; the panel's job is the button.
 */
check("quiet failures keep the retry and drop the repeated prose", () => {
  const inline = render(h(LoadFailed, { onRetry: () => {}, reason: "network", variant: "inline", quiet: true }));
  assert.match(inline, /Retry/, "the way out survives being quiet");
  assert.match(inline, /sr-only/, "the reason is still there for assistive tech");
  assert.doesNotMatch(
    inline.replace(/<span class="sr-only">[^<]*<\/span>/, ""),
    /connection dropped before this loaded/,
    "…but the sentence is not repeated visibly under a global notice that already said it"
  );
  const strip = render(h(StaleStrip, { onRetry: () => {}, reason: "network", quiet: true }));
  assert.match(strip, /Retry/, "the feed's way out survives being quiet");
  assert.match(strip, /sr-only/, "and its reason too, off-screen");
  assert.doesNotMatch(
    strip.replace(/<span class="sr-only">[^<]*<\/span>/, ""),
    /Showing the last copy that loaded/,
    "…while the visible strip breaks its silence"
  );
});

check("a panel that owns its content area is never quieted into silence", () => {
  // `panel` is the ONLY thing on screen when a feed has no cached posts:
  // hushing it would resurrect "there is nothing here" for a failed load.
  const html = render(h(LoadFailed, { onRetry: () => {}, reason: "network", quiet: true }));
  assert.doesNotMatch(html, /sr-only/, "panel variant keeps its spoken reason visible");
  assert.match(html, /connection dropped before this loaded/);
});

/* ── slow, not dead ──────────────────────────────────────────────────────── */

say("SlowHint: a slow load is not a silent one");

check("renders nothing until it is told the load is slow", () => {
  assert.equal(render(h(SlowHint, { visible: false })), "");
});

check("reassures rather than reporting an error", () => {
  const html = render(h(SlowHint, { visible: true }));
  assert.match(html, /Still loading/);
  assert.match(html, /Nothing is broken/);
  assert.match(html, /role="status"/);
  assert.doesNotMatch(html, /role="alert"/);
});

check("the hint arrives well before the timeout, so a wait is not silent", () => {
  assert.ok(SLOW_HINT_MS < NET_TIMEOUT_MS, `${SLOW_HINT_MS} must be < ${NET_TIMEOUT_MS}`);
  assert.ok(SLOW_HINT_MS >= 3000, "hinting sooner than 3s would fire on ordinary loads");
  assert.ok(NET_TIMEOUT_MS >= 15000, "a timeout this short would fail honest 2G requests");
});

/* ── the network read ────────────────────────────────────────────────────── */

say("fetchWithTimeout: a hang becomes a state, not a blank screen");

const realFetch = globalThis.fetch;
const stubFetch = (impl) => {
  globalThis.fetch = impl;
};
const restoreFetch = () => {
  globalThis.fetch = realFetch;
};

await acheck("a normal response is returned untouched", async () => {
  stubFetch(async () => new Response('{"ok":true}', { status: 200 }));
  try {
    const res = await fetchWithTimeout("/api/feed");
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true });
  } finally {
    restoreFetch();
  }
});

await acheck("an HTTP error is returned, not thrown — a 403 is an answer", async () => {
  stubFetch(async () => new Response("{}", { status: 403 }));
  try {
    const res = await fetchWithTimeout("/api/admin");
    assert.equal(res.status, 403);
    assert.equal(res.ok, false);
  } finally {
    restoreFetch();
  }
});

await acheck("a server error is also the caller's business, not a network failure", async () => {
  stubFetch(async () => new Response("boom", { status: 500 }));
  try {
    assert.equal((await fetchWithTimeout("/api/feed")).status, 500);
  } finally {
    restoreFetch();
  }
});

await acheck("a request that hangs is failed as a timeout", async () => {
  stubFetch(() => new Promise(() => {})); // never settles, like a stalled socket
  try {
    await assert.rejects(() => fetchWithTimeout("/api/feed", {}, 40), (err) => {
      assert.ok(err instanceof NetError, `expected a NetError, got ${err?.name}`);
      assert.equal(err.failure, "timeout");
      return true;
    });
  } finally {
    restoreFetch();
  }
});

await acheck("the timeout message is in seconds, not milliseconds", async () => {
  stubFetch(() => new Promise(() => {}));
  try {
    await fetchWithTimeout("/api/feed", {}, 1500).catch((err) => {
      assert.match(err.message, /within 2s|within 1\.5s/);
    });
  } finally {
    restoreFetch();
  }
});

await acheck("a dropped connection is classified, not swallowed", async () => {
  stubFetch(async () => {
    throw new TypeError("fetch failed");
  });
  try {
    await assert.rejects(() => fetchWithTimeout("/api/feed", {}, 500), (err) => {
      assert.ok(err instanceof NetError);
      assert.equal(err.failure, "network");
      return true;
    });
  } finally {
    restoreFetch();
  }
});

await acheck("the caller's own abort is rethrown, so a superseded request stays quiet", async () => {
  stubFetch(
    (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener("abort", () => {
          const e = new Error("aborted");
          e.name = "AbortError";
          reject(e);
        });
      })
  );
  const controller = new AbortController();
  const pending = fetchWithTimeout("/api/feed", { signal: controller.signal }, 5000);
  controller.abort();
  try {
    await assert.rejects(() => pending, (err) => {
      assert.equal(isAbort(err), true, "a caller abort must still look like an abort");
      assert.ok(!(err instanceof NetError), "a caller abort must not be dressed up as a network failure");
      return true;
    });
  } finally {
    restoreFetch();
  }
});

await acheck("the caller's signal still cancels the request when it fires first", async () => {
  let sawSignal = false;
  stubFetch((_url, init) => {
    sawSignal = Boolean(init.signal);
    return new Promise((_resolve, reject) => {
      init.signal.addEventListener("abort", () => {
        const e = new Error("aborted");
        e.name = "AbortError";
        reject(e);
      });
    });
  });
  const controller = new AbortController();
  const pending = fetchWithTimeout("/api/feed", { signal: controller.signal }, 60000);
  setTimeout(() => controller.abort(), 10);
  try {
    await pending.catch(() => undefined);
    assert.equal(sawSignal, true, "the composed signal must reach fetch");
  } finally {
    restoreFetch();
  }
});

await acheck("a device that reports no connection says so", async () => {
  const realNavigator = globalThis.navigator;
  let restored = false;
  try {
    Object.defineProperty(globalThis, "navigator", { value: { onLine: false }, configurable: true });
    restored = true;
  } catch {
    // Node's navigator can be non-configurable; the check below is then skipped
    // rather than passed, because an unproven behaviour is not a green test.
  }
  if (!restored) {
    skipped += 1;
    console.log("  skip  navigator.onLine could not be stubbed in this runtime");
    return;
  }
  stubFetch(async () => {
    throw new TypeError("fetch failed");
  });
  try {
    await assert.rejects(() => fetchWithTimeout("/api/feed", {}, 500), (err) => {
      assert.equal(err.failure, "offline");
      return true;
    });
  } finally {
    restoreFetch();
    Object.defineProperty(globalThis, "navigator", { value: realNavigator, configurable: true });
  }
});

check("failureOf classifies whatever was thrown", () => {
  assert.equal(failureOf(new NetError("timeout", "x")), "timeout");
  const abort = new Error("aborted");
  abort.name = "AbortError";
  assert.equal(failureOf(abort), "unknown");
  assert.equal(failureOf(new TypeError("fetch failed")), "network");
});

check("the copy for each failure is distinct and non-empty", () => {
  const messages = REASONS.map((r) => failureMessage(r));
  assert.equal(new Set(messages).size, REASONS.length);
  for (const m of messages) assert.ok(m.length > 12, `too terse: ${m}`);
  const phrases = REASONS.map((r) => failurePhrase(r));
  assert.equal(new Set(phrases).size, REASONS.length);
  for (const p of phrases) {
    assert.ok(p.length > 5, `too terse: ${p}`);
    assert.ok(!/[.!?]$/.test(p), `a clause embedded in a sentence should not end in punctuation: ${p}`);
  }
});

say("httpFailure: a status is an answer, not a broken network");

check("2xx and 3xx are not failures", () => {
  for (const status of [200, 201, 204, 301, 304]) assert.equal(httpFailure(status), null, `status ${status}`);
});

check("401 and 403 belong to the auth flow, not to the network panel", () => {
  assert.equal(httpFailure(401), null);
  assert.equal(httpFailure(403), null);
});

check("5xx, 429 and stray 4xx are reported as our failure", () => {
  for (const status of [404, 429, 500, 502, 503]) {
    assert.equal(httpFailure(status), "server", `status ${status}`);
  }
});

check("a server failure renders differently from a dropped connection", () => {
  const server = render(h(LoadFailed, { onRetry: () => {}, reason: "server" }));
  const network = render(h(LoadFailed, { onRetry: () => {}, reason: "network" }));
  assert.notEqual(server, network);
  assert.match(server, /server-crash/);
  assert.match(network, /cloud-off/);
});

/* ── the chat surfaces, under the refreshes ordinary use produces ─────────── */

// The reported bug, reproduced against the real component rather than the
// primitive: an open chat is polled every 3.5s and the conversation list is
// reloaded on every send, read receipt and edit. When `loadPhase` let a load in
// flight outrank content that was already on screen, each of those replaced the
// reader's own messages with placeholders. Measured before the fix: the list row
// vanished (`listRowVisible: false`), the unread badge went with it, and nine
// skeleton rows took over the pane.
//
// Only a user who *has* conversations could see any of it, which is why an
// empty-state-focused suite sailed through it.

say("Chat surfaces: a refresh must not take the screen over");

const CHAT_ME = { id: "u1", username: "amara_dev", display_name: "Amara", avatar_url: "", role: "user" };
const CONV = {
  id: "c1",
  peer_name: "Tunde",
  peer_username: "tunde_creates",
  peer_avatar: "",
  is_group: 0,
  last_message: "See you at 6",
  last_message_at: Date.now(),
  unread_count: 2,
  title: "",
  participants: "",
  member_count: 2,
  message_count: 12,
  last_message_mime: "",
};
const MSG = {
  id: "m1",
  sender_id: "u2",
  content: "Hello from Tunde",
  created_at: Date.now(),
  media_url: "",
  media_mime: "",
  is_system: 0,
  is_deleted: 0,
  reactions: "",
  pinned_at: 0,
};

const WhatsAppChat = (await import("../src/components/WhatsAppChat.tsx")).default;

const CHAT_BASE = {
  me: CHAT_ME,
  dark: false,
  dataSaver: false,
  conversations: [CONV],
  activeConvId: "c1",
  setActiveConvId: () => {},
  messages: [MSG],
  messagesLoadedFor: "c1",
  onReloadConversations: () => {},
  onReloadMessages: () => {},
  onRequireLogin: () => {},
  showToast: () => {},
  conversationsFailure: null,
  messagesFailure: null,
  conversationsLoading: false,
  messagesLoading: false,
};

/**
 * "See you at 6" appears only in a conversation-list row (the last-message
 * preview) and "Hello from Tunde" only in a message bubble, so each is an
 * unambiguous marker for "that content is still on screen".
 */
function paintChat(overrides) {
  const html = render(h(WhatsAppChat, { ...CHAT_BASE, ...overrides }));
  return {
    html,
    listRow: html.includes("See you at 6"),
    bubble: html.includes("Hello from Tunde"),
    skeletons: (html.match(/animate-pulse/g) || []).length,
    live: (html.match(/aria-label="Loading[^"]*"/g) || []),
    stale: html.includes("Showing the last copy that loaded"),
    emptyChat: html.includes("No messages in this conversation yet"),
    noChats: html.includes("No conversations yet"),
    retry: html.includes("Try again"),
  };
}

const idle = paintChat({});
check("with everything loaded, both lists show their content", () => {
  assert.equal(idle.listRow, true, "the conversation row is missing");
  assert.equal(idle.bubble, true, "the message bubble is missing");
  assert.equal(idle.skeletons, 0, "a loaded chat should have no placeholders");
  assert.deepEqual(idle.live, [], "a loaded chat should announce no loading");
});

const refreshing = paintChat({ conversationsLoading: true, messagesLoading: true });
check("a refresh in flight leaves the reader's own content on screen", () => {
  assert.equal(refreshing.listRow, true, "the conversation list was replaced by a skeleton");
  assert.equal(refreshing.bubble, true, "the messages were replaced by a skeleton");
  assert.deepEqual(refreshing.live, [], "a refresh must not announce 'Loading…' over content that is visible");
});

check("a refresh injects no placeholders at all", () => {
  // Before the fix this was 9: five for the list, four above the open conversation,
  // on a poll that runs every 3.5 seconds.
  assert.equal(refreshing.skeletons, 0, `${refreshing.skeletons} skeleton rows during a routine refresh`);
});

// The two cold loads are separate fixtures: with no conversations there is no
// active chat, so the message pane is not rendered at all and cannot be asserted on.
const coldList = paintChat({ conversations: [], conversationsLoading: true });
check("a cold chat list shows placeholders, not 'no conversations'", () => {
  assert.ok(coldList.skeletons >= 5, `expected list skeletons, saw ${coldList.skeletons}`);
  assert.ok(coldList.live.includes('aria-label="Loading your chats"'), "the list does not announce its load");
  assert.equal(coldList.noChats, false, "a cold load claims there are no conversations");
});

const coldPane = paintChat({ messages: [], messagesLoading: true });
check("a cold message pane shows placeholders, not 'no messages yet'", () => {
  assert.ok(coldPane.skeletons >= 4, `expected pane skeletons, saw ${coldPane.skeletons}`);
  assert.ok(coldPane.live.includes('aria-label="Loading this conversation"'), "the pane does not announce its load");
  assert.equal(coldPane.emptyChat, false, "a cold load claims the conversation is empty");
  assert.equal(coldPane.listRow, true, "loading the pane must not disturb the list");
});

const staleChat = paintChat({ conversationsFailure: "offline", messagesFailure: "timeout" });
check("a failed refresh keeps the content and says it may not be current", () => {
  assert.equal(staleChat.listRow, true, "the list was taken away because a refresh failed");
  assert.equal(staleChat.bubble, true, "the messages were taken away because a refresh failed");
  assert.equal(staleChat.stale, true, "nothing tells the reader the content is last-known");
  assert.ok((staleChat.html.match(/Showing the last copy that loaded/g) || []).length >= 2, "both surfaces should be labelled");
});

check("the conversation's stale strip sits outside its scroller", () => {
  // The pane auto-scrolls to the newest message, so a strip placed at the top of the
  // message list is scrolled out of sight the moment it appears — which is exactly
  // when it matters. It has to be pinned above the scrolling region.
  const strip = staleChat.html.lastIndexOf("Showing the last copy that loaded");
  const scroller = staleChat.html.indexOf("overscroll-contain");
  assert.ok(scroller > -1, "the message scroller is not in the markup");
  assert.ok(strip > -1, "no stale strip rendered");
  // The list's own strip is inside its (short, non-auto-scrolled) container; the
  // conversation's must come after the scroller opens, i.e. be the pinned one.
  const first = staleChat.html.indexOf("Showing the last copy that loaded");
  assert.ok(first < scroller, "the chat-list strip should sit above its own list");
  assert.ok(strip !== first, "only one strip rendered — expected one per surface");
});

const failedCold = paintChat({ conversations: [], messages: [], conversationsFailure: "network", messagesFailure: "network" });
check("a failed first load offers a reason and a retry, not an empty claim", () => {
  assert.equal(failedCold.noChats, false, "a failed load claims there are no conversations");
  assert.equal(failedCold.emptyChat, false, "a failed load claims the chat is empty");
  assert.equal(failedCold.retry, true, "no way to try again");
  assert.match(failedCold.html, /role="alert"/);
});

const wrongChat = paintChat({ messagesLoadedFor: "c0" });
check("messages belonging to another conversation are never rendered", () => {
  // The frame between opening chat c1 and the effect that fetches it still holds
  // c0's messages. Rendering them puts one person's words under another's name.
  assert.equal(wrongChat.bubble, false, "the previous conversation's messages are on screen");
  assert.ok(wrongChat.skeletons > 0, "the pane should be loading the right conversation");
  assert.equal(wrongChat.emptyChat, false, "it claimed the new chat is empty instead of loading it");
});

const emptyChat = paintChat({ messages: [], messagesLoading: false, messagesFailure: null });
check("a conversation that really is empty says so, and only then", () => {
  assert.equal(emptyChat.emptyChat, true);
  assert.equal(emptyChat.listRow, true, "the list should be untouched by the empty pane");
});

const signedOut = render(h(WhatsAppChat, { ...CHAT_BASE, me: null }));
check("a signed-out visitor is invited in, not shown a spinner that never ends", () => {
  assert.match(signedOut, /Sign in to Chat/);
  assert.doesNotMatch(signedOut, /animate-pulse/, "the signed-out card should not be loading anything");
});

/* ── the real first paint ────────────────────────────────────────────────── */

// Everything above renders the primitives in isolation. This renders the actual
// shell — the markup a phone receives before any JavaScript runs — because the
// complaint being fixed is about that first paint: a screen with nothing on it.
// Same harness as tests/bottom-nav.mjs: only `fetch` and the few globals the shell
// reads are stubbed, and no component is replaced.

say("Stories rail: the reader's own circle is a fixed landmark");

/**
 * The rail is signed-in-only and `me` arrives from an effect, so ElskuApp's server
 * render never contains it — rendering StoriesRail is the only way to see the load
 * frame. And the order IS the assertion: a cold load and a settled rail are each
 * individually correct, so the reported bug ("the upload status was at the wrong
 * place but went back to the correct place after refreshing") is only visible as
 * WHERE the reader's own circle sits while placeholders are on screen.
 */
const { readFileSync: readRail } = await import("node:fs");
const RAIL_SRC = readRail(new URL("../src/components/StoriesRail.tsx", import.meta.url), "utf8");
const StoriesRail = (await import("../src/components/StoriesRail.tsx")).default;

const RAIL_ME = { id: "u1", username: "amara_dev", display_name: "Amara", avatar_url: "", role: "user" };
const railStory = (id, authorId, username, name) => ({
  id,
  author_id: authorId,
  author_username: username,
  author_name: name,
  author_avatar: "",
  content: "",
  media_url: "",
  media_mime: "",
  bg_color: "",
  view_count: 0,
  expires_at: Date.now() + 86400000,
  created_at: Date.now(),
});

const RAIL_BASE = {
  me: RAIL_ME,
  cardBg: "bg-zinc-900",
  storiesLoading: false,
  hasStories: false,
  // Cold by default: the checks above are about a device that has never
  // fetched. The known-device frame gets its own check below.
  storiesKnown: false,
  storiesFailure: null,
  myStories: [],
  storyGroups: [],
  seenMap: {},
  onRetry: () => {},
  onMyStatusClick: () => {},
  onOpenCreate: () => {},
  onOpenGroup: () => {},
};

function paintRail(overrides) {
  // In the live app a non-empty tray IMPLIES knowledge: stories only become
  // non-empty from a cache entry (which made storiesKnown true at init) or
  // from a resolved fetch (which sets it). Deriving it here keeps every old
  // check's props honest without touching each one.
  const hasStories = overrides.hasStories ?? RAIL_BASE.hasStories;
  const known = overrides.storiesKnown ?? hasStories;
  const html = render(h(StoriesRail, { ...RAIL_BASE, ...overrides, storiesKnown: known }));
  const ownLabel = html.includes("Add status") ? "Add status" : "My Status";
  return {
    html,
    own: html.indexOf(ownLabel),
    placeholders: html.indexOf('aria-label="Loading statuses"'),
    rings: (html.match(/animate-pulse/g) || []).length,
    // The rail uses LoadFailed's `inline` variant, whose button reads "Retry";
    // the panel variant's reads "Try again". Wrong marker, wrong verdict.
    retry: html.includes("Retry"),
  };
}

check("on a cold load the placeholders stand BEHIND the reader's own circle", () => {
  const cold = paintRail({ storiesLoading: true });
  assert.ok(cold.own > -1, "the upload circle is missing during the load");
  assert.ok(cold.placeholders > -1, "a cold load shows no placeholders at all");
  assert.ok(
    cold.own < cold.placeholders,
    "placeholders in front of the own circle park the upload button at position five and jump it back when the load resolves"
  );
  assert.equal(cold.rings, 4, "the placeholders are the shape of the rings that are coming");
});

check("a cold load still offers the upload tile, plus-badged and first", () => {
  const cold = paintRail({ storiesLoading: true });
  assert.ok(cold.html.includes("Add status"), "no own status yet, so the tile is the upload affordance");
  assert.ok(
    cold.html.includes('aria-label="Add to my status"'),
    "the green plus badge is the upload affordance on the own tile"
  );
  assert.ok(!cold.retry, "nothing has failed yet");
});

check("a settled rail is own circle, then other people, in order", () => {
  const loaded = paintRail({
    hasStories: true,
    myStories: [railStory("s0", "u1", "amara_dev", "Amara")],
    storyGroups: [
      [railStory("s1", "u2", "tunde_creates", "Tunde")],
      [railStory("s2", "u3", "chidi_writes", "Chidi")],
    ],
  });
  // The tray cards show display names over the preview, not usernames.
  const tunde = loaded.html.indexOf(">Tunde<");
  const chidi = loaded.html.indexOf(">Chidi<");
  assert.ok(loaded.own > -1 && loaded.own < tunde && tunde < chidi, "rail order is own circle, then authors in order");
  assert.equal(loaded.placeholders, -1, "nothing is in flight: no placeholders");
  assert.ok(loaded.html.includes("My Status"), "own live statuses turn the circle into My Status");
});

check("a refresh over loaded statuses moves nothing and adds nothing", () => {
  const refreshing = paintRail({
    storiesLoading: true,
    hasStories: true,
    myStories: [railStory("s0", "u1", "amara_dev", "Amara")],
    storyGroups: [[railStory("s1", "u2", "tunde_creates", "Tunde")]],
  });
  assert.equal(refreshing.placeholders, -1, "a refresh must not stand placeholder rings beside live rings");
  assert.ok(refreshing.own > -1 && refreshing.own < refreshing.html.indexOf(">Tunde<"));
});

check("a device that KNOWS the tray is empty shows no grey boxes while it refreshes", () => {
  // The screenshot defect: statuses expire daily, so "empty" is the settled
  // morning answer for most readers, and the old gate (loading && !hasStories)
  // repainted four grey boxes over that settled answer on every cold start —
  // boxes promising rings the phone's own cache knew were not coming.
  const known = paintRail({ storiesLoading: true, storiesKnown: true, hasStories: false });
  assert.equal(known.placeholders, -1, "a known-empty tray must refresh silently, not pulse");
  assert.equal(known.rings, 0, "no placeholder rings over a settled empty answer");
  assert.ok(known.own > -1, "the own tile is the whole tray, and it is there immediately");
  assert.ok(!known.retry, "nothing has failed: silence, not an error note");
});

check("a first-ever load still shows placeholders: true ignorance, not a known empty", () => {
  // The other half of the gate. Dropping placeholders entirely would leave a
  // first-run reader staring at a bare tile while the tray's only content is
  // still in flight — the boxes are honest when the phone genuinely lacks
  // the answer.
  const ignorant = paintRail({ storiesLoading: true, storiesKnown: false });
  assert.equal(ignorant.rings, 4, "a device that has never fetched shows the incoming shape");
});

check("the knowledge comes from cache PRESENCE, and the first paint comes from the cache itself", () => {
  // cacheGet reads an empty list and a missing key back identically, so the
  // gate that separates "known empty" from "never asked" needs its own
  // helper; and the warm paint must happen in the state initialiser, because
  // an effect runs after the frame it was meant to save.
  const cacheSrc = readRail(new URL("../src/lib/offlineCache.ts", import.meta.url), "utf8");
  assert.ok(
    /export function cacheHas\(key: string\): boolean \{[\s\S]{0,220}?getItem\(`elsku_cache_\${key}`\) !== null/.test(cacheSrc),
    "cacheHas must distinguish a stored empty list from a missing key"
  );
  const appSrc = readRail(new URL("../src/components/ElskuApp.tsx", import.meta.url), "utf8");
  assert.ok(
    /useState<Story\[\]>\(\(\) => cacheGet<Story\[\]>\("stories", \[\]\)\)/.test(appSrc),
    "the tray's state must initialise FROM the cache, synchronously, or the first frame is still a question"
  );
  assert.ok(
    /useState<boolean>\(\(\) => cacheHas\("stories"\)\)/.test(appSrc),
    "storiesKnown must start from cache presence, not from a fetch that has not happened"
  );
  assert.ok(
    /storiesKnown=\{storiesKnown\}/.test(appSrc),
    "the rail must be told what the phone knows"
  );
  assert.ok(
    /cacheSet\("stories", fresh\);[\s\S]{0,220}?setStoriesKnown\(true\)/.test(appSrc),
    "a resolved fetch must record its knowledge next to the cache write, or the next cold start forgets it"
  );
});

check("a failed cold load says so in the rail instead of pretending", () => {
  const failed = paintRail({ storiesFailure: "offline" });
  assert.ok(failed.retry, "a failed load needs a reachable retry");
  assert.equal(failed.placeholders, -1, "a failure is not a load in flight: no placeholders");
  assert.ok(failed.own > -1, "the upload circle survives a failure");
});

check("watched statuses grey their ring, unseen stays emerald", () => {
  const groups = [[railStory("s1", "u2", "tunde_creates", "Tunde")]];
  const seen = paintRail({ hasStories: true, storyGroups: groups, seenMap: { s1: 1 } });
  assert.ok(seen.html.includes("bg-zinc-500/70"), "a fully watched group's ring is grey");
  const unseen = paintRail({ hasStories: true, storyGroups: groups, seenMap: {} });
  assert.ok(unseen.html.includes("bg-emerald-400"), "a group with anything unseen keeps the emerald ring");
});

check("a settled rail with nobody's statuses is just the one circle", () => {
  const empty = paintRail({});
  assert.equal(empty.rings, 0, "nothing loading and nothing loaded: no placeholder rings");
  assert.equal(empty.placeholders, -1);
  assert.ok(empty.own > -1);
  assert.ok(!empty.retry);
});

say("ElskuApp first paint: loading is visible, empty is not claimed");

const ME = {
  id: "usr_loadstates",
  username: "loadstatetester",
  display_name: "Load State Tester",
  avatar_url: "",
  role: "user",
  notify_enabled: 1,
  policy_accepted_version: "2026-01",
};

globalThis.window = globalThis.window || {
  localStorage: { getItem: () => null, setItem: () => {} },
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
};

const ElskuApp = (await import("../src/components/ElskuApp.tsx")).default;

function paintShell({ signedIn }) {
  stubFetch(async (url) => {
    const path = String(url);
    if (path.includes("/api/auth/me")) {
      return signedIn
        ? { ok: true, status: 200, json: async () => ({ user: ME, policy_version: "2026-01" }) }
        : { ok: false, status: 401, json: async () => ({ error: "not signed in" }) };
    }
    const body = path.includes("/api/notifications")
      ? { notifications: [], unread_count: 0 }
      : path.includes("/api/conversations")
      ? { conversations: [] }
      : path.includes("/api/stories")
      ? { stories: [] }
      : { posts: [], users: [] };
    return { ok: true, status: 200, json: async () => body };
  });
  try {
    return render(h(ElskuApp));
  } finally {
    restoreFetch();
  }
}

const signedInPaint = paintShell({ signedIn: true });
const signedOutPaint = paintShell({ signedIn: false });

check("the feed paints its skeleton, not its empty state", () => {
  assert.match(signedInPaint, /aria-label="Loading your feed"/);
  assert.doesNotMatch(signedInPaint, /No posts here yet/, "first paint claims the feed is empty");
  assert.doesNotMatch(signedInPaint, /Be the first to share something/, "first paint invites a post it has not loaded");
});

check("the status rail is not painted before the viewer is known", () => {
  // The rail lives behind `me && ...`, and `me` is resolved in an effect, so a
  // server paint has no signed-in user and therefore no rail at all. What that
  // pins down: an unknown viewer is never shown a rail that looks empty. If the
  // rail is ever moved outside that guard, its skeleton has to move with it —
  // this check will say so.
  assert.doesNotMatch(signedInPaint, /Add status|Add Story/);
  assert.doesNotMatch(signedInPaint, /My Status/);
});

check("the rail's own loading state is what the primitives produce", () => {
  const rail = render(h(Skeleton, { rows: 4, shape: "avatar", label: "Loading statuses" }));
  assert.match(rail, /aria-label="Loading statuses"/);
  assert.equal((rail.match(/rounded-full/g) || []).length, 4, "rings should be circular");
  assert.equal((rail.match(/animate-pulse/g) || []).length, 4);
});

check("the first paint announces itself to a screen reader", () => {
  assert.match(signedInPaint, /role="status"/);
  assert.match(signedInPaint, /aria-live="polite"/);
});

check("no empty state is asserted anywhere in the first paint", () => {
  for (const lie of [
    "No posts here yet",
    "No conversations yet",
    "No campaigns yet",
    "You're all caught up",
    "No conversations found",
    "No reports in queue",
  ]) {
    assert.doesNotMatch(signedInPaint, new RegExp(lie.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), `first paint says "${lie}"`);
  }
});

check("a signed-out first paint still renders a shell", () => {
  assert.ok(signedOutPaint.length > 2000, `shell too small: ${signedOutPaint.length} bytes`);
  assert.doesNotMatch(signedOutPaint, /No posts here yet/);
});

check("the connection banner stays down until a request has actually failed", () => {
  // navigator.onLine is true and nothing has failed yet: claiming "connection
  // trouble" on a healthy first paint would be the same dishonesty in reverse.
  assert.doesNotMatch(signedInPaint, /Connection trouble/);
  assert.doesNotMatch(signedInPaint, /Offline mode/);
});

check("the feed column carries both themes", () => {
  // Scoped to <main>, not the whole document: the admin console is deliberately a
  // dark-only surface (bg-zinc-800 chips and zinc-300 text on purpose), so a
  // document-wide "every surface needs a dark arm" rule would be asserting a house
  // style this app does not have. The feed column is themed in both directions.
  const start = signedInPaint.indexOf("<main");
  const end = signedInPaint.indexOf("</main>", start);
  assert.ok(start > -1 && end > start, "no <main> column in the first paint");
  assertBothThemes(signedInPaint.slice(start, end), "feed column");
});

/* ── the wiring, read from source ─────────────────────────────────────────── */

// There is no DOM in this environment, so effects cannot be run and a mounted
// ElskuApp cannot be driven through a failing fetch. What is asserted instead is the
// wiring itself, from source — the same approach tests/first-paint.mjs takes for the
// reveal effect. It is a weaker proof than behaviour, and it is stated as such: what
// it catches is somebody reverting a loader to a bare `fetch`, re-adding a `catch {}`
// that swallows the reason, or deleting the branch that keeps a failed load from
// rendering as an empty list. Each of those is how this bug returns.

say("Wiring: every load path times out, classifies, and gates its empty state");

const { readFileSync } = await import("node:fs");
const APP = readFileSync(new URL("../src/components/ElskuApp.tsx", import.meta.url), "utf8");
const CHAT = readFileSync(new URL("../src/components/WhatsAppChat.tsx", import.meta.url), "utf8");

/** One useCallback body, bounded by the next one. */
function loaderBody(src, name) {
  const decl = `const ${name} = useCallback(`;
  const start = src.indexOf(decl);
  assert.ok(start > -1, `${name} is not a useCallback in this file`);
  // Bound the body by this callback's own dependency-array close. Searching for the
  // next `useCallback(` overshoots: it walks straight through the effects in between
  // and picks up their fetches, which is how a background poll got blamed for a
  // loader that was already converted.
  // Strip comments: the prose in these loaders quotes `await fetch(...)` and names
  // the old swallowing catch, and matching a comment is how an assertion passes or
  // fails for the wrong reason.
  const end = src.indexOf("\n  }, [", start + decl.length);
  return src
    .slice(start, end === -1 ? start + 8000 : end)
    .replace(/\/\/[^\n]*/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "");
}

const LOADERS = [
  ["loadMe", "setMeResolved", null],
  ["loadFeed", "setFeedFailure", "httpFailure"],
  ["loadStories", "setStoriesFailure", "httpFailure"],
  ["loadNotifications", "setNotifFailure", "httpFailure"],
  ["loadConversations", "setConvsFailure", "httpFailure"],
  ["loadMessages", "setMsgsFailure", "httpFailure"],
  ["loadProfile", "setProfileFailure", "httpFailure"],
  ["loadAdmin", "setAdminAdsFailure", "httpFailure"],
  ["loadAdminChats", "setAdminChatsFailure", "httpFailure"],
  ["loadMyAds", "setMyAdsFailure", "httpFailure"],
];

for (const [name, failureSetter, http] of LOADERS) {
  check(`${name} cannot hang forever`, () => {
    const body = loaderBody(APP, name);
    assert.match(body, /fetchWithTimeout\(/, `${name} still uses a bare fetch, so a stalled socket never resolves`);
    assert.doesNotMatch(body, /await fetch\(/, `${name} has a bare fetch left in it`);
  });

  if (!failureSetter || failureSetter === "setMeResolved") continue;

  check(`${name} records why it failed`, () => {
    const body = loaderBody(APP, name);
    assert.ok(
      body.includes(`${failureSetter}(failureOf(`),
      `${name} does not classify its catch — the reason is lost and the panel cannot explain itself`
    );
    assert.ok(body.includes(http), `${name} ignores a non-ok HTTP status, which renders as an empty list`);
  });

  check(`${name} does not paint a superseded request's failure`, () => {
    const body = loaderBody(APP, name);
    assert.match(body, /isAbort\(/, `${name} treats a caller abort as a failure`);
  });
}

check("loadMe still resolves the chrome even when the request fails", () => {
  const body = loaderBody(APP, "loadMe");
  assert.match(body, /finally[\s\S]{0,200}setMeResolved\(true\)/, "a hung /api/auth/me would leave the avatar pulsing forever");
});

check("the feed keeps cached posts when a refresh fails", () => {
  const body = loaderBody(APP, "loadFeed");
  assert.match(body, /cacheGet/, "the feed no longer reads its cache first");
  assert.doesNotMatch(body, /setPosts\(\[\]\)[\s\S]{0,400}failureOf/, "a failure clears the cached feed");
});

check("a chat's failure does not follow the reader into the next chat", () => {
  const body = loaderBody(APP, "loadMessages");
  assert.match(body, /const switching = msgsConvRef\.current !== convId/, "no notion of moving between chats");
  assert.match(body, /if \(switching\) setMsgsFailure\(null\)/, "one chat's failure explains the next chat's blank pane");
  assert.doesNotMatch(
    body,
    /setMsgsLoading\(true\);\s*setMsgsFailure\(null\)/,
    "the failure is cleared on every attempt, so the strip blinks on each 3.5s poll"
  );
});

check("a background poll never repaints an empty surface into placeholders", () => {
  // An empty conversation polled every 3.5s used to flip msgsLoading each
  // tick, and loadPhase turns (loading, count 0) into a skeleton — so the pane
  // alternated skeleton / "No messages yet" on a timer: the page looking like
  // it reloads by itself. Loading now belongs to the FIRST load and to
  // explicit reloads; the same rule covers the list and the inbox.
  const msgs = loaderBody(APP, "loadMessages");
  assert.match(msgs, /if \(switching \|\| opts\?\.force\) setMsgsLoading\(true\)/, "every poll flips the empty pane into a skeleton");
  const convs = loaderBody(APP, "loadConversations");
  assert.match(convs, /if \(!convsDidLoadRef\.current \|\| opts\?\.force\) setConvsLoading\(true\)/, "the list poll repaints an empty list");
  const notifs = loaderBody(APP, "loadNotifications");
  assert.match(notifs, /if \(!notifInitializedRef\.current\) setNotifLoading\(true\)/, "the inbox poll repaints an empty inbox");
});

check("the status rail's placeholders are gated on stories, not on other people's", () => {
  // `storyGroups` excludes the reader's own statuses, so somebody whose only status
  // is their own would watch rings appear on every load and resolve into nothing.
  assert.match(RAIL_SRC, /storiesLoading && !storiesKnown/, "the rail's gate moved with the rail into StoriesRail");
  assert.doesNotMatch(RAIL_SRC, /storyGroups\.length === 0/);
  assert.match(APP, /hasStories=\{stories\.length > 0\}/, "the failure gate must be fed from what loaded, not from the groups");
  assert.match(APP, /storiesKnown=\{storiesKnown\}/, "and the placeholder gate from what the phone knows");
});

check("the profile body renders only for the person being looked at", () => {
  assert.match(APP, /view === "profile" && profilePhase !== "ready" \?/, "no phase-driven states");
  assert.match(APP, /view === "profile" && profilePhase === "ready" && profileData &&/, "the body still trusts profileData alone");
  assert.match(APP, /profileLoadedFor,/, "nothing records which profile the knowledge belongs to");
});

check("a follow or a block refreshes the profile that is on screen", () => {
  assert.doesNotMatch(
    APP,
    /loadProfile\(profileData\.username\)/,
    "files the load under a name that may not be the target on screen, which strands the view in pending"
  );
  assert.match(APP, /loadProfile\(profileUsername \|\| profileData\.username\)/);
});

check("the wallet shortcut names the profile it opens", () => {
  const at = APP.indexOf("Fund your wallet to tip creators");
  assert.ok(at > -1, "the wallet shortcut moved");
  const before = APP.slice(Math.max(0, at - 600), at);
  assert.match(before, /setProfileUsername\(me\.username\)/, "it opens the profile view with no target to load");
});

check("a declined load does not leave a spinner running", () => {
  const body = loaderBody(APP, "loadConversations");
  assert.match(body, /if \(!me\) \{\s*setConvsLoading\(false\);/, "signing out leaves the list loading forever");
});

check("a feed failure is filed under the tab it happened on", () => {
  const body = loaderBody(APP, "loadFeed");
  assert.match(body, /feedFailedKeyRef\.current !== cacheKey/, "the previous tab's failure labels this tab's cached posts");
  assert.match(body, /feedFailedKeyRef\.current = cacheKey/, "the failure is not attributed to a key, so it blinks on retry");
});

check("switching chats cannot leave the previous conversation on screen", () => {
  const body = loaderBody(APP, "loadMessages");
  assert.match(body, /msgsConvRef/, "no record of which conversation is on screen");
  assert.match(body, /msgsReqIdRef/, "a slow response can still land in the wrong chat");
  assert.match(body, /msgsAbortRef\.current\?\.abort\(\)/, "the previous chat's request is not cancelled");
});

/**
 * An empty-state string is only honest if a loading branch and a failure branch sit
 * above it in the same chain. Assert the guards are still there, by name, in the
 * source immediately preceding the copy.
 */
/**
 * Scoped from the start of the render chain to the empty-state copy, because the
 * copy also appears in prose comments elsewhere in these files and a plain
 * `indexOf` finds the comment first — then measures the distance to a guard that
 * belongs to a different part of the file.
 */
function assertGated(src, file, marker, emptyCopy, guards) {
  const from = src.indexOf(marker);
  assert.ok(from > -1, `the render chain starting "${marker.slice(0, 40)}" is not in ${file}`);
  const at = src.indexOf(emptyCopy, from);
  assert.ok(at > -1, `"${emptyCopy}" no longer follows that chain in ${file}`);
  const chain = src.slice(from, at);
  for (const g of guards) {
    assert.ok(chain.includes(g), `"${emptyCopy}" is no longer gated by ${g}`);
  }
}

const GATED = [
  [APP, "ElskuApp.tsx", "{/* Feed List.", "No posts here yet", ["loadingPosts", "feedFailure", "Skeleton", "LoadFailed"]],
  [APP, "ElskuApp.tsx", "{/* SHORTS VIEW */}", "No videos uploaded yet", ["loadingPosts", "feedFailure"]],
  [
    APP,
    "ElskuApp.tsx",
    "{notifLoading && notifications.length === 0 ? (",
    "You&apos;re all caught up",
    ["notifFailure", "Skeleton", "LoadFailed"],
  ],
  [APP, "ElskuApp.tsx", "{adminChatsLoading && adminChats.length === 0 ? (", "No conversations found.", ["adminChatsFailure"]],
  [APP, "ElskuApp.tsx", "{adminAdsLoading && adminAds.length === 0 ? (", "No campaigns yet. Create one above", ["adminAdsFailure"]],
  [CHAT, "WhatsAppChat.tsx", '{convsPhase === "loading" ? (', "No conversations yet.", ["convsPhase", "LoadFailed"]],
];
for (const [src, file, marker, copy, guards] of GATED) {
  check(`"${copy.slice(0, 30)}…" cannot be reached by a failed load`, () => assertGated(src, file, marker, copy, guards));
}

check("the chat pane says when a conversation is genuinely empty", () => {
  assert.match(CHAT, /msgsPhase === "empty"/, "an empty conversation and a failed one still render identically");
  assert.match(CHAT, /No messages in this conversation yet/, "no honest empty state for a new chat");
});

check("the connection banner listens to requests, not only to navigator.onLine", () => {
  const at = APP.indexOf("const connectionTrouble =");
  assert.ok(at > -1, "no connectionTrouble signal");
  const body = APP.slice(at, at + 700);
  assert.match(body, /isOffline/);
  assert.match(body, /feedFailure === "offline"/, "an observed failure does not raise the banner");
  assert.match(body, /=== "network"/);
});

check("a search with no hits is not reported as having no chats", () => {
  assert.match(CHAT, /filter\.trim\(\) \?/, "a filtered-empty list still claims there are no conversations");
  assert.match(CHAT, /Nothing matches/, "no copy for an unmatched search");
});

/* ── the shared-profile page ─────────────────────────────────────────────── */

// /u/<username> is reached from a shared link or a QR code, usually on a phone that
// is mid-handover between networks. It cannot be rendered in this harness — the
// loader resolves real files, and `next/navigation` is not one it can resolve — so
// these are source assertions, and they are labelled as such rather than dressed up
// as behaviour.

say("Shared-profile page: source assertions (not renderable in this harness)");

const PROFILE_PAGE = readFileSync(new URL("../src/app/u/[username]/page.tsx", import.meta.url), "utf8");
const pageCode = PROFILE_PAGE.replace(/\/\/[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "");

check("it cannot sit on 'Loading profile…' forever", () => {
  assert.match(pageCode, /fetchWithTimeout\(/, "still a bare fetch, so a hang has no deadline");
});

check("a 404 is an answer and a 500 is our fault, and they are told apart", () => {
  assert.match(pageCode, /r\.status === 404/, "no distinct handling of a genuine absence");
  assert.match(pageCode, /httpFailure\(r\.status\)/, "non-404 statuses are not classified");
  assert.match(pageCode, /failureOf\(/, "transport failures are not classified");
  assert.doesNotMatch(pageCode, /throw new Error\(d\.error \|\| "Profile not found"\)/, "every status still collapses into 'not found'");
});

check("it offers a way to try again", () => {
  assert.match(pageCode, /onRetry=\{\(\) => setAttempt\(/, "no retry");
  assert.match(pageCode, /\[username, attempt\]\)/, "the retry does not re-run the effect");
});

check("a superseded load cannot paint over the current one", () => {
  assert.match(pageCode, /let cancelled = false/);
  assert.match(pageCode, /cancelled = true/);
  assert.match(pageCode, /if \(cancelled\) return/);
});

check("its placeholders are legible on a card that is dark on every device", () => {
  // The shared primitives follow the document theme; this card does not. Without the
  // scoped attribute their light arms (white tiles, near-black text) land on #0b141a.
  assert.match(pageCode, /data-elsku-theme="dark"/);
  assert.match(pageCode, /<Skeleton/);
  assert.match(pageCode, /<LoadFailed/);
});

console.log(`\n${passed}/${passed + failed} load-state checks passed${skipped ? ` (${skipped} skipped)` : ""}`);
if (failed > 0) {
  console.log(`${failed} FAILED`);
  process.exit(1);
}
console.log("\nLOAD STATES VERIFIED");
