/**
 * "I want you to add views to videos in feed."
 *
 * A view is the easiest number in a social app to lie with, so this suite is
 * mostly about what does NOT count:
 *
 *   - an impression is not a view. The card can sit on screen for an hour;
 *     until the clip has actually played two seconds in front of a person,
 *     nothing is counted;
 *   - a scroll-past is not a view (less than two seconds of actual playback);
 *   - a retry is not a second view (one count per mount, per clip, per day —
 *     the client keeps the day in sessionStorage and the ledger keeps a UNIQUE
 *     row per viewer per clip per day, so a phone that clears its storage
 *     still cannot inflate the number);
 *   - a signed-out phone is still one viewer: it shares the empty viewer id and
 *     counts once a day, exactly like everybody else.
 *
 * And what the person sees: the number the card wears reads like the big apps
 * ("1.2K", "12K", "1.2M"), it appears only once somebody has actually watched,
 * and it never wears a lonely zero on a fresh clip.
 *
 * Run: npm run test:media-views   (no server needed)
 * Live counterpart: npm run test:pulse-live   (counts a real view end to end)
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
globalThis.document = dom.window.document;
globalThis.navigator = dom.window.navigator;
globalThis.sessionStorage = dom.window.sessionStorage;
globalThis.localStorage = dom.window.localStorage;

const React = (await import("react")).default;
const { PostMedia, formatViews } = await import("../src/components/PostMedia.tsx");

const viewPosts = () => dom.calls.filter((c) => /\/api\/media\/[^/]+\/view$/.test(String(c.url)) && c.init?.method === "POST");

/** A clip the element believes is loaded and ready, like video-instant does. */
const readyVideo = async (view) => {
  const v = view.container.querySelector("video");
  Object.defineProperty(v, "readyState", { configurable: true, value: 4 });
  Object.defineProperty(v, "videoWidth", { configurable: true, value: 720 });
  Object.defineProperty(v, "videoHeight", { configurable: true, value: 1280 });
  await dom.act(async () => {
    v.dispatchEvent(new dom.window.Event("loadedmetadata", { bubbles: true }));
  });
  return v;
};

let advancePlaybackClock = (_ms) => {};
const playingVideos = new WeakSet();
const setCurrentTime = (v, seconds) => {
  Object.defineProperty(v, "currentTime", {
    configurable: true,
    writable: true,
    value: seconds,
  });
};
const setPaused = (v, paused) => Object.defineProperty(v, "paused", { configurable: true, value: paused });

const withFakeClock = async (run) => {
  const realNow = performance.now;
  const previousAdvance = advancePlaybackClock;
  let now = realNow.call(performance);
  performance.now = () => now;
  advancePlaybackClock = (ms) => { now += ms; };
  try {
    await run();
  } finally {
    performance.now = realNow;
    advancePlaybackClock = previousAdvance;
  }
};

/** Playback, proved: start playing, then advance both the media and its clock. */
const startPlayback = async (v) => {
  setPaused(v, false);
  if (playingVideos.has(v)) return;
  await dom.act(async () => {
    v.dispatchEvent(new dom.window.Event("play", { bubbles: true }));
    v.dispatchEvent(new dom.window.Event("playing", { bubbles: true }));
  });
  playingVideos.add(v);
};
const playTo = async (v, seconds) => {
  await startPlayback(v);
  const previous = Number(v.currentTime) || 0;
  const progressMs = Math.max(0, seconds - previous) * 1000;
  advancePlaybackClock(progressMs);
  setCurrentTime(v, seconds);
  await dom.act(async () => {
    v.dispatchEvent(new dom.window.Event("timeupdate", { bubbles: true }));
  });
};
const pausePlayback = async (v) => {
  setPaused(v, true);
  playingVideos.delete(v);
  await dom.act(async () => {
    v.dispatchEvent(new dom.window.Event("pause", { bubbles: true }));
  });
};
const seekTo = async (v, seconds) => {
  await dom.act(async () => {
    Object.defineProperty(v, "seeking", { configurable: true, value: true });
    v.dispatchEvent(new dom.window.Event("seeking", { bubbles: true }));
    setCurrentTime(v, seconds);
    v.dispatchEvent(new dom.window.Event("timeupdate", { bubbles: true }));
    Object.defineProperty(v, "seeking", { configurable: true, value: false });
    v.dispatchEvent(new dom.window.Event("seeked", { bubbles: true }));
  });
};

