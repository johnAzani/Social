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
const { noteNightProbe } = await import("../src/lib/video-autopsy.ts");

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
  assert.match(src, /ALREADY/, "and it must remember what the inbox already carries, or every tick re-comments yesterday");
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
    assert.equal(JSON.parse(mine[0].init.body).trigger, "playing-blind");
    await view.unmount();
  } finally {
    dom.window.HTMLMediaElement.prototype.play = origPlay;
  }
});

const installPaintCanvas = (window, fill) => {
  const orig = window.HTMLCanvasElement.prototype.getContext;
  window.HTMLCanvasElement.prototype.getContext = () => ({
    drawImage() {},
    getImageData: (_x, _y, w, h) => {
      const data = new Uint8ClampedArray(Math.max(1, w * h * 4));
      if (typeof fill === "number") data.fill(fill);
      else for (let i = 0; i < data.length; i += 4) {
        data[i] = (i * 7) % 251;
        data[i + 1] = (i * 13) % 249;
        data[i + 2] = (i * 29) % 247;
        data[i + 3] = 255;
      }
      return { data, width: w, height: h };
    },
  });
  return orig;
};
const sniffBytes = (ascii) => {
  const bytes = new Uint8Array(64);
  for (let i = 0; i < ascii.length; i++) bytes[32 + i] = ascii.charCodeAt(i);
  return bytes.buffer;
};

await check("a silent decoder confesses blind, names the codec, and the stage speaks", async () => {
  dom.stubFetch(async (url, init) => {
    const range = String((init && init.headers && (init.headers.Range || init.headers.range)) || "");
    if (range === "bytes=0-32767" || range === "bytes=-32768") {
      return {
        ok: true,
        status: 206,
        headers: { get: () => "bytes 0-32767/1648543" },
        json: async () => ({}),
        arrayBuffer: async () => sniffBytes("hvc1"),
      };
    }
    if (String(init && init.method) === "POST") return { ok: true, status: 200, body: { ok: true } };
    return { ok: true, status: 200, body: {} };
  });
  const origPlay = dom.window.HTMLMediaElement.prototype.play;
  dom.window.HTMLMediaElement.prototype.play = function () {
    return Promise.resolve();
  };
  try {
    const view = await dom.mount(
      React.createElement(PostMedia, {
        url: "/api/media/auto11",
        mime: "video/mp4",
        width: 1280,
        height: 720,
        frameGraceMs: 40,
      })
    );
    const v = view.container.querySelector("video");
    Object.defineProperty(v, "paused", { configurable: true, value: false });
    await dom.act(async () => {
      v.dispatchEvent(new dom.window.Event("playing", { bubbles: true }));
      await new Promise((r) => setTimeout(r, 160));
    });
    const mine = reports().filter((c) => JSON.parse(c.init.body).url === "/api/media/auto11");
    assert.equal(mine.length, 1, "sound with no picture is a disease with a name; it must report");
    const body = JSON.parse(mine[0].init.body);
    assert.equal(body.trigger, "playing-blind");
    assert.match(String(body.confession.codec), /hvc1|hev1/, "and the confession names the codec FourCC it sniffed from the bytes");
    assert.ok("paint" in body.confession, "and whether the decoder's own canvas output is black or painted");
    assert.ok("frames" in body.confession, "and the playback quality counters");
    const blind = view.container.querySelector("[data-media-blind]");
    assert.ok(blind, "the stage must say in words that the picture cannot come");
    assert.match(blind.textContent || "", /picture|paint/i, "in the person's language, not a spinner");
    assert.ok(blind.querySelector('a[target="_blank"]'), "with a door out to another player");
    assert.ok(blind.querySelector("a[download]"), "and a door that saves the file itself");
    assert.ok(blind.querySelector("button"), "and a tap that re-hangs the video layer");
    await view.unmount();
  } finally {
    dom.window.HTMLMediaElement.prototype.play = origPlay;
  }
});

await check("frames presented but uniformly black: the decoder confesses, the stage speaks", async () => {
  dom.stubFetch(async (url, init) => {
    if (String(init && init.method) === "POST") return { ok: true, status: 200, body: { ok: true } };
    return { ok: true, status: 200, body: {} };
  });
  const origPlay = dom.window.HTMLMediaElement.prototype.play;
  const origCtx = installPaintCanvas(dom.window, 0);
  dom.window.HTMLMediaElement.prototype.play = function () {
    return Promise.resolve();
  };
  dom.window.HTMLMediaElement.prototype.requestVideoFrameCallback = function (cb) {
    cb();
    return 1;
  };
  try {
    const view = await dom.mount(
      React.createElement(PostMedia, {
        url: "/api/media/auto12",
        mime: "video/mp4",
        width: 1280,
        height: 720,
        frameGraceMs: 40,
      })
    );
    const v = view.container.querySelector("video");
    Object.defineProperty(v, "paused", { configurable: true, value: false });
    await dom.act(async () => {
      v.dispatchEvent(new dom.window.Event("playing", { bubbles: true }));
      await new Promise((r) => setTimeout(r, 160));
    });
    const mine = reports().filter((c) => JSON.parse(c.init.body).url === "/api/media/auto12");
    assert.equal(mine.length, 1, "frame callbacks with uniform black pixels is a decoder that yields darkness");
    const conf = JSON.parse(mine[0].init.body).confession;
    assert.equal(conf.paint, "black", "the paint probe must call uniform black by its name");
    assert.equal(conf.rVFC, "yes", "and record that frames WERE presented — the blindness is downstream of them");
    assert.ok(view.container.querySelector("[data-media-blind]"), "and the stage speaks");
    await view.unmount();
  } finally {
    dom.window.HTMLMediaElement.prototype.play = origPlay;
    delete dom.window.HTMLMediaElement.prototype.requestVideoFrameCallback;
    dom.window.HTMLCanvasElement.prototype.getContext = origCtx;
  }
});

