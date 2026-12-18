/**
 * The automatic autopsy: the probe the person never has to run.
 *
 * "I want you to automatically get the probe, I don't need to click any thing."
 * Six rounds of screenshots carried by hand ended the picker war and named two
 * video diseases; the seventh answer should not depend on a person remembering
 * to tap a link and photograph a page. So the stage now performs its own
 * autopsy the moment the disease shows — a stall, an error, or a tap that
 * never turns into playback — and posts the confession to
 * /api/diagnostics/video-report. A scheduled GitHub workflow lifts the stored
 * reports from production into the repo's inbox issue, which is the one place
 * this sandbox can read. Zero taps, zero screenshots, forever.
 *
 * Pinned here: the stage fires the autopsy without help, once per trigger per
 * session, silently survives a network that refuses the report; the endpoint
 * demands a session, rate-limits, caps and stores; the ledger has the table;
 * the courier workflow exists with its cron, its issue and its fallback host.
 *
 * Run: npm run test:video-autopsy   (no server needed)
 */
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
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

const reports = () =>
  dom.calls.filter((c) => String(c.url).includes("/api/diagnostics/video-report") && c.init?.method === "POST");

await check("a stalled stage performs its own autopsy, without any tap", async () => {
  dom.stubFetch(async () => ({ ok: true, status: 200, body: { ok: true } }));
  const view = await dom.mount(
    React.createElement(PostMedia, {
      url: "/api/media/auto1",
      mime: "video/mp4",
      width: 1280,
      height: 720,
      stallMs: 30,
    })
  );
  await dom.act(async () => {
    await new Promise((r) => setTimeout(r, 90));
  });
  const posts = reports();
  assert.equal(posts.length, 1, `a silent stage must report itself (saw ${posts.length})`);
  const body = JSON.parse(posts[0].init.body);
  assert.equal(body.trigger, "stall", "the report names which disease showed");
  assert.equal(body.url, "/api/media/auto1", "and which clip");
  assert.ok(String(body.ua).includes("Mozilla"), "the confession carries the device's own words");
  assert.ok(body.stamp, "and the build that failed, so a screenshot-free report still self-dates");
  assert.ok(body.confession && body.confession.preload, "the element's preload is confessed");
  assert.ok(body.confession.opacity !== undefined, "and its computed opacity — the lie a class list can tell");
  assert.ok("playProbe" in body, "and whether play() was refused, in the WebView's own naming");
  assert.ok(Array.isArray(body.ranges), "the range probes ride along, so one report spans every hop");
  await view.unmount();
});

await check("a tap that never becomes playback reports the tap and the silence", async () => {
  dom.stubFetch(async () => ({ ok: true, status: 200, body: { ok: true } }));
  const view = await dom.mount(
    React.createElement(PostMedia, {
      url: "/api/media/auto2",
      mime: "video/mp4",
      width: 1280,
      height: 720,
      playWindowMs: 60,
    })
  );
  const stage = view.container.querySelector("[data-post-media]");
  await dom.tap(stage);
  await dom.act(async () => {
    await new Promise((r) => setTimeout(r, 120));
  });
  const mine = reports().filter((c) => JSON.parse(c.init.body).url === "/api/media/auto2");
  assert.equal(mine.length, 1, "a finger that never turns into playback is exactly the silence worth reporting");
  assert.equal(JSON.parse(mine[0].init.body).trigger, "tapped-no-play");
  await view.unmount();
});

await check("one trigger speaks once per session, and a refused report is survived silently", async () => {
  const before = reports().length;
  const view = await dom.mount(
    React.createElement(PostMedia, {
      url: "/api/media/auto1",
      mime: "video/mp4",
      width: 1280,
      height: 720,
      stallMs: 30,
    })
  );
  await dom.act(async () => {
    await new Promise((r) => setTimeout(r, 90));
  });
  assert.equal(
    reports().length,
    before,
    "the same disease on the same clip in the same session reports once — an autopsy is not a drumroll"
  );
  await view.unmount();

  dom.stubFetch(async () => {
    throw new Error("radio dead");
  });
  const view2 = await dom.mount(
    React.createElement(PostMedia, {
      url: "/api/media/auto3",
      mime: "video/mp4",
      width: 1280,
      height: 720,
      stallMs: 30,
    })
  );
  await dom.act(async () => {
    await new Promise((r) => setTimeout(r, 90));
  });
  await view2.unmount();
  // Surviving is the assertion: an autopsy that crashes the feed would be a
  // worse disease than the one it reports.
  assert.ok(true);
});

await check("the endpoint demands a session, rate-limits, caps and stores", async () => {
  const path = new URL("../src/app/api/diagnostics/video-report/route.ts", import.meta.url);
  assert.ok(existsSync(path), "the door must exist");
  const src = readFileSync(path, "utf8");
  assert.match(src, /getCurrentUser/, "a report is a write: it needs a session");
  assert.match(src, /401/, "and refuses the anonymous");
  assert.match(src, /rateLimit/, "rate-limited, or one angry phone becomes a flood");
  assert.match(src, /device_reports/, "stored in the ledger, not in a log that evaporates");
  assert.match(src, /createHash|"sha256"/, "the read key is verified as a hash, never stored in the clear");
  assert.match(src, /48/, "the read window is bounded");
});

await check("the ledger has a table for the confessions", async () => {
  const db = readFileSync(new URL("../src/lib/db.ts", import.meta.url), "utf8");
  assert.match(db, /CREATE TABLE IF NOT EXISTS device_reports/, "a migration the old databases survive");
});

