/**
 * A latched source error is a retry waiting for a reload.
 *
 * rep__c5239978 (courier lift of 21:15 UTC, build 8eca03f), CPH2217, dataSaver
 * True, trigger `stall`: `error` → readyState 0, networkState 3, then
 * "tap: play with sound" → "tap play REFUSED NotSupportedError: The element
 * has no supported sources" THREE times — one refusal per finger fall — while
 * the same report's byte-range probes answered 206 and the same clip played
 * fine eight seconds later on the same model with the saver off. One dropped
 * fetch mid-preload latched the element's error; nothing in the app ran the
 * media load algorithm again, so the clip stayed dead through every later tap.
 * And the failure panel's "Try again" remounted via `key={retryKey}` — a
 * remount the APK shell never sees, because there the presenter owns the
 * element. On the phones that report, the retry cleared the panel and left
 * the corpse exactly as dead.
 *
 * Own suite, own jsdom: these mounts join the autopsy's thirteen in one
 * process and the combined document outgrew the runner's memory — the checks
 * are not the cost, the accumulation is (§36).
 *
 * The third door — a playing event clearing a stale failure panel — is PINNED
 * below, not DOM-proven: in jsdom a mounted-then-errored shell stage with a
 * living element sends the frame-repair path into an unbounded retry that
 * outgrows the runner, in the mutated state only, which makes the DOM check
 * unable to report its own verdict. A pin that fails when the line is gone is
 * the honest proof available here; the two behavioural doors above carry the
 * DOM evidence.
 *
 * Run: npm run test:video-recovery   (no server needed)
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";

register("./lib/tsx-loader.mjs", import.meta.url);

const { createDom } = await import("./lib/dom.mjs");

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

const dom = await createDom();
globalThis.sessionStorage = dom.window.sessionStorage;
globalThis.window = dom.window;
const React = (await import("react")).default;
const { PostMedia } = await import("../src/components/PostMedia.tsx");

const latchError = (v) => {
  Object.defineProperty(v, "error", {
    configurable: true,
    value: { code: 4, message: "MEDIA_ELEMENT_ERROR: source selection failed" },
  });
};

await check("a tap on a latched source error reloads the element before asking again", async () => {
  dom.stubFetch(async () => ({ ok: true, status: 200, body: { ok: true } }));
  const origPlay = dom.window.HTMLMediaElement.prototype.play;
  const origLoad = dom.window.HTMLMediaElement.prototype.load;
  const order = [];
  dom.window.HTMLMediaElement.prototype.play = function () {
    order.push("play");
    return Promise.resolve();
  };
  dom.window.HTMLMediaElement.prototype.load = function () {
    order.push("load");
    Object.defineProperty(this, "error", { configurable: true, value: null });
  };
  try {
    const view = await dom.mount(
      React.createElement(PostMedia, { url: "/api/media/latch1", mime: "video/mp4", width: 1280, height: 720, playWindowMs: 60 })
    );
    const v = view.container.querySelector("video");
    latchError(v);
    await dom.tap(view.container.querySelector("[data-post-media]"));
    await dom.act(async () => {
      await new Promise((r) => setTimeout(r, 80));
    });
    // Prefix, not equality: the view manager's own muted autoplay attempt may
    // land its play() after the tap's pair, and that trailing ask is the
    // manager's business, not this check's.
    assert.deepEqual(order.slice(0, 2), ["load", "play"], "the reload must precede the ask, or the ask is a fourth refusal");
    await view.unmount();
  } finally {
    dom.window.HTMLMediaElement.prototype.play = origPlay;
    dom.window.HTMLMediaElement.prototype.load = origLoad;
  }
});

await check("the shell's Try again reloads the presenter-owned element, not just the panel", async () => {
  dom.stubFetch(async () => ({ ok: true, status: 200, body: { ok: true } }));
  const origLoad = dom.window.HTMLMediaElement.prototype.load;
  let loads = 0;
  dom.window.HTMLMediaElement.prototype.load = function () {
    loads += 1;
  };
  try {
    // The APK shell passes a presenter: it owns the video element, so the
    // plain-branch key remount never reaches it. This is the branch the
    // reporting phones live in.
    const view = await dom.mount(
      React.createElement(PostMedia, {
        url: "/api/media/latch2",
        mime: "video/mp4",
        width: 1280,
        height: 720,
        videoFrame: (props) => React.createElement("video", props),
      })
    );
    const v = view.container.querySelector("video");
    await dom.act(async () => {
      v.dispatchEvent(new dom.window.Event("error", { bubbles: true }));
    });
    const retry = view.container.querySelector("[data-media-retry]");
    assert.ok(retry, "the failure panel must offer a way forward");
    await dom.tap(retry);
    await dom.act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });
    assert.equal(loads, 1, "Try again must run the media load algorithm on the living element");
    assert.equal(view.container.querySelector("[data-media-error]"), null, "and the panel goes with the failure it reported");
    await view.unmount();
  } finally {
    dom.window.HTMLMediaElement.prototype.load = origLoad;
  }
});

await check("the recovery lives in the component, at both doors", async () => {
  const src = readFileSync(new URL("../src/components/PostMedia.tsx", import.meta.url), "utf8");
  assert.match(src, /if \(v\.error\) reloadSource\(\);/, "the tap door: a latched error reloads before the ask");
  const retryBlock = src.slice(src.indexOf("data-media-retry"), src.indexOf("data-media-retry") + 900);
  assert.match(retryBlock, /reloadSource\(\);/, "the panel door: Try again reloads the living element");
  const playingBlock = src.slice(src.indexOf("onPlaying:"), src.indexOf("onPlaying:") + 400);
  assert.match(playingBlock, /setVideoFailed\(false\);/, "and playing contradicts the panel");
});

console.log(`\n${passed}/${passed + failed} video-recovery checks passed`);
if (failed > 0) {
  console.log("VIDEO RECOVERY BROKEN");
  process.exit(1);
}
console.log("VIDEO RECOVERY VERIFIED");