await check("frames presented and painted: no accusation, but the layer nudge is worn", async () => {
  dom.stubFetch(async (url, init) => {
    if (String(init && init.method) === "POST") return { ok: true, status: 200, body: { ok: true } };
    return { ok: true, status: 200, body: {} };
  });
  const origPlay = dom.window.HTMLMediaElement.prototype.play;
  const origCtx = installPaintCanvas(dom.window, "varied");
  dom.window.HTMLMediaElement.prototype.play = function () {
    return Promise.resolve();
  };
  dom.window.HTMLMediaElement.prototype.requestVideoFrameCallback = function (cb) {
    cb();
    return 1;
  };
  try {
    const view = await dom.mount(
      React.createElement(PostMedia, {
        url: "/api/media/auto13",
        mime: "video/mp4",
        width: 1280,
        height: 720,
        frameGraceMs: 40,
      })
    );
    const v = view.container.querySelector("video");
    Object.defineProperty(v, "paused", { configurable: true, value: false });
    await dom.act(async () => {
      v.dispatchEvent(new dom.window.Event("playing", { bubbles: true }));
      await new Promise((r) => setTimeout(r, 160));
    });
    const mine = reports().filter((c) => JSON.parse(c.init.body).url === "/api/media/auto13");
    assert.equal(mine.length, 0, "a painting decoder must never be accused");
    assert.ok(
      !view.container.querySelector("[data-media-blind]"),
      "and no words of failure may hang over a working stage"
    );
    assert.match(
      v.style.transform || v.getAttribute("style") || "",
      /translateZ\(0(px)?\)|translate3d/,
      `every video wears the layer nudge: the composite path that skips the WebView's black-layer bug (style="${v.getAttribute("style")}")`
    );
    await view.unmount();
  } finally {
    dom.window.HTMLMediaElement.prototype.play = origPlay;
    delete dom.window.HTMLMediaElement.prototype.requestVideoFrameCallback;
    dom.window.HTMLCanvasElement.prototype.getContext = origCtx;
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

await check("night is sustained black at advancing times, never one sample", async () => {
  // rep__aaf0c3fff96c2c07db63: sixty seconds played, then ONE black sample
  // stepped the canvas down and declared blindness. The verdict is now
  // evidence over time: black samples at advancing playback times count,
  // the same frame probed twice counts once, and any non-black answer —
  // painted, dark-varied, or unmeasurable — clears the strikes.
  const ev = { strikes: 0, firstTime: null, lastTime: null };
  assert.equal(noteNightProbe(ev, "black", 10.0), false, "the first black sample is a frame, not a verdict");
  assert.equal(noteNightProbe(ev, "black", 10.1), false, "and the same frame probed again is still one frame");
  assert.equal(ev.strikes, 1, "…counted once");
  assert.equal(noteNightProbe(ev, "black", 10.3), false, "a second sample at advancing time is suspicion, not proof");
  assert.equal(noteNightProbe(ev, "painted", 10.6), false, "the picture answers painted: believed, and the strikes clear");
  assert.equal(ev.strikes, 0, "…back to zero");
  assert.equal(noteNightProbe(ev, "black", 11.0), false);
  assert.equal(noteNightProbe(ev, "black", 11.3), false);
  assert.equal(noteNightProbe(ev, "black", 11.6), true, "three black samples at advancing times are sustained night");
  assert.equal(noteNightProbe(ev, "tainted", 12.0), false, "an unmeasurable read-back accuses nobody");
  assert.equal(ev.strikes, 0, "…and clears what came before");
  const seeked = { strikes: 0, firstTime: null, lastTime: null };
  noteNightProbe(seeked, "black", 5.0);
  noteNightProbe(seeked, "black", 4.0);
  assert.equal(seeked.strikes, 2, "a seek backwards is still a different frame, not the same one twice");
});

console.log(
  failed
    ? `\n${passed}/${passed + failed} video-autopsy checks passed\nVIDEO AUTOPSY BROKEN`
    : `\n${passed}/${passed + failed} video-autopsy checks passed\nVIDEO AUTOPSY VERIFIED`
);
process.exit(failed ? 1 : 0);