await check("the courier workflow lifts reports into the inbox I can read", async () => {
  const path = new URL("../.github/workflows/diagnostics-inbox.yml", import.meta.url);
  assert.ok(existsSync(path), "the courier must exist");
  const src = readFileSync(path, "utf8");
  assert.match(src, /schedule:/, "on a timer, because nobody clicks any thing");
  assert.match(src, /cron:/, "and the timer is a cron");
  assert.match(src, /issues:\s*write/, "with permission to write the inbox");
  assert.match(src, /api\/diagnostics\/video-report/, "lifting from the endpoint");
  assert.match(src, /Device diagnostics inbox/, "into the inbox issue, creating it if it sleeps");
  assert.match(src, /workers\.dev/, "with the fallback hostname, because a custom domain can have a bad day");
});

await check("the stage is wired to the autopsy, not merely near it", async () => {
  const src = readFileSync(new URL("../src/components/PostMedia.tsx", import.meta.url), "utf8");
  assert.match(src, /maybeAutopsy/, "the stage calls the autopsy");
  assert.match(src, /playWindowMs/, "and the tap-window is a prop, so a suite can shorten it");
});

// ── The feed plays like the big apps: muted, in view, no tap asked ─────────
// Every big feed starts its videos muted the moment they are seen — muted
// playback needs no permission anywhere Chrome runs. Ours sat behind a tap
// gate, so a WebView that quietly refuses a gestured play() showed a black
// box and said nothing. Now the stage tries muted autoplay when it enters
// view, and a refusal of THAT is a confession too.
const installIO = () => {
  const cbs = [];
  class IO {
    constructor(cb) {
      cbs.push(cb);
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  dom.window.IntersectionObserver = IO;
  return cbs;
};
const fireIO = (cbs, target, ratio) => {
  for (const cb of cbs) cb([{ isIntersecting: ratio > 0, intersectionRatio: ratio, target }]);
};

await check("a WebView that refuses even muted autoplay names the refusal, not sits black", async () => {
  dom.stubFetch(async () => ({ ok: true, status: 200, body: { ok: true } }));
  const origPlay = dom.window.HTMLMediaElement.prototype.play;
  dom.window.HTMLMediaElement.prototype.play = function () {
    this.__mutedAtPlay = this.muted;
    const err = new dom.window.Error("autoplay blocked");
    err.name = "NotAllowedError";
    return Promise.reject(err);
  };
  // a real browser leaves the element paused when play() refuses; jsdom needs
  // no help staying honest here
  const cbs = installIO();
  try {
    const view = await dom.mount(
      React.createElement(PostMedia, { url: "/api/media/auto8", mime: "video/mp4", width: 1280, height: 720 })
    );
    const stage = view.container.querySelector("[data-post-media]");
    await dom.act(async () => {
      fireIO(cbs, stage, 1);
      await new Promise((r) => setTimeout(r, 80));
    });
    const mine = reports().filter((c) => JSON.parse(c.init.body).url === "/api/media/auto8");
    assert.equal(mine.length, 1, "a visible stage must try muted playback by itself, and a refusal must report itself");
    const body = JSON.parse(mine[0].init.body);
    assert.equal(body.trigger, "autoplay-refused", "the report names the new disease");
    assert.match(String(body.playProbe), /REFUSED NotAllowedError/, "carrying the WebView's own error name");
    await view.unmount();
  } finally {
    dom.window.HTMLMediaElement.prototype.play = origPlay;
    delete dom.window.IntersectionObserver;
  }
});

await check("playback that paints no frame is the black box, and it reports itself", async () => {
  dom.stubFetch(async () => ({ ok: true, status: 200, body: { ok: true } }));
  const origPlay = dom.window.HTMLMediaElement.prototype.play;
  dom.window.HTMLMediaElement.prototype.play = function () {
    return Promise.resolve();
  };
  try {
    const view = await dom.mount(
      React.createElement(PostMedia, {
        url: "/api/media/auto9",
        mime: "video/mp4",
        width: 1280,
        height: 720,
        frameGraceMs: 40,
      })
    );
    const v = view.container.querySelector("video");
    // A decoder that accepts the play and never yields a frame: sound maybe,
    // picture never — the exact black box six screenshots carried.
    v.requestVideoFrameCallback = () => 7;
    Object.defineProperty(v, "paused", { configurable: true, value: false });
    await dom.act(async () => {
      v.dispatchEvent(new dom.window.Event("playing", { bubbles: true }));
      await new Promise((r) => setTimeout(r, 140));
    });
    const mine = reports().filter((c) => JSON.parse(c.init.body).url === "/api/media/auto9");
    assert.equal(mine.length, 1, "playing with no painted frame must confess, not sit black");
    assert.equal(JSON.parse(mine[0].init.body).trigger, "playing-no-frame");
    await view.unmount();
  } finally {
    dom.window.HTMLMediaElement.prototype.play = origPlay;
  }
});

await check("the courier's token survives its own generation", async () => {
  const src = readFileSync(new URL("../.github/workflows/diagnostics-inbox.yml", import.meta.url), "utf8");
  assert.ok(
    src.includes("${{ github.token }}"),
    "the f-string that birthed the courier ate one brace pair, the schedule never queued, and the inbox stayed empty; pin the intact expression"
  );
  assert.ok(!src.includes("${ github.token }"), "and never the eaten form");
  assert.match(
    src,
    /branches:\s*\n\s*-\s*main/,
    "and the courier must run on the merged main: a PR-head run proves nothing, the inbox lives on main"
  );
});

console.log(
  failed
    ? `\n${passed}/${passed + failed} video-autopsy checks passed\nVIDEO AUTOPSY BROKEN`
    : `\n${passed}/${passed + failed} video-autopsy checks passed\nVIDEO AUTOPSY VERIFIED`
);
process.exit(failed ? 1 : 0);
