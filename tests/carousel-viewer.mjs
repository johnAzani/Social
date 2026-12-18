/**
 * Tap the photo, see the photo. And seven photos in one post.
 *
 * Two asks from the same phone: "Users should be able to click the image on
 * feed to see the full image" and "I want users to also be able to create
 * carousel post, maximum of seven media files." They are one round because a
 * carousel without a viewer is a row of thumbnails you cannot look at, and a
 * viewer without carousels only ever sees the first slide.
 *
 * What existed: a feed card painting one reserved box per post (PostMedia,
 * with LQIP and the photo's own palette), an avatar lightbox that had already
 * learned the viewer rules (bounded stage, object-contain, backdrop close),
 * and a posts ledger with exactly ONE media column. Nothing opened when you
 * tapped a feed photo; nothing held a second photo at all.
 *
 * What this pins:
 *
 *   1. THE LEDGER GROWS A SECOND TABLE, NOT A SECOND LIE. `post_media` holds
 *      the slides in position order; `posts.media_url` keeps the FIRST slide so
 *      every legacy reader (moderation, cascade, share page, old clients) keeps
 *      working unchanged. The feed answers each post with a `media` array —
 *      synthesised from the legacy columns when a post predates carousels, so
 *      old and new posts have exactly one shape.
 *   2. THE SERVER IS THE BOUNCER. Eight slides refuse; a "Short" with two
 *      slides refuses; a carousel containing a video refuses (Shorts are one
 *      video, by the rule round r192 wrote); geometry is read from the asset
 *      rows, never the body.
 *   3. THE CASCADE MUST KNOW THE NEW TABLE. The media sweep frees uploads
 *      "referenced by nothing"; a carousel slide referenced only by post_media
 *      is referenced. Forgetting that table would delete people's photos a day
 *      after posting — the quietest possible data loss.
 *   4. THE THUMB PATH: feed photo tap opens a full-screen viewer (bounded
 *      stage, contain, backdrop close, escape, swipe between slides); a
 *      carousel renders snap slides with a counter and dots; the composer
 *      takes up to seven photos and says so when you pick an eighth.
 *
 * Run: npm run test:carousel-viewer   (needs the server on :3000)
 */

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { openTestDb } from "./lib/testdb.mjs";

const BASE = process.env.KORA_BASE || "http://127.0.0.1:3000";
const DAY = 24 * 60 * 60 * 1000;

const rand = (n = 6) => Math.random().toString(36).slice(2, 2 + n);
const created = { users: [], posts: [], assets: [] };

function db() {
  return openTestDb();
}

process.on("exit", () => {
  try {
    const d = db();
    for (const id of created.posts) d.prepare("DELETE FROM post_media WHERE post_id = ?").run(id);
    for (const id of created.posts) d.prepare("DELETE FROM posts WHERE id = ?").run(id);
    for (const id of created.assets) d.prepare("DELETE FROM media_assets WHERE id = ?").run(id);
    for (const id of created.users) {
      d.prepare("DELETE FROM sessions WHERE user_id = ?").run(id);
      d.prepare("DELETE FROM users WHERE id = ?").run(id);
    }
    d.close();
  } catch {
    /* prefix-matched litter is reset-test-data.mjs's job */
  }
});