const mountVideo = (props) =>
  dom.mount(
    React.createElement(PostMedia, {
      url: "/api/media/vid-counted",
      mime: "video/mp4",
      width: 720,
      height: 1280,
      codec: "avc1",
      paintProbeMs: 20,
      ...props,
    })
  );

await check("the number a thumb reads is the number the big apps write", async () => {
  assert.equal(formatViews(0), "0");
  assert.equal(formatViews(7), "7", "under a thousand, the exact count is short enough to read");
  assert.equal(formatViews(999), "999");
  assert.equal(formatViews(1234), "1.2K");
  assert.equal(formatViews(9999), "10.0K", "one decimal below ten thousand, where the eye still compares");
  assert.equal(formatViews(12345), "12K", "and none above it, where a decimal is noise");
  assert.equal(formatViews(1234567), "1.2M");
  assert.equal(formatViews(Number.NaN), "0", "a number that is not a number must never print NaN on a card");
  assert.equal(formatViews(-5), "0");
});

await check("a card whose clip has been watched wears the count", async () => {
  dom.stubFetch(async () => ({ ok: true, status: 200, body: { ok: true } }));
  dom.window.sessionStorage.clear();
  const view = await mountVideo({ views: 1234 });
  const pill = view.container.querySelector("[data-media-views]");
  assert.ok(pill, "the count must be visible on the card itself — the person asked for views IN FEED");
  assert.equal(pill.textContent.trim(), "1.2K");
  assert.equal(pill.getAttribute("aria-label"), "1234 views", "and spoken in full to a screen reader, not as a rounded guess");
  assert.ok(pill.querySelector("svg"), "with the eye that says what the number counts");
  await view.unmount();
});

await check("a fresh clip wears no lonely zero, and a photo wears no count at all", async () => {
  dom.stubFetch(async () => ({ ok: true, status: 200, body: { ok: true } }));
  const fresh = await mountVideo({ views: 0 });
  assert.ok(!fresh.container.querySelector("[data-media-views]"), "zero views is not information; it is an empty slot on the card");
  await fresh.unmount();

  const photo = await dom.mount(
    React.createElement(PostMedia, { url: "/api/media/pho_1", mime: "image/jpeg", width: 800, height: 1000, views: 5000 })
  );
  assert.ok(!photo.container.querySelector("[data-media-views]"), "the count belongs to video playback; a photo has no two seconds to prove");
  await photo.unmount();
});

await check("a paused poster seek and the instant playback starts are not views", async () => {
  dom.stubFetch(async () => ({ ok: true, status: 200, body: { ok: true } }));
  dom.window.sessionStorage.clear();
  await withFakeClock(async () => {
    const view = await mountVideo({ url: "/api/media/vid_seek_not_view", views: 0 });
    const v = await readyVideo(view);
    // The metadata handler parks the paused element on a representative frame.
    // Its resulting timeupdate is not evidence of playback, even without a
    // seeking flag being present when the event is handled.
    setCurrentTime(v, 12);
    await dom.act(async () => {
      v.dispatchEvent(new dom.window.Event("timeupdate", { bubbles: true }));
    });
    assert.equal(viewPosts().length, 0, "the paused metadata seek must not count as a watch");
    await seekTo(v, 18);
    assert.equal(viewPosts().length, 0, "a paused scrub must not count as a watch either");
    await startPlayback(v);
    await dom.act(async () => {
      v.dispatchEvent(new dom.window.Event("timeupdate", { bubbles: true }));
    });
    assert.equal(viewPosts().length, 0, "starting playback and its first unchanged timeupdate are not views");
    await view.unmount();
  });
});

