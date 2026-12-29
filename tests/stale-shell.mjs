/**
 * The third report arrived with the FIRST report's screenshot: same filename,
 * same 12:02:27 timestamp, same 27% battery. A photograph taken before a deploy
 * cannot testify about it — and that is not the person's fault, it is the app's:
 * nothing on the screen said WHICH build the phone was running, or whether the
 * shell had come from the network or from a cache written by an earlier visit.
 *
 * Two gaps let "I fixed it" and "it still did not work" coexist honestly:
 *
 *  1. No build identity anywhere a screenshot will catch it. The build id exists
 *     (Settings, and /api/build) but nobody photographs Settings. So a report can
 *     never say which code ran, and I end up reasoning about a device I cannot
 *     see instead of reading the answer off its screen.
 *
 *  2. The service worker serves the shell from cache when the network fetch
 *     FAILS — correct offline-first behaviour — and says nothing. On flaky 4G
 *     that is a phone running last week's bundle while believing it is live, and
 *     every fix I ship is invisible to it until some later navigation happens to
 *     reach the network. Silence, again, in a different coat.
 *
 * So: the sheet carries its build id in nine-point type where a screenshot will
 * catch it; the worker POSTS a message when it answers a navigation from cache;
 * and a banner holds that message on screen with a Reload button, because "you
 * are looking at an older copy" is exactly the sentence this app owes someone
 * whose photo "still" will not preview.
 *
 * Run: npm run test:stale-shell   (no server needed)
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";

register("./lib/tsx-loader.mjs", import.meta.url);

const appSource = readFileSync(new URL("../src/components/ElskuApp.tsx", import.meta.url), "utf8");
const swSource = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");

let passed = 0;
let failed = 0;
const check = async (label, fn) => {
  try {
    await fn();
    passed++;
    console.log(`  ok  ${label}`);
  } catch (err) {
    failed++;
    console.log(`  FAIL  ${label}`);
    console.log(`        ${String(err && err.message).split("\n").slice(0, 6).join("\n        ")}`);
  }
};

const { createDom } = await import("./lib/dom.mjs");
const dom = await createDom();
const React = dom.React;

// A service worker the page can hear: jsdom ships none.
const swBus = new dom.window.EventTarget();
Object.defineProperty(dom.window.navigator, "serviceWorker", {
  value: { addEventListener: (t, f) => swBus.addEventListener(t, f), removeEventListener: (t, f) => swBus.removeEventListener(t, f) },
  configurable: true,
});

const { BUILD_ID } = await import("../src/generated/build-id.ts");

let OfflineCopyBanner = null;
let importError = null;
try {
  ({ OfflineCopyBanner } = await import("../src/components/OfflineCopyBanner.tsx"));
} catch (err) {
  importError = err;
}

console.log("\nA shell that says which build it is, and when it is a copy\n");

await check("the worker tells the page when a navigation was answered from cache", async () => {
  const at = swSource.indexOf("elsku-served-from-cache");
  assert.ok(at !== -1, "the worker must name the moment it serves a copy");
  const region = swSource.slice(Math.max(0, at - 900), at);
  assert.match(region, /caches\.match/, "and only when the network could not answer");
  assert.match(region, /postMessage/, "told to the page, not logged into the void");
});

await check("the page holds that message on screen, with a way out", async () => {
  assert.ok(OfflineCopyBanner && !importError, `OfflineCopyBanner must import: ${importError?.message}`);
  let reloaded = 0;
  let cacheNoticeSignaled = false;
  const view = await dom.mount(React.createElement(OfflineCopyBanner, {
    onReload: () => (reloaded += 1),
    onServedFromCacheChange: (served) => { cacheNoticeSignaled = served; },
  }));
  assert.ok(!/offline copy/i.test(view.text), "quiet until the worker speaks");
  await dom.act(async () => {
    swBus.dispatchEvent(
      new dom.window.MessageEvent("message", { data: { type: "elsku-served-from-cache" } })
    );
  });
  await dom.flush();
  assert.match(view.text, /offline copy/i, "the copy is named, in words a person reads");
  assert.equal(cacheNoticeSignaled, true, "the app shell is told so it can suppress a duplicate connection banner");
  assert.match(view.text, /Reload/i, "and the way out is a button, not a lecture");
  const btn = view.button(/Reload/i);
  assert.ok(btn, "the button exists to a finger");
  await dom.tap(btn);
  assert.equal(reloaded, 1, "and it actually reloads");
  await view.unmount();
});

await check("an offline-copy and connection warning render as one notice", async () => {
  const view = await dom.mount(React.createElement(OfflineCopyBanner, { connectionTrouble: true }));
  await dom.act(async () => {
    swBus.dispatchEvent(
      new dom.window.MessageEvent("message", { data: { type: "elsku-served-from-cache" } })
    );
  });
  await dom.flush();
  assert.match(view.text, /older offline copy/i);
  assert.match(view.text, /connection trouble/i);
  assert.match(view.text, /retry any failed panel/i);
  assert.match(view.text, /Reload/i, "keep the update action available");
  await view.unmount();
});

await check("the shell suppresses the duplicate connection banner when the offline-copy notice is active", async () => {
  assert.ok(appSource.includes("connectionTrouble && !offlineCopyServed"));
  const mountAt = appSource.lastIndexOf("<OfflineCopyBanner");
  const bannerMount = appSource.slice(mountAt, mountAt + 220);
  assert.ok(bannerMount.includes("connectionTrouble={connectionTrouble}"));
  assert.ok(bannerMount.includes("onServedFromCacheChange={setOfflineCopyServed}"));
});

await check("a served copy that proves itself current steps down on its own", async () => {
  // The worker cannot know the age of what it served — it only knows the
  // network failed. On a launch-day radio blip it serves THIS morning's
  // copy and the banner calls it an older offline copy until a human taps
  // Reload, however healthy the connection is by the time they look. The
  // server can settle it: /api/build serves the live build id, and when it
  // matches the running bundle the copy is current and the alarm is false.
  dom.stubFetch(async (url) =>
    String(url).includes("/api/build")
      ? { ok: true, status: 200, body: { id: BUILD_ID } }
      : { ok: false, status: 404, body: {} }
  );
  let signaled = null;
  const view = await dom.mount(React.createElement(OfflineCopyBanner, {
    onReload: () => {},
    onServedFromCacheChange: (served) => { signaled = served; },
  }));
  await dom.act(async () => {
    swBus.dispatchEvent(
      new dom.window.MessageEvent("message", { data: { type: "elsku-served-from-cache" } })
    );
  });
  await dom.flush();
  await dom.flush();
  assert.ok(!/offline copy/i.test(view.text), "served from cache but proven current: no alarm, no Reload tap required");
  assert.equal(signaled, false, "and the shell is told the notice stepped down, so its own banner logic is free again");
  await view.unmount();
});

await check("a served copy the server says is NOT current keeps its banner", async () => {
  dom.stubFetch(async (url) =>
    String(url).includes("/api/build")
      ? { ok: true, status: 200, body: { id: "someone-elses-build-0" } }
      : { ok: false, status: 404, body: {} }
  );
  const view = await dom.mount(React.createElement(OfflineCopyBanner, { onReload: () => {} }));
  await dom.act(async () => {
    swBus.dispatchEvent(
      new dom.window.MessageEvent("message", { data: { type: "elsku-served-from-cache" } })
    );
  });
  await dom.flush();
  await dom.flush();
  assert.match(view.text, /offline copy/i, "the copy really is behind the server: say so");
  assert.ok(view.button(/Reload/i), "and keep the way out");
  await view.unmount();
});

await check("the banner sits in the page flow inside the header, not fixed over it", async () => {
  // The 2026-12-29 screenshot: the fixed banner covers the top of the
  // sticky header, and the (then-unsuppressed) connection banner peeks out
  // from underneath it, clipped mid-sentence. A notice that overlays the
  // thing it describes reads as breakage, whatever it says.
  const view = await dom.mount(React.createElement(OfflineCopyBanner, { onReload: () => {} }));
  await dom.act(async () => {
    swBus.dispatchEvent(
      new dom.window.MessageEvent("message", { data: { type: "elsku-served-from-cache" } })
    );
  });
  await dom.flush();
  const strip = view.q("[role='status']");
  assert.ok(strip, "the banner renders");
  assert.doesNotMatch(strip.className, /\bfixed\b/, "not position:fixed over the header — in flow, pushing nothing under itself");
  await view.unmount();
  const headerAt = appSource.indexOf("<header");
  const mountAt = appSource.indexOf("<OfflineCopyBanner");
  const headerEnd = appSource.indexOf("</header>", headerAt);
  assert.ok(
    mountAt > headerAt && mountAt < headerEnd,
    "mounted inside the sticky header, in the slot family the connection banner occupies — the two can never overlap because they share one flow"
  );
});

await check("the shell tells the home panels when its global notice is already speaking", async () => {
  // One outage, one sentence. The stories rail and the feed strip keep
  // their retry buttons under a global notice but drop their prose
  // (`quiet`) — the screenshot's stack of three announcements of a single
  // dropped connection is the composition this wiring exists to prevent.
  assert.match(appSource, /const noticeCovered = offlineCopyServed \|\| connectionTrouble;/);
  assert.match(appSource, /<StoriesRail[\s\S]*?noticeCovered=\{noticeCovered\}/, "the rail is told");
  assert.match(appSource, /<StaleStrip[^>]*quiet=\{noticeCovered\}/, "and the feed strip goes quiet under the global notice");
});

await check("the banner is mounted where the whole app can see it", async () => {
  assert.match(appSource, /<OfflineCopyBanner/, "rendered by the app shell, not hidden in a settings page");
});

await check("the full-screen Create Post composer carries its build id where a screenshot will catch it", async () => {
  const composerAt = appSource.indexOf("<h3 className=\"font-bold text-base\">Create Post</h3>");
  assert.ok(composerAt !== -1);
  // Bound this check to the composer form, not a magic character count: extra
  // audience controls are allowed to grow the form without hiding the stamp.
  const composerEnd = appSource.indexOf("</form>", composerAt);
  assert.ok(composerEnd > composerAt, "the composer form has a closing boundary");
  const composer = appSource.slice(composerAt, composerEnd);
  const stamp = composer.indexOf("data-build-stamp");
  assert.ok(stamp !== -1, "a stamp a test — and a screenshot — can find");
  assert.match(composer.slice(stamp, stamp + 200), /BUILD_ID/, "carrying the real id, not a label");
});

await check("a stale check that fails on flaky 4G gets another chance", async () => {
  // The existing check skips entirely when the fetch throws — correct for a dead
  // connection, but it must not be the LAST word: the moment the radio recovers
  // is the moment the verdict becomes available.
  const at = appSource.indexOf('fetch("/api/build"');
  assert.ok(at !== -1);
  const region = appSource.slice(at - 1500, at + 2500);
  assert.match(region, /"online"/, "re-checked when the connection returns");
});

console.log(
  failed
    ? `\n${passed}/${passed + failed} stale-shell checks passed\nSTALE SHELL BROKEN`
    : `\n${passed}/${passed + failed} stale-shell checks passed\nSTALE SHELL VERIFIED`
);
process.exit(failed ? 1 : 0);