async function api(path, opts = {}, cookie = "") {
  const headers = { ...(opts.headers || {}) };
  if (cookie) headers["cookie"] = cookie;
  if (opts.body !== undefined) {
    headers["content-type"] = "application/json";
    opts = { ...opts, body: JSON.stringify(opts.body) };
  }
  const res = await fetch(`${BASE}${path}`, { ...opts, headers });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

function makeUser(prefix) {
  const d = db();
  const now = Date.now();
  const id = `usr_${prefix}_${rand()}`;
  const username = `${prefix}_${String(Math.floor(Math.random() * 1e6)).padStart(6, "0")}`;
  try {
    d.prepare(
      `INSERT INTO users (id, username, email, password_hash, display_name, role, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'user', ?, ?)`
    ).run(id, username, `${username}@example.test`, "x", `${prefix} Tester`, now, now);
    const raw = `tok_${rand(12)}${rand(12)}`;
    d.prepare("INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?)").run(
      `ses_${prefix}_${rand()}`,
      id,
      createHash("sha256").update(raw).digest("hex"),
      now,
      now + DAY
    );
    created.users.push(id);
    return { id, cookie: `kora_session=${raw}` };
  } finally {
    d.close();
  }
}

/** An asset row with real geometry, standing in for an upload. */
function makeAsset(uploaderId, mime, w = 1200, h = 800) {
  const d = db();
  const id = `mat_${rand(10)}`;
  try {
    d.prepare(
      `INSERT INTO media_assets (id, uploader_id, filename, mime_type, size_bytes, storage_path, width, height, created_at)
       VALUES (?, ?, ?, ?, 2048, '/tmp/cv-fixture', ?, ?, ?)`
    ).run(id, uploaderId, `fixture-${rand(4)}.bin`, mime, w, h, Date.now());
    created.assets.push(id);
    return id;
  } finally {
    d.close();
  }
}

const rel = (assetId) => `/api/media/${assetId}`;

let passed = 0;
let failed = 0;
async function check(label, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ok  ${label}`);
  } catch (err) {
    failed += 1;
    console.log(`  FAIL  ${label}\n        ${String(err && err.message ? err.message : err).split("\n")[0]}`);
  }
}

const readIf = (relPath) => {
  try {
    return readFileSync(new URL(relPath, import.meta.url), "utf8");
  } catch {
    return "";
  }
};

const author = makeUser("cvw");
const imgA = makeAsset(author.id, "image/jpeg", 1200, 800);
const imgB = makeAsset(author.id, "image/png", 900, 1600);
const imgC = makeAsset(author.id, "image/webp", 640, 640);
const vidA = makeAsset(author.id, "video/mp4", 720, 1280);

// ─────────────────────────────────────────────────────────────────────────────
console.log("\nThe ledger: slides in order, legacy shape intact");

let carouselPostId = "";

await check("a post accepts up to seven slides and returns them in order", async () => {
  const res = await api(
    "/api/posts",
    {
      method: "POST",
      body: {
        content: `carousel ${rand(4)}`,
        post_type: "image",
        media_urls: [rel(imgA), rel(imgB), rel(imgC)],
      },
    },
    author.cookie
  );
  assert.equal(res.status, 201, `carousel must publish, got ${res.status}: ${JSON.stringify(res.data)}`);
  carouselPostId = res.data.id;
  assert.ok(carouselPostId, "the create response must carry the post id");
  const d = db();
  try {
    const slides = d
      .prepare("SELECT position, media_url, width, height FROM post_media WHERE post_id = ? ORDER BY position")
      .all(carouselPostId);
    assert.equal(slides.length, 3, `three slides stored, found ${slides.length}`);
    assert.deepEqual(
      slides.map((s) => s.position),
      [0, 1, 2],
      "positions must be dense and ordered"
    );
    assert.equal(slides[0].media_url, rel(imgA), "slide order is the author's order");
    assert.equal(slides[0].width, 1200, "geometry is read from the asset, never the body");
    assert.equal(slides[1].height, 1600);
    // The legacy column keeps the FIRST slide so every older reader works.
    const post = d.prepare("SELECT media_url, media_mime FROM posts WHERE id = ?").get(carouselPostId);
    assert.equal(post.media_url, rel(imgA), "posts.media_url must keep the first slide for legacy readers");
    assert.equal(post.media_mime, "image/jpeg");
  } finally {
    d.close();
  }
  created.posts.push(carouselPostId);
});

await check("the feed answers every post with one media shape", async () => {
  const res = await api("/api/feed?tab=for_you&limit=50", {}, author.cookie);
  assert.equal(res.status, 200);
  const car = (res.data.posts || []).find((p) => p.id === carouselPostId);
  assert.ok(car, "the carousel post must reach the author's own feed");
  assert.ok(Array.isArray(car.media), "every post row must carry a media array");
  assert.equal(car.media.length, 3, "the carousel's three slides, in order");
  assert.equal(car.media[2].url, rel(imgC));
  // A legacy single-media post synthesises a one-slide array: one shape, always.
  const legacy = await api(
    "/api/posts",
    { method: "POST", body: { content: `legacy ${rand(4)}`, post_type: "image", media_url: rel(imgB) } },
    author.cookie
  );
  assert.equal(legacy.status, 201);
  created.posts.push(legacy.data.id);
  const res2 = await api("/api/feed?tab=for_you&limit=50", {}, author.cookie);
  const leg = (res2.data.posts || []).find((p) => p.id === legacy.data.id);
  assert.ok(leg && Array.isArray(leg.media) && leg.media.length === 1, "a pre-carousel post is a one-slide carousel");
  assert.equal(leg.media[0].url, rel(imgB));
});

// ─────────────────────────────────────────────────────────────────────────────
console.log("\nThe bouncer: seven means seven");

await check("an eighth slide is refused", async () => {
  const eight = [imgA, imgB, imgC, imgA, imgB, imgC, imgA, imgB].map(rel);
  const res = await api(
    "/api/posts",
    { method: "POST", body: { content: "too many", post_type: "image", media_urls: eight } },
    author.cookie
  );
  assert.equal(res.status, 400, `eight slides must refuse, got ${res.status}`);
  assert.match(String(res.data.error || ""), /seven|7/i, "the refusal must say the limit");
});

await check("a Short with two slides is refused", async () => {
  const res = await api(
    "/api/posts",
    { method: "POST", body: { content: "two vids", post_type: "short", media_urls: [rel(vidA), rel(vidA)] } },
    author.cookie
  );
  assert.equal(res.status, 400, "a Short is one video, never a carousel");
});

await check("a carousel containing a video is refused", async () => {
  const res = await api(
    "/api/posts",
    { method: "POST", body: { content: "mixed", post_type: "image", media_urls: [rel(imgA), rel(vidA)] } },
    author.cookie
  );
  assert.equal(res.status, 400, "slides are photos; a video posts alone as a Short");
});

await check("a single video still publishes as a Short", async () => {
  const res = await api(
    "/api/posts",
    { method: "POST", body: { content: `one vid ${rand(4)}`, post_type: "short", media_urls: [rel(vidA)] } },
    author.cookie
  );
  assert.equal(res.status, 201, "the legacy single-media path must not move");
  created.posts.push(res.data.id);
});

// ─────────────────────────────────────────────────────────────────────────────
console.log("\nThe sweep must know the new table");

const cleanupSrc = readIf("../src/lib/media-cleanup.ts");

await check("a slide referenced only by post_media is still referenced", () => {
  assert.match(
    cleanupSrc,
    /FROM post_media WHERE media_url = \?/,
    "the cascade's reference scan must include post_media, or the sweep deletes slides"
  );
});

// ─────────────────────────────────────────────────────────────────────────────
console.log("\nThe thumb path: tap, swipe, count, refuse the eighth pick");

const appSrc = readIf("../src/components/ElskuApp.tsx");
const postMediaSrc = readIf("../src/components/PostMedia.tsx");
const carouselSrc = readIf("../src/components/Carousel.tsx");
const viewerSrc = readIf("../src/components/PhotoViewer.tsx");
const previewSrc = readIf("../src/components/AttachmentPreview.tsx");

await check("a feed photo is a button that opens the viewer", () => {
  assert.match(postMediaSrc, /onOpen/, "PostMedia must accept a tap handler");
  assert.match(appSrc, /setPhotoViewer|photoViewer/, "the app must hold viewer state");
  assert.match(appSrc, /onOpen=/, "the feed card must wire the tap");
});

await check("the viewer fills the phone instead of stamping it", () => {
  // The avatar lightbox learned this the hard way: max-* caps an image, it never
  // scales one up, and an unbounded stage letterboxes nothing.
  assert.ok(viewerSrc, "PhotoViewer must exist");
  assert.match(viewerSrc, /contain/, "the full image must be wholly visible");
  assert.match(viewerSrc, /min-h-0|bounded|h-full/, "the stage must be bounded so contain can resolve");
  assert.match(viewerSrc, /Escape/, "a keyboard must close it too");
  assert.match(viewerSrc, /onTouchStart|touchstart/i, "a thumb must be able to swipe between slides");
});

await check("the carousel snaps, counts and dots", () => {
  assert.ok(carouselSrc, "Carousel must exist");
  assert.match(carouselSrc, /snap-x|snap-mandatory/, "slides must snap like a phone carousel");
  assert.match(carouselSrc, /slides\.length/, "the counter must know how many slides there are");
  assert.match(carouselSrc, /map\(/, "dots, one per slide");
});

await check("the composer takes seven photos and says no to the eighth", () => {
  assert.match(appSrc, /multiple/, "the photo input must accept a multi-pick");
  assert.match(appSrc, /MAX_CAROUSEL|7/, "the cap must exist in the composer too");
  assert.match(appSrc, /Up to seven|up to 7/i, "refusing the overflow must be said, not silent");
});

await check("each staged photo keeps its own Remove", () => {
  assert.match(previewSrc, /compact/, "a multi-preview needs a tile form, not seven full cards");
  assert.match(appSrc, /onRemove=/, "per-item removal must be wired");
});

await check("the composer teaches the carousel before anyone has to ask", () => {
  // The product owner asked "how do I upload a carousel" after it shipped.
  // If the person who asked for the feature cannot find it, a first-time user
  // never will: the button said "Upload a photo", singular, and nothing on the
  // sheet taught that more can join. Discoverability is a feature, not docs.
  assert.match(appSrc, /Upload photos — up to seven per post/, "the photo button must say it takes more than one");
  assert.match(appSrc, /the photo icon adds more/, "one staged photo must teach that more can join");
  assert.match(appSrc, /a full carousel/, "reaching the cap must be visible, not silent");
});

console.log(`\n  ${passed} passed, ${failed} failed\n`);
if (failed > 0) {
  console.error("CAROUSEL + VIEWER BROKEN");
  process.exit(1);
}
console.log("CAROUSEL + VIEWER VERIFIED");