await check("two seconds of actual playback counts one view — and posts the post it belongs to", async () => {
  dom.stubFetch(async () => ({ ok: true, status: 200, body: { ok: true, counted: true, views: 1 } }));
  dom.window.sessionStorage.clear();
  await withFakeClock(async () => {
    const view = await mountVideo({ url: "/api/media/vid_two_seconds", views: 0, viewPostId: "pst_abc" });
    const v = await readyVideo(view);
    await startPlayback(v);
    assert.equal(viewPosts().length, 0, "a play-start event must not increment the counter");
    await playTo(v, 0.8);
    await playTo(v, 1.6);
    assert.equal(viewPosts().length, 0, "less than two seconds of playback remains below the threshold");
    await playTo(v, 2.4);
    const posts = viewPosts();
    assert.equal(posts.length, 1, "two seconds of forward playback is a view, and it is counted once");
    assert.equal(posts[0].url, "/api/media/vid_two_seconds/view");
    assert.deepEqual(JSON.parse(posts[0].init.body), { post: "pst_abc" }, "the count must land on the post too, or the card has nothing to wear");
    await view.unmount();
  });
});

await check("a scroll-past is not a view: under two seconds counts nothing", async () => {
  dom.stubFetch(async () => ({ ok: true, status: 200, body: { ok: true } }));
  dom.window.sessionStorage.clear();
  await withFakeClock(async () => {
    const view = await mountVideo({ url: "/api/media/vid_scrollpast", views: 0 });
    const v = await readyVideo(view);
    await playTo(v, 0.4);
    await playTo(v, 1.1);
    await playTo(v, 1.9);
    assert.equal(viewPosts().length, 0, "an autoplayed first second that nobody watched is an impression, and impressions lie");
    await view.unmount();
  });
});

await check("paused scrubs and implausible time jumps do not satisfy the playback threshold", async () => {
  dom.stubFetch(async () => ({ ok: true, status: 200, body: { ok: true, counted: true, views: 1 } }));
  dom.window.sessionStorage.clear();
  await withFakeClock(async () => {
    const view = await mountVideo({ url: "/api/media/vid_scrubbed", views: 0 });
    const v = await readyVideo(view);
    await playTo(v, 0.8);
    await seekTo(v, 10);
    assert.equal(viewPosts().length, 0, "a seek never contributes the skipped seconds");

    // A player that changes currentTime without delivering seek events is still
    // rejected when the media jump is much larger than elapsed playback time.
    advancePlaybackClock(100);
    setCurrentTime(v, 25);
    await dom.act(async () => {
      v.dispatchEvent(new dom.window.Event("timeupdate", { bubbles: true }));
    });
    await playTo(v, 25.8);
    assert.equal(viewPosts().length, 0, "a clock jump cannot masquerade as watching");

    await pausePlayback(v);
    advancePlaybackClock(5000);
    await playTo(v, 26.3);
    assert.equal(viewPosts().length, 1, "only the accumulated forward playback time counts, not the paused gap");
    await view.unmount();
  });
});

await check("the same clip, still playing, never counts twice", async () => {
  dom.stubFetch(async () => ({ ok: true, status: 200, body: { ok: true } }));
  dom.window.sessionStorage.clear();
  await withFakeClock(async () => {
    const view = await mountVideo({ url: "/api/media/vid_noretry", views: 0 });
    const v = await readyVideo(view);
    await playTo(v, 2.1);
    await playTo(v, 5);
    await playTo(v, 9);
    assert.equal(viewPosts().length, 1, "one watch is one view however many times the element reports its clock");
    await view.unmount();
  });
});

await check("a clip already watched today is not counted again by a second visit", async () => {
  dom.stubFetch(async () => ({ ok: true, status: 200, body: { ok: true } }));
  dom.window.sessionStorage.clear();
  await withFakeClock(async () => {
    const first = await mountVideo({ url: "/api/media/vid_daydedup", views: 0 });
    await playTo(await readyVideo(first), 3);
    assert.equal(viewPosts().length, 1);
    await first.unmount();

    const second = await mountVideo({ url: "/api/media/vid_daydedup", views: 1 });
    await playTo(await readyVideo(second), 3);
    assert.equal(viewPosts().length, 1, "the day is remembered, so re-watching in the same session does not inflate the number");
    await second.unmount();

    // A different clip on the same day is a different view.
    const other = await mountVideo({ url: "/api/media/vid_otherclip", views: 0 });
    await playTo(await readyVideo(other), 3);
    assert.equal(viewPosts().length, 2, "and a different clip is counted on its own merits");
    await other.unmount();
  });
});

