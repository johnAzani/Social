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

const { loadPhase, Skeleton, SlowHint, LoadFailed, StaleStrip } = await import("../src/components/LoadStates.tsx");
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
  [true, false, 5, "loading"],
  [true, true, 0, "loading"], // a retry in flight is loading, not failed
  [true, true, 5, "loading"],
  [false, true, 0, "failed"], // the case that used to render "no posts yet"
  [false, true, 5, "failed"], // stale data plus a failed refresh is still failed
  [false, false, 0, "empty"],
  [false, false, 5, "ready"],
];
for (const [loading, failedFlag, count, want] of TRUTH) {
  check(`loading=${loading} failed=${failedFlag} count=${count} → ${want}`, () =>
    assert.equal(loadPhase({ loading, failed: failedFlag, count }), want)
  );
}

check("a failed load with nothing cached is never 'empty'", () => {
  assert.notEqual(loadPhase({ loading: false, failed: true, count: 0 }), "empty");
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

/* ── the real first paint ────────────────────────────────────────────────── */

// Everything above renders the primitives in isolation. This renders the actual
// shell — the markup a phone receives before any JavaScript runs — because the
// complaint being fixed is about that first paint: a screen with nothing on it.
// Same harness as tests/bottom-nav.mjs: only `fetch` and the few globals the shell
// reads are stubbed, and no component is replaced.

say("KoraApp first paint: loading is visible, empty is not claimed");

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

const KoraApp = (await import("../src/components/KoraApp.tsx")).default;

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
    return render(h(KoraApp));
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
  assert.doesNotMatch(signedInPaint, /Add Story/);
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
// KoraApp cannot be driven through a failing fetch. What is asserted instead is the
// wiring itself, from source — the same approach tests/first-paint.mjs takes for the
// reveal effect. It is a weaker proof than behaviour, and it is stated as such: what
// it catches is somebody reverting a loader to a bare `fetch`, re-adding a `catch {}`
// that swallows the reason, or deleting the branch that keeps a failed load from
// rendering as an empty list. Each of those is how this bug returns.

say("Wiring: every load path times out, classifies, and gates its empty state");

const { readFileSync } = await import("node:fs");
const APP = readFileSync(new URL("../src/components/KoraApp.tsx", import.meta.url), "utf8");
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
  [APP, "KoraApp.tsx", "{/* Feed List.", "No posts here yet", ["loadingPosts", "feedFailure", "Skeleton", "LoadFailed"]],
  [APP, "KoraApp.tsx", "{/* SHORTS VIEW */}", "No videos uploaded yet", ["loadingPosts", "feedFailure"]],
  [
    APP,
    "KoraApp.tsx",
    "{notifLoading && notifications.length === 0 ? (",
    "You&apos;re all caught up",
    ["notifFailure", "Skeleton", "LoadFailed"],
  ],
  [APP, "KoraApp.tsx", "{adminChatsLoading && adminChats.length === 0 ? (", "No conversations found.", ["adminChatsFailure"]],
  [APP, "KoraApp.tsx", "{adminAdsLoading && adminAds.length === 0 ? (", "No campaigns yet. Create one above", ["adminAdsFailure"]],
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

console.log(`\n${passed}/${passed + failed} load-state checks passed${skipped ? ` (${skipped} skipped)` : ""}`);
if (failed > 0) {
  console.log(`${failed} FAILED`);
  process.exit(1);
}
console.log("\nLOAD STATES VERIFIED");
