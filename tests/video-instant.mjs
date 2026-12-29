/**
 * "This video is not loading instantly fast."
 *
 * A phone, a 4G bar, and a feed card showing a grey pulsing slab labelled
 * VIDEO one minute after the post went up. The photo next to it never does
 * that, and the reason is an old asymmetry: at pick time the composer measures
 * a photo — dimensions, dominant colour, a 24px blur-up thumbnail — and the
 * ledger carries all three, so the next feed paints a preview OF the photo
 * before a byte of it arrives. A video was explicitly skipped by that
 * measurement, so its reserved box had nothing to wear but the skeleton until
 * the video's own bytes trickled in over the radio.
 *
 * The fix gives a video the same first paint as a photo, at both ends:
 *
 *   - at pick time, readMediaGeometry SEEKS the staged video (bytes the phone
 *     already holds — no network) and measures the frame it lands on: colour
 *     and blur-up, into the same ledger columns photos use. The frame is the
 *     MIDDLE of the clip, because the starting frame is a title page — intro
 *     cards, logo slabs, black fades — and a phone looked at one and said,
 *     correctly, "the starting frame is not looking good";
 *   - every surface that shows a still (feed stage, viewer, the composer's
 *     staged card) parks the paused element on that same middle frame, and the
 *     first play rewinds to the top: a face is a face, not a surprise start;
 *   - for posts that predate that (the drum line itself), the owner's device
 *     heals the ledger: the first time a frame decodes on a stage with nothing
 *     to wear, the frame is measured and posted to /api/media/placeholder,
 *     which fills every empty copy of the placeholder (asset, post,
 *     post_media, message, story) in one guarded write. Owner-only, empty-only,
 *     once per stage — a heal is a kindness, not a rewrite.
 *
 * Playback itself stays tap-to-play with preload=metadata: instant to SEE is
 * the promise; instant to stream somebody else's megabytes on a metered radio
 * was never asked for and would cost the data-saver crowd dearly.
 *
 * Run: npm run test:video-instant   (no server needed)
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
globalThis.window = dom.window;
const React = (await import("react")).default;

// Canvas pixels for suites that check DECISIONS, not pixels: a flat mid-grey
// frame. Installed per-suite because dom.mjs's dumb context returns no pixels
// and a composition suite must never depend on a colour.
const installPixelCanvas = (window, dataUrl) => {
  const ctx = {
    drawImage() {},
    getImageData: (_x, _y, w, h) => ({
      data: new Uint8ClampedArray(Math.max(1, w * h * 4)).fill(120),
      width: w,
      height: h,
    }),
  };
  window.HTMLCanvasElement.prototype.getContext = () => ctx;
  window.HTMLCanvasElement.prototype.toDataURL = () => dataUrl;
};

// Every <video> the app creates, so a suite can drive the events a real
// browser would fire: jsdom's media elements load nothing and seek nowhere.
const spyVideos = () => {
  const created = [];
  const d = globalThis.document;
  const orig = d.createElement.bind(d);
  d.createElement = (tag, ...rest) => {
    const el = orig(tag, ...rest);
    if (String(tag).toLowerCase() === "video") created.push(el);
    return el;
  };
  return created;
};

const give = (el, props) => {
  for (const [k, v] of Object.entries(props)) {
    Object.defineProperty(el, k, { value: v, configurable: true });
  }
};

let PostMedia = null;
let readMediaGeometry = null;
try {
  ({ PostMedia, readMediaGeometry } = await import("../src/components/PostMedia.tsx"));
} catch (err) {
  console.log(`  import error: ${err && err.message}`);
}

await check("a video is measured like a photo: seek a frame, carry its shape", async () => {
  const created = spyVideos();
  const geoPromise = readMediaGeometry("/api/media/v1", "video/mp4", { timeoutMs: 4000 });
  await new Promise((r) => setTimeout(r, 10));
  const el = created[created.length - 1];
  assert.ok(el, "measuring a video must create a video element off bytes the phone holds");
  give(el, { duration: 64, videoWidth: 1280, videoHeight: 720 });
  el.dispatchEvent(new dom.window.Event("loadedmetadata"));
  assert.ok(
    Number(el.currentTime) > 0,
    `the measurement must SEEK into the clip (currentTime=${el.currentTime}) — frame zero of a drum line is a black fade`
  );
  assert.equal(
    Number(el.currentTime),
    32,
    "and it must seek the MIDDLE: the starting frame of a clip is its title page — intro card, logo slab, black fade — not its face"
  );
  el.dispatchEvent(new dom.window.Event("seeked"));
  const geo = await geoPromise;
  assert.equal(geo.w, 1280, "the frame's width is the ledger's width");
  assert.equal(geo.h, 720, "and its height, so the feed reserves the exact box");
});

await check("a video that never seeks still resolves: the guard hands back what it has", async () => {
  const created = spyVideos();
  const started = Date.now();
  const geo = await readMediaGeometry("/api/media/v2", "video/mp4", { timeoutMs: 80 });
  assert.ok(Date.now() - started < 1500, "the guard must fire, not hang a publish");
  assert.equal(geo.bg, "", "no frame, no colour: the skeleton stays honest");
  assert.equal(geo.lqip, "", "and no blur: a placeholder must never invent a face");
  assert.ok(created.length >= 1, "the attempt was still made");
});

await check("the stage wears the video's own frame the moment the ledger has one", async () => {
  const withFrame = await dom.mount(
    React.createElement(PostMedia, {
      url: "/api/media/v1",
      mime: "video/mp4",
      width: 1280,
      height: 720,
      lqip: "data:image/jpeg;base64,AAAA",
    })
  );
  assert.ok(
    withFrame.container.querySelector("[data-lqip-layer]"),
    "a video with a measured frame must paint it, blurred, in the first render — not a grey slab"
  );
  assert.equal(
    withFrame.container.querySelector("[data-post-media]")?.getAttribute("data-media-lqip"),
    "true",
    "and say so on the stage, so a screenshot can prove which paint a phone wore"
  );
  await withFrame.unmount();

  const bare = await dom.mount(
    React.createElement(PostMedia, { url: "/api/media/v0", mime: "video/mp4", width: 1280, height: 720 })
  );
  assert.match(
    bare.container.textContent || "",
    /video/i,
    "a video with no frame yet still promises in words, exactly as before"
  );
  await bare.unmount();
});

await check("the paused element parks on the clip's face; the first play rewinds to the top", async () => {
  const view = await dom.mount(
    React.createElement(PostMedia, { url: "/api/media/p1", mime: "video/mp4", width: 1280, height: 720 })
  );
  const v = view.container.querySelector("video");
  assert.ok(v, "the stage holds its video");
  give(v, { duration: 64 });
  await dom.act(async () => {
    v.dispatchEvent(new dom.window.Event("loadedmetadata", { bubbles: true }));
  });
  assert.equal(
    Number(v.currentTime),
    32,
    "the paused still must be the middle of the clip — the starting frame is a title page, not the content"
  );
  await dom.act(async () => {
    v.dispatchEvent(new dom.window.Event("play", { bubbles: true }));
  });
  assert.equal(
    Number(v.currentTime),
    0,
    "and the first play rewinds to the top: a parked still must never become a surprise start"
  );
  v.currentTime = 7;
  await dom.act(async () => {
    v.dispatchEvent(new dom.window.Event("play", { bubbles: true }));
  });
  assert.equal(
    Number(v.currentTime),
    7,
    "a pause-and-resume mid-clip is the person's own business — no second rewind"
  );
  await view.unmount();
});

await check("the composer's staged preview wears the same face", async () => {
  const { AttachmentPreview } = await import("../src/components/AttachmentPreview.tsx");
  const view = await dom.mount(
    React.createElement(AttachmentPreview, {
      url: "blob:stub",
      mime: "video/mp4",
      name: "drum.mp4",
      size: 1600000,
      onRemove: () => {},
    })
  );
  const v = view.container.querySelector("video");
  assert.ok(v, "the staged card holds its video");
  give(v, { duration: 64 });
  await dom.act(async () => {
    v.dispatchEvent(new dom.window.Event("loadedmetadata", { bubbles: true }));
  });
  assert.equal(
    Number(v.currentTime),
    32,
    "the Create Post sheet must show the clip's face, not its title page"
  );
  await dom.act(async () => {
    v.dispatchEvent(new dom.window.Event("play", { bubbles: true }));
  });
  assert.equal(
    Number(v.currentTime),
    0,
    "and pressing play in the sheet starts at the top, like every player the person trusts"
  );
  await view.unmount();
});

await check("one formula names the face, everywhere", async () => {
  const post = readFileSync(new URL("../src/components/PostMedia.tsx", import.meta.url), "utf8");
  const attach = readFileSync(new URL("../src/components/AttachmentPreview.tsx", import.meta.url), "utf8");
  assert.match(post, /export function representativeVideoTime/, "the formula lives in one place, exported");
  assert.match(post, /representativeVideoTime\(dur\)/, "the measurement seeks it");
  assert.match(
    attach,
    /representativeVideoTime/,
    "and every surface that shows a still asks the same formula — two formulas would drift into two faces"
  );
});

await check("an old video heals its placeholder on first decoded frame — once, and only when bare", async () => {
  installPixelCanvas(dom.window, "data:image/jpeg;base64,HEALFRAME");
  dom.stubFetch(async () => ({ ok: true, status: 200, body: { healed: true } }));

  const bare = await dom.mount(
    React.createElement(PostMedia, {
      url: "/api/media/old1",
      mime: "video/mp4",
      width: 1280,
      height: 720,
      heal: true,
    })
  );
  const video = bare.container.querySelector("video");
  assert.ok(video, "the stage holds its video");
  give(video, { videoWidth: 1280, videoHeight: 720 });
  await dom.act(async () => {
    video.dispatchEvent(new dom.window.Event("loadeddata", { bubbles: true }));
  });
  await new Promise((r) => setTimeout(r, 10));
  const posts = dom.calls.filter((c) => String(c.url).includes("/api/media/placeholder"));
  assert.equal(posts.length, 1, `first decoded frame on a bare stage must heal the ledger (saw ${posts.length})`);
  const body = JSON.parse(posts[0].init?.body || "{}");
  assert.equal(body.url, "/api/media/old1", "the heal names the asset it feeds");
  assert.ok(String(body.lqip).includes("HEALFRAME"), "and carries the measured frame, not a rumour of it");

  await dom.act(async () => {
    video.dispatchEvent(new dom.window.Event("loadeddata", { bubbles: true }));
  });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(
    dom.calls.filter((c) => String(c.url).includes("/api/media/placeholder")).length,
    1,
    "a second frame on the same stage adds nothing: once is a heal, twice is a loop"
  );
  await bare.unmount();

  dom.stubFetch(async () => ({ ok: true, status: 200, body: { healed: true } }));
  const clothed = await dom.mount(
    React.createElement(PostMedia, {
      url: "/api/media/new1",
      mime: "video/mp4",
      width: 1280,
      height: 720,
      lqip: "data:image/jpeg;base64,AAAA",
      heal: true,
    })
  );
  const v2 = clothed.container.querySelector("video");
  give(v2, { videoWidth: 1280, videoHeight: 720 });
  await dom.act(async () => {
    v2.dispatchEvent(new dom.window.Event("loadeddata", { bubbles: true }));
  });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(
    dom.calls.filter((c) => String(c.url).includes("/api/media/placeholder")).length,
    0,
    "a stage already wearing its frame has nothing to heal — viewers never write"
  );
  await clothed.unmount();
});

await check("the heal endpoint is owner-guarded and fills only empties", async () => {
  const src = readFileSync(new URL("../src/app/api/media/placeholder/route.ts", import.meta.url), "utf8");
  assert.match(src, /getCurrentUser/, "a heal is a write: it needs a session");
  assert.match(src, /401/, "and refuses the anonymous");
  assert.match(src, /uploader_id/, "the asset's uploader is fetched, not assumed");
  assert.match(src, /403/, "and a stranger's heal is refused — kindness, not rewrite");
  for (const table of ["media_assets", "posts", "post_media", "messages"]) {
    assert.ok(
      new RegExp(`UPDATE ${table}[\\s\\S]{0,220}?lqip = ''`).test(src),
      `UPDATE ${table} must fill ONLY empty placeholders — overwriting a measured frame would rewrite history`
    );
  }
  assert.match(src, /stories/, "and stories, the last copy of the placeholder");
});

await check("the upload chain carries a video's geometry: mime never gates it", async () => {
  const upload = readFileSync(new URL("../src/app/api/media/upload/route.ts", import.meta.url), "utf8");
  assert.match(
    upload,
    /saveUploadedMedia\(user\.id, file, purpose, \{ w, h, bg, lqip \}\)/,
    "the door stores whatever the phone measured, for any mime"
  );
  const app = readFileSync(new URL("../src/components/ElskuApp.tsx", import.meta.url), "utf8");
  const at = app.indexOf("void readMediaGeometry(item.url");
  assert.ok(at > 0, "the composer still measures every staged pick");
  const slice = app.slice(at, at + 700);
  assert.match(slice, /bg: d\.bg, lqip: d\.lqip/, "and patches colour+blur onto the staged item itself");
  const patchLine = slice.slice(0, slice.indexOf("bg: d.bg, lqip: d.lqip"));
  assert.ok(
    !/kindOfMime\([^)]*\)\s*===\s*"image"/.test(patchLine),
    "with no image gate ahead of the patch: a video's measurement must reach the ledger too"
  );
});

await check("the feed card asks its own posts to heal", async () => {
  const app = readFileSync(new URL("../src/components/ElskuApp.tsx", import.meta.url), "utf8");
  const at = app.indexOf("<PostMedia\n              url={post.media_url}");
  assert.ok(at > 0, "the feed card is where the grey slab was reported");
  const slice = app.slice(at, at + 500);
  assert.match(
    slice,
    /heal=\{me\?\.id === post\.author_id\}/,
    "only the author's own device heals their old posts — a viewer's radio is not a migration tool"
  );
});

await check("a video the radio cannot deliver says so on the stage, and offers a retry", async () => {
  const view = await dom.mount(
    React.createElement(PostMedia, { url: "/api/media/err1", mime: "video/mp4", width: 1280, height: 720 })
  );
  const v = view.container.querySelector("video");
  assert.ok(v, "the stage holds its video");
  await dom.act(async () => {
    v.dispatchEvent(new dom.window.Event("error", { bubbles: true }));
  });
  const text = view.container.textContent || "";
  assert.match(
    text,
    /could not load|can.?t play|won.?t play/i,
    "a video the device cannot fetch must say so in persistent words, not sit a blur for ever"
  );
  const retry = view.container.querySelector("[data-media-retry]");
  assert.ok(retry, "and offer a tap that tries again — silence plus a dead tap is the old disease");
  await dom.tap(retry);
  assert.ok(view.container.querySelector("video"), "the retry puts a fresh element on the stage");
  assert.ok(
    !/could not load/i.test(view.container.textContent || ""),
    "and the words step down when the second attempt begins"
  );
  await view.unmount();
});

await check("data saver starves the megabytes, never the metadata", async () => {
  // The probe's testimony: server 206s in ~400ms, edge identical, and a bare
  // element on the very phone READY in 47ms — while the feed's box sat blind
  // for thirty-two minutes. The one flag the probe element did not carry was
  // dataSaver, which set preload="none" and forbade the stage even the
  // kilobytes of metadata that buy the frame, the duration and the visible
  // controls. "Manual play" was always guaranteed by tap-to-play; blindness
  // was never part of the promise.
  const view = await dom.mount(
    React.createElement(PostMedia, {
      url: "/api/media/ds1",
      mime: "video/mp4",
      width: 1280,
      height: 720,
      dataSaver: true,
    })
  );
  const v = view.container.querySelector("video");
  assert.ok(v, "the stage holds its video");
  assert.equal(
    v.getAttribute("preload"),
    "metadata",
    "a data-saver phone sat a blur for thirty-two minutes because the stage was forbidden the metadata; the megabytes still wait for the tap"
  );
  await view.unmount();
});

await check("a stage silent too long speaks, and hands over the probe", async () => {
  const view = await dom.mount(
    React.createElement(PostMedia, {
      url: "/api/media/s1",
      mime: "video/mp4",
      width: 1280,
      height: 720,
      stallMs: 40,
    })
  );
  assert.ok(
    !view.container.querySelector("[data-media-stall]"),
    "nothing accuses the radio before the window passes"
  );
  await dom.act(async () => {
    await new Promise((r) => setTimeout(r, 90));
  });
  const stall = view.container.querySelector("[data-media-stall]");
  assert.ok(
    stall,
    "twenty seconds of blur with nothing to tap is silence — the stage must say still loading"
  );
  assert.ok(
    stall.querySelector("a[href='/diagnostics/video']"),
    "and in a WebView shell with no address bar, the probe link is the only door to the instrument"
  );
  await view.unmount();
});

await check("the video probe exists: the instrument that ends the guessing", async () => {
  // "The video on post is still not playing" — after Range, after speech, the
  // remaining suspects all live outside this sandbox (CDN edge cache, the
  // Workers runtime's ranged read, the WebView's media pipeline). Four rounds
  // of reasoned fixes without device confirmation were rejected as a method;
  // the probe page is the instrument that writes the device's own testimony to
  // the screen, for one screenshot to carry home.
  const src = readFileSync(new URL("../src/app/diagnostics/video/page.tsx", import.meta.url), "utf8");
  assert.match(src, /data-probe-run/, "one tap starts it — the person's whole effort");
  assert.match(src, /data-probe-log/, "and every answer lands as persistent words, not a toast");
  assert.match(src, /bytes=-64/, "the tail range — the metadata atom's usual address — must be asked");
  assert.match(src, /cb=/, "and a cache-buster must separate the edge's memory from the origin's truth");
  assert.match(
    src,
    /loadedmetadata[\s\S]{0,900}error/,
    "the element's own events, with readyState and networkState, are the testimony"
  );
  // v2: after a phone showed a pure black box with metadata landed, the probe
  // had to stop interviewing the network and start interviewing the STAGE.
  assert.ok(
    src.includes('from "@/components/PostMedia"'),
    "it mounts the REAL feed stage, not a lookalike"
  );
  assert.match(src, /dataSaver=\{true\}/, "twice: data saver on and off, because that flag once starved a phone for thirty-two minutes");
  assert.match(src, /\.play\(\)/, "a programmatic play attempt,");
  assert.match(src, /REFUSED/, "whose refusal — named by the WebView itself — is the whole diagnosis when taps do nothing");
  assert.match(src, /elementFromPoint/, "and a tap audit: whatever receives the finger at the stage's centre has nowhere to hide");
  const app = readFileSync(new URL("../src/components/ElskuApp.tsx", import.meta.url), "utf8");
  assert.match(app, /data-probe-door/, "the composer foot carries a permanent door: the shell has no address bar");
});

// ── The feed plays like the big apps ───────────────────────────────────────
// "Why is this the way other big social media app do it" — because they never
// ask for a tap: a video that enters the view starts muted (muted playback
// needs no permission anywhere Chrome runs), scrolls away pauses, and the
// sound is one tap on a speaker. Data saver keeps its own promise: Manual
// Play means manual.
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

await check("a video that enters the view starts muted, no tap asked", async () => {
  const origPlay = dom.window.HTMLMediaElement.prototype.play;
  const plays = [];
  dom.window.HTMLMediaElement.prototype.play = function () {
    plays.push({ muted: this.muted });
    Object.defineProperty(this, "paused", { configurable: true, value: false });
    return Promise.resolve();
  };
  const cbs = installIO();
  try {
    const view = await dom.mount(
      React.createElement(PostMedia, { url: "/api/media/av1", mime: "video/mp4", width: 1280, height: 720 })
    );
    const stage = view.container.querySelector("[data-post-media]");
    await dom.act(async () => {
      fireIO(cbs, stage, 1);
      await new Promise((r) => setTimeout(r, 40));
    });
    assert.equal(plays.length, 1, `entering the view must start playback by itself (saw ${plays.length})`);
    assert.equal(plays[0].muted, true, "muted: the one flavour of playback no WebView may refuse");
    await view.unmount();
  } finally {
    dom.window.HTMLMediaElement.prototype.play = origPlay;
    delete dom.window.IntersectionObserver;
  }
});

await check("scrolling past pauses it: the feed never spends radio behind your back", async () => {
  const origPlay = dom.window.HTMLMediaElement.prototype.play;
  const origPause = dom.window.HTMLMediaElement.prototype.pause;
  let pauses = 0;
  dom.window.HTMLMediaElement.prototype.play = function () {
    Object.defineProperty(this, "paused", { configurable: true, value: false });
    return Promise.resolve();
  };
  dom.window.HTMLMediaElement.prototype.pause = function () {
    pauses++;
    Object.defineProperty(this, "paused", { configurable: true, value: true });
  };
  const cbs = installIO();
  try {
    const view = await dom.mount(
      React.createElement(PostMedia, { url: "/api/media/av2", mime: "video/mp4", width: 1280, height: 720 })
    );
    const stage = view.container.querySelector("[data-post-media]");
    await dom.act(async () => {
      fireIO(cbs, stage, 1);
      await new Promise((r) => setTimeout(r, 30));
      fireIO(cbs, stage, 0);
      await new Promise((r) => setTimeout(r, 30));
    });
    assert.ok(pauses >= 1, "leaving the view must pause what entering started");
    await view.unmount();
  } finally {
    dom.window.HTMLMediaElement.prototype.play = origPlay;
    dom.window.HTMLMediaElement.prototype.pause = origPause;
    delete dom.window.IntersectionObserver;
  }
});

await check("data saver keeps its Manual Play promise: seen, never auto-started", async () => {
  const origPlay = dom.window.HTMLMediaElement.prototype.play;
  let plays = 0;
  dom.window.HTMLMediaElement.prototype.play = function () {
    plays++;
    return Promise.resolve();
  };
  const cbs = installIO();
  try {
    const view = await dom.mount(
      React.createElement(PostMedia, {
        url: "/api/media/av3",
        mime: "video/mp4",
        width: 1280,
        height: 720,
        dataSaver: true,
      })
    );
    const stage = view.container.querySelector("[data-post-media]");
    await dom.act(async () => {
      fireIO(cbs, stage, 1);
      await new Promise((r) => setTimeout(r, 40));
    });
    assert.equal(plays, 0, "Manual Play is a promise the setting makes in words; autoplay must honour it");
    await view.unmount();
  } finally {
    dom.window.HTMLMediaElement.prototype.play = origPlay;
    delete dom.window.IntersectionObserver;
  }
});

// ── r226: the same complaint, on the phone that actually reported it ────────
// "It is not pausing on its own as I scroll away from the video." Every report
// from the CPH2217 in the inbox carries `dataSaver: True`, and its trails run
// `tap: play with sound` → `playing` → `presenter: canvas wearing the picture`
// with NO `left view:` entry at all: the whole view-manager effect used to
// `return` on dataSaver, so a data-saver phone had no manager whatsoever.
// Manual Play is a promise about STARTING playback. It was never a promise to
// keep playing to nobody — stopping is the half that saves the radio.
await check("a data-saver phone's own clip stops on its own when they scroll away", async () => {
  const origPlay = dom.window.HTMLMediaElement.prototype.play;
  const origPause = dom.window.HTMLMediaElement.prototype.pause;
  const plays = [];
  let pauses = 0;
  dom.window.HTMLMediaElement.prototype.play = function () {
    plays.push({ muted: this.muted });
    Object.defineProperty(this, "paused", { configurable: true, value: false });
    return Promise.resolve();
  };
  dom.window.HTMLMediaElement.prototype.pause = function () {
    pauses += 1;
    Object.defineProperty(this, "paused", { configurable: true, value: true });
  };
  const cbs = installIO();
  try {
    const view = await dom.mount(
      React.createElement(PostMedia, {
        url: "/api/media/saver-scroll-away",
        mime: "video/mp4",
        width: 720,
        height: 1280,
        dataSaver: true,
      })
    );
    const stage = view.container.querySelector("[data-post-media]");
    const v = view.container.querySelector("video");
    await dom.tap(stage); // the person starts it themselves, which is what Manual Play means
    assert.equal(plays.length, 1, "their tap plays it");
    await dom.act(async () => {
      fireIO(cbs, stage, 0); // scrolled away
      await new Promise((r) => setTimeout(r, 20));
    });
    assert.equal(pauses, 1, `a data-saver phone must get the pause too, got ${pauses}`);
    assert.equal(v.paused, true, "and the element really is paused, not merely asked to be");
    await view.unmount();
  } finally {
    dom.window.HTMLMediaElement.prototype.play = origPlay;
    dom.window.HTMLMediaElement.prototype.pause = origPause;
    delete dom.window.IntersectionObserver;
  }
});

await check("and scrolling back never auto-starts it: Manual Play holds in both directions", async () => {
  const origPlay = dom.window.HTMLMediaElement.prototype.play;
  const origPause = dom.window.HTMLMediaElement.prototype.pause;
  const plays = [];
  dom.window.HTMLMediaElement.prototype.play = function () {
    plays.push({ muted: this.muted });
    Object.defineProperty(this, "paused", { configurable: true, value: false });
    return Promise.resolve();
  };
  dom.window.HTMLMediaElement.prototype.pause = function () {
    Object.defineProperty(this, "paused", { configurable: true, value: true });
  };
  const cbs = installIO();
  try {
    const view = await dom.mount(
      React.createElement(PostMedia, {
        url: "/api/media/saver-no-resume",
        mime: "video/mp4",
        width: 720,
        height: 1280,
        dataSaver: true,
      })
    );
    const stage = view.container.querySelector("[data-post-media]");
    await dom.tap(stage);
    await dom.act(async () => {
      fireIO(cbs, stage, 0);
      await new Promise((r) => setTimeout(r, 10));
    });
    const before = plays.length;
    await dom.act(async () => {
      fireIO(cbs, stage, 1); // scrolled back
      await new Promise((r) => setTimeout(r, 30));
    });
    assert.equal(plays.length, before, "a data-saver phone is never auto-started — not on the way in, and not on the way back");
    await view.unmount();
  } finally {
    dom.window.HTMLMediaElement.prototype.play = origPlay;
    dom.window.HTMLMediaElement.prototype.pause = origPause;
    delete dom.window.IntersectionObserver;
  }
});

await check("the data-saver gate sits on the START, not on the whole view manager", async () => {
  const src = readFileSync("src/components/PostMedia.tsx", "utf8");
  assert.ok(!/if \(!isVideo \|\| dataSaver \|\| videoFailed\) return;/.test(src), "the effect must not bail out on dataSaver: that is how a saver phone lost its pause");
  assert.match(src, /if \(!isVideo \|\| videoFailed\) return;/, "the manager installs for every video that has not failed");
  assert.match(src, /if \(dataSaver\) continue;\s*\n\s*\/\/ Backed off/, "and the saver gate lives in the start half of the callback, one line above the backoff gate");
  assert.match(src, /Manual Play is a promise the setting makes in words/, "with the reason written where the next reader will hit it");
});

await check("the sound is one tap away: the speaker glyph unmutes without pausing", async () => {
  const view = await dom.mount(
    React.createElement(PostMedia, { url: "/api/media/av4", mime: "video/mp4", width: 1280, height: 720 })
  );
  const v = view.container.querySelector("video");
  const sound = view.container.querySelector("[data-media-sound]");
  assert.ok(sound, "a muted feed video must wear its speaker: silence you cannot lift is the old disease");
  assert.equal(v.muted, true, "the feed starts silent, like every big feed");
  await dom.tap(sound);
  assert.equal(v.muted, false, "one tap on the speaker lifts the silence");
  await dom.tap(sound);
  assert.equal(v.muted, true, "and one tap returns it");
  await view.unmount();
});

await check("a clip the ledger names hvc1 is presented by canvas, not by the layer that lies", async () => {
  const view = await dom.mount(
    React.createElement(PostMedia, {
      url: "/api/media/av6",
      mime: "video/mp4",
      width: 1280,
      height: 720,
      codec: "hvc1",
    })
  );
  const canvas = view.container.querySelector("[data-media-canvas]");
  const v = view.container.querySelector("video");
  assert.ok(canvas, "an untrusted paint codec must be presented through the canvas, which composites honestly");
  assert.match(v.className, /opacity-0/, "while the video element keeps decoding, heard but not seen");
  await view.unmount();
});

await check("a clip named avc1 keeps the native layer", async () => {
  const view = await dom.mount(
    React.createElement(PostMedia, {
      url: "/api/media/av7",
      mime: "video/mp4",
      width: 1280,
      height: 720,
      codec: "avc1",
    })
  );
  assert.ok(!view.container.querySelector("[data-media-canvas]"), "H.264 is the codec every paint path trusts; no painter over it");
  const v = view.container.querySelector("video");
  await dom.act(async () => {
    v.dispatchEvent(new dom.window.Event("loadedmetadata", { bubbles: true }));
  });
  assert.ok(!/opacity-0/.test(v.className), "and the native layer stays visible once metadata lands");
  await view.unmount();
});

await check("a blind stage offers a repaint that re-hangs the video layer", async () => {
  const origPlay = dom.window.HTMLMediaElement.prototype.play;
  dom.window.HTMLMediaElement.prototype.play = function () {
    return Promise.resolve();
  };
  try {
    const view = await dom.mount(
      React.createElement(PostMedia, {
        url: "/api/media/av5",
        mime: "video/mp4",
        width: 1280,
        height: 720,
        frameGraceMs: 40,
      })
    );
    const first = view.container.querySelector("video");
    Object.defineProperty(first, "paused", { configurable: true, value: false });
    await dom.act(async () => {
      first.dispatchEvent(new dom.window.Event("playing", { bubbles: true }));
      await new Promise((r) => setTimeout(r, 140));
    });
    const blind = view.container.querySelector("[data-media-blind]");
    assert.ok(blind, "the blindness is spoken");
    const repaint = blind.querySelector("button");
    await dom.tap(repaint);
    const second = view.container.querySelector("video");
    assert.ok(second && second !== first, "the repaint puts a fresh element on the stage — a new layer to hang");
    assert.ok(!view.container.querySelector("[data-media-blind]"), "and the words step down while the second attempt begins");
    await view.unmount();
  } finally {
    dom.window.HTMLMediaElement.prototype.play = origPlay;
  }
});

await check("a video that plays without ever announcing metadata is still shown", async () => {
  // The reported disease, measured: "I hear the video playing but the black is
  // covering it." The clip is H.264 (the converter's own ffprobe named it avc1
  // on the runner), so nothing about the format explains a black sheet. What
  // does: `loaded` was the child of ONE event, and a WebView that drops
  // loadedmetadata leaves the picture at opacity-0 under its own placeholder
  // while the audio runs and the speaker glyph smiles on top.
  const view = await dom.mount(
    React.createElement(PostMedia, {
      url: "/api/media/dropped-event",
      mime: "video/mp4",
      width: 1280,
      height: 720,
      codec: "avc1",
    })
  );
  const v = view.container.querySelector("video");
  Object.defineProperty(v, "readyState", { configurable: true, value: 4 });
  Object.defineProperty(v, "videoWidth", { configurable: true, value: 1280 });
  Object.defineProperty(v, "videoHeight", { configurable: true, value: 720 });
  await dom.act(async () => {
    v.dispatchEvent(new dom.window.Event("playing", { bubbles: true }));
  });
  assert.ok(!/opacity-0/.test(v.className), "an audible, playing video must never stay invisible");
  const stage = view.container.querySelector("[data-post-media]");
  assert.equal(
    stage.getAttribute("data-media-loaded"),
    "true",
    "the stage believes its own element, not one event a WebView can drop"
  );
  assert.ok(!view.container.querySelector("[data-media-skeleton]"), "and the placeholder steps off the picture");
  await view.unmount();
});

await check("readiness is proved on a poll, not only when an event happens to arrive", async () => {
  const view = await dom.mount(
    React.createElement(PostMedia, {
      url: "/api/media/poll-proof",
      mime: "video/mp4",
      width: 1280,
      height: 720,
      codec: "avc1",
    })
  );
  const v = view.container.querySelector("video");
  Object.defineProperty(v, "readyState", { configurable: true, value: 2 });
  Object.defineProperty(v, "videoWidth", { configurable: true, value: 1280 });
  // No event at all: the element simply becomes ready, the way a real one does
  // when its metadata landed before React hung the listener.
  await dom.act(async () => {
    await new Promise((r) => setTimeout(r, 400));
  });
  assert.equal(
    view.container.querySelector("[data-post-media]").getAttribute("data-media-loaded"),
    "true",
    "a stage that never stops asking its element cannot sit a placeholder over a ready picture"
  );
  await view.unmount();
});

await check("blindness is repainted through the canvas whatever the ledger says", async () => {
  const origPlay = dom.window.HTMLMediaElement.prototype.play;
  dom.window.HTMLMediaElement.prototype.play = function () {
    return Promise.resolve();
  };
  try {
    const view = await dom.mount(
      React.createElement(PostMedia, {
        url: "/api/media/blind-avc1",
        mime: "video/mp4",
        width: 1280,
        height: 720,
        codec: "avc1",
        frameGraceMs: 20,
      })
    );
    const v = view.container.querySelector("video");
    Object.defineProperty(v, "paused", { configurable: true, value: false });
    await dom.act(async () => {
      v.dispatchEvent(new dom.window.Event("playing", { bubbles: true }));
      await new Promise((r) => setTimeout(r, 60));
    });
    assert.ok(
      view.container.querySelector("[data-media-canvas]"),
      "the ledger's codec was wrong once already: what the stage can see decides, and sound without picture is repainted on the surface that composites honestly"
    );
    assert.match(v.className, /opacity-0/, "the lying layer keeps decoding, heard but not seen");
    await dom.act(async () => {
      await new Promise((r) => setTimeout(r, 80));
    });
    assert.ok(
      view.container.querySelector("[data-media-blind]"),
      "and when the remedy cannot prove pixels either, the person is told in words and given doors"
    );
    await view.unmount();
  } finally {
    dom.window.HTMLMediaElement.prototype.play = origPlay;
  }
});

await check("a frame callback that answers synchronously cannot take the stack down", async () => {
  // Found by the autopsy suite blowing up: a requestVideoFrameCallback that
  // invokes its callback before returning (a stub, or a WebView in a mood)
  // turned the painter's chain into unbounded recursion. The painter now
  // notices the answer arriving while its own request is still on the stack
  // and hands the driving to a timer, which is always async.
  const proto = dom.window.HTMLMediaElement.prototype;
  const orig = proto.requestVideoFrameCallback;
  let calls = 0;
  proto.requestVideoFrameCallback = function (cb) {
    calls += 1;
    cb(0, {});
    return calls;
  };
  try {
    const view = await dom.mount(
      React.createElement(PostMedia, {
        url: "/api/media/sync-rvfc",
        mime: "video/mp4",
        width: 640,
        height: 360,
        codec: "hvc1",
      })
    );
    await dom.act(async () => {
      await new Promise((r) => setTimeout(r, 80));
    });
    assert.ok(view.container.querySelector("[data-media-canvas]"), "the painter is still on the stage");
    assert.ok(calls < 50, `the loop must hand over to a timer instead of recursing (calls=${calls})`);
    await view.unmount();
  } finally {
    if (orig) proto.requestVideoFrameCallback = orig;
    else delete proto.requestVideoFrameCallback;
  }
});

// ── The shell presenter ──────────────────────────────────────────────────────
// Two phones, both `ElskuApp/1.5.0`, both measuring the same thing: the video
// element visible (opacity 1), ready (readyState 4), playing, audible, frames
// presented — and the rectangle black. The clip was H.264 (ffprobe on a runner:
// codec=h264 tag=avc1, 1,648,543 bytes), so nothing about the format explains
// it. What is left is the one thing a page cannot see: the WebView's hardware
// overlay lying. So the shell stops depending on it, and presents through a
// canvas that proves its own pixels — with a door back to the phone's player,
// because a cure the person cannot refuse is not a cure.
const installPaintCanvas = (window, fill) => {
  const orig = window.HTMLCanvasElement.prototype.getContext;
  window.HTMLCanvasElement.prototype.getContext = () => ({
    drawImage() {},
    getImageData: (_x, _y, w, h) => {
      const data = new Uint8ClampedArray(Math.max(1, w * h * 4));
      if (typeof fill === "number") data.fill(fill);
      else
        for (let i = 0; i < data.length; i += 4) {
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
const SHELL_UA =
  "Mozilla/5.0 (Linux; Android 13; CPH2217 Build/TP1A.220905.001) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/159.0.8154.107 Mobile Safari/537.36 ElskuApp/1.5.0";
const withShellUa = async (fn) => {
  const nav = dom.window.navigator;
  Object.defineProperty(nav, "userAgent", { configurable: true, get: () => SHELL_UA });
  try {
    await fn();
  } finally {
    delete nav.userAgent;
  }
};
const readyVideo = async (view) => {
  const v = view.container.querySelector("video");
  Object.defineProperty(v, "readyState", { configurable: true, value: 4 });
  Object.defineProperty(v, "videoWidth", { configurable: true, value: 1280 });
  Object.defineProperty(v, "videoHeight", { configurable: true, value: 720 });
  await dom.act(async () => {
    v.dispatchEvent(new dom.window.Event("loadedmetadata", { bubbles: true }));
  });
  return v;
};

await check("inside the app shell a ready clip is presented through the canvas", async () => {
  await withShellUa(async () => {
    dom.window.localStorage.clear();
    const view = await dom.mount(
      React.createElement(PostMedia, {
        url: "/api/media/shell1",
        mime: "video/mp4",
        width: 1280,
        height: 720,
        codec: "avc1",
        paintProbeMs: 20,
      })
    );
    const v = await readyVideo(view);
    assert.ok(
      view.container.querySelector("[data-media-canvas]"),
      "the shell's video layer has been caught lying on two phones; the canvas carries the picture instead"
    );
    assert.match(v.className, /opacity-0/, "and the layer that lies keeps decoding underneath, heard but not seen");
    const stage = view.container.querySelector("[data-post-media]");
    assert.equal(stage.getAttribute("data-media-presenter"), "canvas", "the stage names the surface wearing the picture");
    assert.equal(stage.getAttribute("data-media-shell"), "true", "and that it knows it is inside the app shell");
    assert.ok(stage.hasAttribute("data-media-paint"), "plus the pixel verdict, where a confession will carry it");
    await view.unmount();
  });
});

await check("outside the shell the native layer keeps the picture", async () => {
  dom.window.localStorage.clear();
  const view = await dom.mount(
    React.createElement(PostMedia, {
      url: "/api/media/browser1",
      mime: "video/mp4",
      width: 1280,
      height: 720,
      codec: "avc1",
      paintProbeMs: 20,
    })
  );
  const v = await readyVideo(view);
  assert.ok(
    !view.container.querySelector("[data-media-canvas]"),
    "a browser that has never been caught lying keeps its own layer, its controls and its battery"
  );
  assert.ok(!/opacity-0/.test(v.className), "and the picture is on it");
  assert.equal(
    view.container.querySelector("[data-post-media]").getAttribute("data-media-presenter"),
    "native",
    "the stage says so out loud"
  );
  await view.unmount();
});

await check("a decoder that yields night is not covered by a second black sheet", async () => {
  const origCtx = installPaintCanvas(dom.window, 0);
  try {
    await withShellUa(async () => {
      dom.window.localStorage.clear();
      const view = await dom.mount(
        React.createElement(PostMedia, {
          url: "/api/media/shell-night",
          mime: "video/mp4",
          width: 1280,
          height: 720,
          codec: "avc1",
          paintProbeMs: 20,
          frameGraceMs: 20,
        })
      );
      const v = await readyVideo(view);
      Object.defineProperty(v, "paused", { configurable: true, value: false });
      // Night is a verdict about SUSTAINED black: the probes land at
      // advancing playback times, the way a playing clip's clock does.
      // Playback time stands still in jsdom unless the fixture moves it.
      let t = 0;
      Object.defineProperty(v, "currentTime", { configurable: true, value: t });
      const tick = setInterval(() => {
        t += 0.3;
        Object.defineProperty(v, "currentTime", { configurable: true, value: t });
      }, 20);
      await dom.act(async () => {
        v.dispatchEvent(new dom.window.Event("playing", { bubbles: true }));
        await new Promise((r) => setTimeout(r, 220));
      });
      clearInterval(tick);
      assert.ok(
        !view.container.querySelector("[data-media-canvas]"),
        "when the pixels themselves are night, a canvas over them is just another black sheet"
      );
      assert.ok(!/opacity-0/.test(v.className), "so the phone's own layer gets the picture back");
      assert.ok(view.container.querySelector("[data-media-blind]"), "and the person is told, in words, with doors out");
      await view.unmount();
    });
  } finally {
    dom.window.HTMLCanvasElement.prototype.getContext = origCtx;
  }
});

await check("a momentarily black frame does not step the canvas down for good", async () => {
  // The 2026-12-28 inbox report rep__aaf0c3fff96c2c07db63: a clip played for
  // sixty seconds across seven bursts (1,857 frames presented), and ONE
  // black pixel sample — `presenter: pixels are night, canvas stepped
  // down` — ended the canvas for good and declared the stage blind. A
  // single sampled frame cannot tell a decoder yielding night from a fade,
  // a black opening, or a dark scene crossing the probe's threshold for an
  // instant. The verdict must be SUSTAINED black at advancing playback
  // times; a painted sample in between is the picture coming back, and the
  // canvas must still be wearing it.
  let videoEl = null;
  const origCtx = dom.window.HTMLCanvasElement.prototype.getContext;
  dom.window.HTMLCanvasElement.prototype.getContext = () => ({
    drawImage() {},
    getImageData: (_x, _y, w, h) => {
      const data = new Uint8ClampedArray(Math.max(1, w * h * 4));
      if (!videoEl || videoEl.currentTime < 10.35) data.fill(0);
      else
        for (let i = 0; i < data.length; i += 4) {
          data[i] = (i * 7) % 251;
          data[i + 1] = (i * 13) % 249;
          data[i + 2] = (i * 29) % 247;
          data[i + 3] = 255;
        }
      return { data, width: w, height: h };
    },
  });
  const proto = dom.window.HTMLMediaElement.prototype;
  const origRvfc = proto.requestVideoFrameCallback;
  proto.requestVideoFrameCallback = function (cb) {
    cb(0, {});
    return 1;
  };
  try {
    await withShellUa(async () => {
      dom.window.localStorage.clear();
      const view = await dom.mount(
        React.createElement(PostMedia, {
          url: "/api/media/shell-fade",
          mime: "video/mp4",
          width: 1280,
          height: 720,
          codec: "avc1",
          paintProbeMs: 20,
          frameGraceMs: 120,
        })
      );
      const v = await readyVideo(view);
      videoEl = v;
      let t = 10.0;
      Object.defineProperty(v, "currentTime", { configurable: true, value: t });
      Object.defineProperty(v, "paused", { configurable: true, value: false });
      const tick = setInterval(() => {
        t += 0.3;
        Object.defineProperty(v, "currentTime", { configurable: true, value: t });
      }, 20);
      await dom.act(async () => {
        v.dispatchEvent(new dom.window.Event("playing", { bubbles: true }));
        await new Promise((r) => setTimeout(r, 260));
      });
      clearInterval(tick);
      assert.ok(
        view.container.querySelector("[data-media-canvas]"),
        "a fade through black is not a decoder yielding night: the canvas must still be wearing the picture when the pixels come back"
      );
      assert.ok(
        !view.container.querySelector("[data-media-blind]"),
        "and a clip that paints again must never be accused of blindness on one sample"
      );
      await view.unmount();
    });
  } finally {
    if (origRvfc) proto.requestVideoFrameCallback = origRvfc;
    else delete proto.requestVideoFrameCallback;
    dom.window.HTMLCanvasElement.prototype.getContext = origCtx;
  }
});

await check("the person can hand the picture back to their phone's player", async () => {
  await withShellUa(async () => {
    dom.window.localStorage.clear();
    const view = await dom.mount(
      React.createElement(PostMedia, {
        url: "/api/media/shell-door",
        mime: "video/mp4",
        width: 1280,
        height: 720,
        codec: "avc1",
        paintProbeMs: 20,
      })
    );
    const v = await readyVideo(view);
    const door = view.container.querySelector("[data-media-presenter-door]");
    assert.ok(door, "a cure the person cannot refuse is not a cure");
    await dom.tap(door);
    assert.ok(!view.container.querySelector("[data-media-canvas]"), "one tap and the phone's own layer wears the picture again");
    assert.ok(!/opacity-0/.test(v.className), "visible, with the controls the shell's own player draws");
    assert.equal(
      dom.window.localStorage.getItem("elsku.video-presenter"),
      "native",
      "and the choice is remembered instead of being asked again on the next scroll"
    );
    await view.unmount();
  });
});

// ── The tap is a promise ────────────────────────────────────────────────────
// Build f43c249, CPH2217, ElskuApp/1.5.0, measured itself:
//   events: tap: play with sound, waiting, loadedmetadata rs=1, tap: pause,
//           tap play REFUSED AbortError: interrupted by a call to pause()
//   readyState 1, currentTime 0, paused true, frames total=0
// Three taps from a person watching a black rectangle, each one toggling
// play/pause, the last aborted by our own pause — and the stage ending where it
// began. The view manager adds its own fight: "left view: paused" then
// "in view: muted autoplay attempt", so a clip the person started by hand, with
// sound, is paused behind their back and restarted silent.
const withIO = async (fn) => {
  const orig = dom.window.IntersectionObserver;
  let cb = null;
  class StubIO {
    constructor(callback) {
      cb = callback;
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  dom.window.IntersectionObserver = StubIO;
  const fire = (isIntersecting, ratio = isIntersecting ? 1 : 0) =>
    dom.act(async () => {
      cb([{ isIntersecting, intersectionRatio: ratio }]);
    });
  try {
    await fn({ fire });
  } finally {
    if (orig) dom.window.IntersectionObserver = orig;
    else delete dom.window.IntersectionObserver;
  }
};

await check("a tap on a stage that has not proved playback asks for play, never pause", async () => {
  const origPlay = dom.window.HTMLMediaElement.prototype.play;
  const origPause = dom.window.HTMLMediaElement.prototype.pause;
  let plays = 0;
  let pauses = 0;
  dom.window.HTMLMediaElement.prototype.play = function () {
    plays += 1;
    return new Promise(() => {}); // in flight, the way a starving radio leaves it
  };
  dom.window.HTMLMediaElement.prototype.pause = function () {
    pauses += 1;
  };
  try {
    const view = await dom.mount(
      React.createElement(PostMedia, { url: "/api/media/tap-fight", mime: "video/mp4", width: 1280, height: 720 })
    );
    const stage = view.container.querySelector("[data-post-media]");
    await dom.tap(stage);
    await dom.tap(stage);
    await dom.tap(stage);
    assert.equal(pauses, 0, "a person tapping a black rectangle is asking for the picture, not for silence");
    assert.ok(plays >= 1, "and every one of those taps keeps asking for play");
    await view.unmount();
  } finally {
    dom.window.HTMLMediaElement.prototype.play = origPlay;
    dom.window.HTMLMediaElement.prototype.pause = origPause;
  }
});

// ── r224: the reversal the person asked for ─────────────────────────────────
// "When I scroll away from a video that is playing it is supposed to stop on
// its own." r221 had the manager step out of a hand-started clip entirely, and
// that cured a real fight — but the fight was the manager pausing a clip the
// person was WATCHING and restarting it silent. Scrolling away is not
// watching: sound from an off-screen card is the radio spent behind nobody's
// benefit. Both halves of r221 that were actually about the person stay: a
// hand-started clip is never restarted SILENT, and the manager only ever
// resumes the playback the manager itself stopped.
const withMedia = async (fn) => {
  const origPlay = dom.window.HTMLMediaElement.prototype.play;
  const origPause = dom.window.HTMLMediaElement.prototype.pause;
  const log = { plays: [], pauses: 0 };
  dom.window.HTMLMediaElement.prototype.play = function () {
    log.plays.push({ muted: this.muted });
    Object.defineProperty(this, "paused", { configurable: true, value: false });
    return Promise.resolve();
  };
  dom.window.HTMLMediaElement.prototype.pause = function () {
    log.pauses += 1;
    Object.defineProperty(this, "paused", { configurable: true, value: true });
  };
  try {
    await fn(log);
  } finally {
    dom.window.HTMLMediaElement.prototype.play = origPlay;
    dom.window.HTMLMediaElement.prototype.pause = origPause;
  }
};

await check("a clip the person started by hand stops on its own when they scroll away", async () => {
  await withMedia(async (log) => {
    await withIO(async ({ fire }) => {
      const view = await dom.mount(
        React.createElement(PostMedia, { url: "/api/media/hand-started", mime: "video/mp4", width: 1280, height: 720 })
      );
      const v = view.container.querySelector("video");
      await dom.tap(view.container.querySelector("[data-post-media]"));
      assert.equal(log.pauses, 0, "a tap means play: nothing pauses yet");
      await fire(false); // scrolled out of view
      assert.equal(log.pauses, 1, "scrolling away must stop it on its own — sound from an off-screen card is nobody's choice");
      assert.equal(v.paused, true, "and the element itself is actually paused, not merely asked to be");
      await view.unmount();
    });
  });
});

await check("scrolled mostly away is scrolled away: the same 60% gate decides both directions", async () => {
  await withMedia(async (log) => {
    await withIO(async ({ fire }) => {
      const view = await dom.mount(
        React.createElement(PostMedia, { url: "/api/media/mostly-gone", mime: "video/mp4", width: 1280, height: 720 })
      );
      await fire(true, 1); // the manager's own muted autoplay starts
      assert.equal(log.plays.length, 1, "a clip that enters the view still starts by itself");
      await fire(true, 0.3); // a third of the card left on screen
      assert.equal(log.pauses, 1, `under 60% on screen the person has scrolled away, got ${log.pauses} pauses`);
      await view.unmount();
    });
  });
});

await check("a hand-started clip comes back with the sound the person chose, never restarted silent", async () => {
  await withMedia(async (log) => {
    await withIO(async ({ fire }) => {
      const view = await dom.mount(
        React.createElement(PostMedia, { url: "/api/media/comes-back", mime: "video/mp4", width: 1280, height: 720 })
      );
      await dom.tap(view.container.querySelector("[data-post-media]"));
      assert.equal(log.plays.at(-1).muted, false, "the tap plays it with sound");
      await fire(false);
      await fire(true, 1);
      assert.equal(log.plays.length, 2, "scrolling back resumes the clip the manager paused");
      assert.equal(log.plays.at(-1).muted, false, "and it comes back WITH SOUND — restarting it silent is the other half of what the two phones measured");
      await view.unmount();
    });
  });
});

await check("a clip the person paused with their own finger stays paused when they scroll back", async () => {
  await withMedia(async (log) => {
    await withIO(async ({ fire }) => {
      const view = await dom.mount(
        React.createElement(PostMedia, { url: "/api/media/their-pause", mime: "video/mp4", width: 1280, height: 720 })
      );
      const stage = view.container.querySelector("[data-post-media]");
      const v = view.container.querySelector("video");
      await dom.tap(stage); // play, with sound
      await dom.act(async () => {
        v.dispatchEvent(new dom.window.Event("playing", { bubbles: true })); // playback proved
      });
      await dom.tap(stage); // a finger on a proved playback is a request for quiet
      assert.equal(log.pauses, 1, "their own pause");
      const plays = log.plays.length;
      await fire(false); // scroll away: already paused, nothing to stop
      await fire(true, 1); // scroll back
      assert.equal(log.pauses, 1, "an already-paused clip is not paused again");
      assert.equal(log.plays.length, plays, "the manager only resumes what the manager stopped: their pause is theirs");
      await view.unmount();
    });
  });
});

await check("the manager still owns the autoplay it started, in both directions", async () => {
  await withMedia(async (log) => {
    await withIO(async ({ fire }) => {
      const view = await dom.mount(
        React.createElement(PostMedia, { url: "/api/media/owned-autoplay", mime: "video/mp4", width: 1280, height: 720 })
      );
      await fire(true, 1);
      assert.equal(log.plays.length, 1);
      assert.equal(log.plays.at(-1).muted, true, "an autoplay the manager starts is muted: that is the whole reason it needs no permission");
      await fire(false);
      assert.equal(log.pauses, 1, "and the manager stops what it started");
      await fire(true, 1);
      assert.equal(log.plays.length, 2, "the r215 promise stands: back in view it starts again by itself, no tap asked");
      assert.equal(log.plays.at(-1).muted, true, "still muted, still nobody's surprise");
      await view.unmount();
    });
  });
});

await check("scrolling away is written down where the rest of the clip's life is written down", async () => {
  const src = readFileSync("src/components/PostMedia.tsx", "utf8");
  assert.match(src, /left view: paused the person's own clip/, "a hand-started clip says so when the scroll stops it");
  assert.match(src, /pulse\("media", `left view: paused /, "and the app-wide pulse hears it too, so the diary shows every clip the scroll stopped");
  assert.match(src, /if \(manualRef\.current && !leftPausedRef\.current\) continue;/, "the resume is gated on WHO paused it, which is the only honest gate");
});

await check("autoplay that is refused twice stops asking and says so on the stage", async () => {
  const origPlay = dom.window.HTMLMediaElement.prototype.play;
  let plays = 0;
  dom.window.HTMLMediaElement.prototype.play = function () {
    plays += 1;
    return Promise.reject(Object.assign(new Error("play() not allowed"), { name: "NotAllowedError" }));
  };
  try {
    await withIO(async ({ fire }) => {
      const view = await dom.mount(
        React.createElement(PostMedia, { url: "/api/media/backoff", mime: "video/mp4", width: 1280, height: 720 })
      );
      await fire(true, 1);
      await fire(false);
      await fire(true, 1);
      await fire(false);
      await fire(true, 1);
      const before = plays;
      await fire(false);
      await fire(true, 1);
      assert.equal(plays, before, "a radio is not spent asking a WebView that has already said no twice");
      const ask = view.container.querySelector("[data-media-tap-to-play]");
      assert.ok(ask, "and the stage says, in words, that a tap is what it needs now");
      await view.unmount();
    });
  } finally {
    dom.window.HTMLMediaElement.prototype.play = origPlay;
  }
});

await check("our own pause is not blamed on the WebView", async () => {
  const posts = [];
  dom.stubFetch(async (url, init) => {
    if (String(init && init.method) === "POST") posts.push(String(url));
    return { ok: true, status: 200, body: { ok: true } };
  });
  const origPlay = dom.window.HTMLMediaElement.prototype.play;
  dom.window.HTMLMediaElement.prototype.play = function () {
    return Promise.reject(
      Object.assign(new Error("The play() request was interrupted by a call to pause()"), { name: "AbortError" })
    );
  };
  try {
    const view = await dom.mount(
      React.createElement(PostMedia, { url: "/api/media/own-pause", mime: "video/mp4", width: 1280, height: 720 })
    );
    await dom.tap(view.container.querySelector("[data-post-media]"));
    await dom.act(async () => {
      await new Promise((r) => setTimeout(r, 60));
    });
    assert.equal(
      posts.filter((u) => u.includes("/api/diagnostics/video-report")).length,
      0,
      "an interruption we caused is our own bookkeeping, not an accusation against the phone"
    );
    await view.unmount();
  } finally {
    dom.window.HTMLMediaElement.prototype.play = origPlay;
  }
});

await check("the presenter judges pixels only while there is something to judge", async () => {
  const origCtx = installPaintCanvas(dom.window, 0);
  try {
    await withShellUa(async () => {
      dom.window.localStorage.clear();
      const view = await dom.mount(
        React.createElement(PostMedia, {
          url: "/api/media/judge-when-playing",
          mime: "video/mp4",
          width: 1280,
          height: 720,
          codec: "avc1",
          paintProbeMs: 20,
          frameGraceMs: 20,
        })
      );
      const v = await readyVideo(view);
      Object.defineProperty(v, "currentTime", { configurable: true, value: 0 });
      await dom.act(async () => {
        await new Promise((r) => setTimeout(r, 70));
      });
      assert.ok(
        view.container.querySelector("[data-media-canvas]"),
        "a paused element at zero has no frame to judge: calling that night is measuring nothing"
      );
      assert.ok(!view.container.querySelector("[data-media-blind]"), "and it is not an accusation either");
      Object.defineProperty(v, "paused", { configurable: true, value: false });
      Object.defineProperty(v, "currentTime", { configurable: true, value: 6.5 });
      // Sustained night means playing time actually advancing between
      // probes, so the fixture moves the clock the way playback does.
      let t = 6.5;
      const tick = setInterval(() => {
        t += 0.3;
        Object.defineProperty(v, "currentTime", { configurable: true, value: t });
      }, 20);
      await dom.act(async () => {
        v.dispatchEvent(new dom.window.Event("playing", { bubbles: true }));
        await new Promise((r) => setTimeout(r, 220));
      });
      clearInterval(tick);
      assert.ok(
        !view.container.querySelector("[data-media-canvas]"),
        "playing, with time advancing and the pixels still night: now the canvas steps down"
      );
      assert.ok(view.container.querySelector("[data-media-blind]"), "and the person is told, with doors out");
      await view.unmount();
    });
  } finally {
    dom.window.HTMLCanvasElement.prototype.getContext = origCtx;
  }
});

await check("a clip the ledger never measured gets a box shaped like the clip", async () => {
  // The cure's own screenshot: the picture painted at last — and around it,
  // two black bands as tall as the picture itself. The ledger row predates
  // dimension measurement, so the stage reserved a portrait-ish box for a
  // landscape clip and the canvas letterboxed the truth inside it. The stage
  // now adopts the clip's own ratio the moment it learns one.
  const view = await dom.mount(
    React.createElement(PostMedia, {
      url: "/api/media/unmeasured",
      mime: "video/mp4",
      width: 0,
      height: 0,
    })
  );
  const v = await readyVideo(view);
  const stage = view.container.querySelector("[data-post-media]");
  // CSS serialises aspect-ratio as "1.77778 / 1"; read the number before the slash.
  const ar = String(stage.style.aspectRatio || "");
  const n = Number(ar.split("/")[0]);
  assert.ok(Number.isFinite(n) && Math.abs(n - 1280 / 720) < 0.02, `the box must wear the clip's own ratio, got ${ar}`);
  assert.ok(v, "and the picture is inside it");
  await view.unmount();
});

await check("the owner's device offers the true dimensions even when the stage is already clothed", async () => {
  const posts = [];
  dom.stubFetch(async (url, init) => {
    if (String(init && init.method) === "POST") posts.push({ url: String(url), body: String(init.body || "") });
    return { ok: true, status: 200, body: { healed: true } };
  });
  const view = await dom.mount(
    React.createElement(PostMedia, {
      url: "/api/media/clothed-nodims",
      mime: "video/mp4",
      width: 0,
      height: 0,
      lqip: "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
      heal: true,
    })
  );
  const v = view.container.querySelector("video");
  Object.defineProperty(v, "readyState", { configurable: true, value: 4 });
  Object.defineProperty(v, "videoWidth", { configurable: true, value: 1280 });
  Object.defineProperty(v, "videoHeight", { configurable: true, value: 720 });
  await dom.act(async () => {
    v.dispatchEvent(new dom.window.Event("loadeddata", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 30));
  });
  const heal = posts.find((p) => p.url.includes("/api/media/placeholder"));
  assert.ok(heal, "a clothed stage with no dimensions must still offer the dimensions");
  const body = JSON.parse(heal.body);
  assert.equal(body.width, 1280, "the width travels");
  assert.equal(body.height, 720, "and the height, so every future box is shaped before a byte arrives");
  await view.unmount();
});

await check("the heal fills dimensions only where they are still empty", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../src/app/api/media/placeholder/route.ts", import.meta.url), "utf8");
  assert.match(src, /media_width/, "the posts copy of the shape is filled too");
  assert.match(src, /width = 0 OR width IS NULL/, "and only where it is still empty: a heal is a kindness, not a rewrite");
  assert.match(src, /uploader_id !== user\.id/, "the owner guard still stands over both halves of the heal");
});

console.log(
  failed
    ? `\n${passed}/${passed + failed} video-instant checks passed\nVIDEO INSTANT BROKEN`
    : `\n${passed}/${passed + failed} video-instant checks passed\nVIDEO INSTANT VERIFIED`
);
process.exit(failed ? 1 : 0);