await check("the day key is the clip and the day, never the post: dedup survives a cleared cache only as far as the ledger", async () => {
  dom.stubFetch(async () => ({ ok: true, status: 200, body: { ok: true } }));
  dom.window.sessionStorage.clear();
  await withFakeClock(async () => {
    const view = await mountVideo({ url: "/api/media/vid_keyshape", views: 0 });
    await playTo(await readyVideo(view), 2.5);
    await view.unmount();
    const keys = Object.keys(dom.window.sessionStorage).filter((k) => k.startsWith("elsku.view:"));
    assert.equal(keys.length, 1);
    const day = Math.floor(Date.now() / 86_400_000);
    assert.equal(keys[0], `elsku.view:/api/media/vid_keyshape:${day}`, "the key is the clip plus the UTC day — the same definition the ledger's UNIQUE index uses");
  });
});

await check("the counting door refuses a clip it has never heard of, and rate-limits a phone that claims too many", async () => {
  const src = readFileSync("src/app/api/media/[id]/view/route.ts", "utf8");
  assert.match(src, /if \(!\/\^\[A-Za-z0-9_-\]\+\$\/\.test\(id\)\) return NextResponse\.json\(\{ error: "Unknown media" \}, \{ status: 404 \}\)/, "an id that is not an id gets a 404, never a query");
  assert.match(src, /SELECT id, COALESCE\(views, 0\) AS views FROM media_assets WHERE id = \?/, "and a clip that does not exist is a 404 too");
  assert.match(src, /rateLimit\(`view:\$\{user\?\.id \|\| "anon"\}:\$\{id\}`, 30, 3_600_000\)/, "thirty claims an hour per viewer per clip: enough for a real session, fatal to a loop");
  assert.match(src, /\{ status: 429 \}/, "and the refusal is a 429 the stage can swallow silently");
});

await check("a caller-supplied post must reference the media and remain readable", async () => {
  const src = readFileSync("src/app/api/media/[id]/view/route.ts", "utf8");
  assert.match(src, /p\.media_url = \? OR EXISTS/);
  assert.match(src, /FROM post_media pm WHERE pm\.post_id = p\.id AND pm\.media_url = \?/);
  assert.match(src, /canViewPost\(db, post, user\?\.id\)/);
  assert.match(src, /getPostMediaAccess\(db, mediaUrl, user\?\.id\)/);
});

await check("one row per viewer per clip per day is what makes the number honest", async () => {
  const src = readFileSync("src/app/api/media/[id]/view/route.ts", "utf8");
  assert.match(src, /SELECT id FROM media_views WHERE media_id = \? AND viewer_id = \? AND day = \?/, "the door asks the ledger whether this viewer already watched today");
  assert.match(src, /\{ counted: false, views: Number\(asset\.views\) \|\| 0 \}/, "and answers counted:false with the true total, never a second increment");
  assert.match(src, /INSERT INTO media_views \(id, media_id, post_id, viewer_id, day, at\)/, "only a genuinely new watch writes a row");
  assert.match(src, /UPDATE media_assets SET views = COALESCE\(views, 0\) \+ 1 WHERE id = \?/, "the clip's counter moves only then");
  assert.match(src, /UPDATE posts SET video_views = COALESCE\(video_views, 0\) \+ 1 WHERE id = \?/, "and so does the post's — the number the card wears");
  assert.match(src, /const viewer = user\?\.id \|\| "";/, "a signed-out phone shares the empty viewer id, so it counts once a day like everybody else");
});

await check("the count reaches the card without a new query: the feed already selects every post column", async () => {
  const feed = readFileSync("src/app/api/feed/route.ts", "utf8");
  assert.match(feed, /SELECT p\.\*/, "the feed selects the post's own columns, so a new one arrives for free");
  const types = readFileSync("src/components/types.ts", "utf8");
  assert.match(types, /video_views\?: number;/, "and the client's Post type carries it");
  const app = readFileSync("src/components/ElskuApp.tsx", "utf8");
  assert.match(app, /views=\{Number\(post\.video_views\) \|\| 0\}/, "the card hands the count to the stage");
  assert.match(app, /viewPostId=\{post\.id\}/, "and its own id, so the view lands on the post as well as the clip");
});

console.log(
  failed
    ? `\n${passed}/${passed + failed} media-views checks passed\nMEDIA VIEWS BROKEN`
    : `\n${passed}/${passed + failed} media-views checks passed\nMEDIA VIEWS VERIFIED`
);
process.exit(failed ? 1 : 0);
