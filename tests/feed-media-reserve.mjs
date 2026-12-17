// Reported from a phone with two screenshots: the feed loads as TEXT, then the
// image arrives and the card GROWS under the reader's thumb — "I may think it
// just text only and when image loads there is a way it feels to the user,
// maybe it can distort the viewer seeing it."
//
// The cause is in the card: `<img loading="lazy" class="w-full object-cover
// max-h-[480px]">` has no intrinsic size until the bytes decode, so before
// that the media box is zero pixels tall (the collapsed bordered strip in
// screenshot one) and after it the whole column jumps (screenshot two). That
// jump is layout shift, and on a phone it lands exactly where the thumb was
// about to tap.
//
// The international standard is reserved geometry: Facebook, Instagram and X
// all reserve the media's box before a byte arrives — exact aspect ratio when
// dimensions are known, a sane fallback when they are not — with a skeleton
// inside so nobody mistakes a post for text-only, and the media fades in
// without moving a pixel of what surrounds it.
//
// Pinned here at three layers:
//   1. `PostMedia` in a real DOM: exact ratio from stored dimensions, clamped
//      to the 4:5…1.91:1 window Facebook uses, 4:5 fallback when unknown,
//      skeleton until load, loaded flag after, audio needs no stage.
//   2. Live: an upload carries width/height into media_assets, and a post
//      created from that asset carries them into the feed row — dimensions
//      are read SERVER-side from the asset, not trusted from the post body.
//   3. Source pins: the post card renders PostMedia, chat bubbles reserve
//      their box too (same defect, second surface), and the columns migrate
//      additively.
//
// Run: npm run test:feed-media-reserve   (needs a server on :3000 for layer 2)

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import { register } from "node:module";

register("./lib/tsx-loader.mjs", import.meta.url);

const { withDb } = await import("./lib/testdb.mjs");

const BASE = "http://127.0.0.1:3000";
// createDom() installs jsdom's File/Blob/FormData over the globals below, and
// undici cannot serialise a jsdom Blob — the request body never completes and
// the server answers 408. Hold the real ones for the live layer.
const NativeFormData = globalThis.FormData;
const NativeBlob = globalThis.Blob;
const readIf = (rel) => {
  const u = new URL(rel, import.meta.url);
  return existsSync(u) ? readFileSync(u, "utf8") : "";
};
const dbSrc = readIf("../src/lib/db.ts");
const appSrc = readIf("../src/components/ElskuApp.tsx");
const chatSrc = readIf("../src/components/WhatsAppChat.tsx");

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
    console.log(`        ${err.message.split("\n").slice(0, 6).join("\n        ")}`);
  }
};

const db = withDb;
function makeUser(prefix) {
  return db((h) => {
    const id = `usr_${prefix}_${Math.random().toString(36).slice(2, 8)}`;
    const username = `${prefix}_${Math.random().toString(36).slice(2, 6)}`;
    const now = Date.now();
    h.exec(
      `INSERT INTO users (id, username, display_name, email, password_hash, role, created_at, updated_at)
       VALUES ('${id}', '${username}', '${prefix}', '${username}@example.com', 'x', 'user', ${now}, ${now})`
    );
    const raw = `tok_${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
    h.exec(
      `INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at)
       VALUES ('ses_${prefix}_${Math.random().toString(36).slice(2, 8)}', '${id}', '${createHash("sha256").update(raw).digest("hex")}', ${now}, ${now + 86400000})`
    );
    return { id, username, cookie: `kora_session=${raw}` };
  });
}

// ── Layer 1: PostMedia in a real DOM ────────────────────────────────────────
const { createDom } = await import("./lib/dom.mjs");
const dom = await createDom();
const React = dom.React;

let PostMedia = null;
let importError = null;
try {
  ({ PostMedia } = await import("../src/components/PostMedia.tsx"));
} catch (err) {
  importError = err;
}

const mountMedia = async (props) =>
  dom.mount(React.createElement(PostMedia || "div", props));

const ratioOf = (view) => {
  const stage = view.q("[data-post-media]");
  assert.ok(stage, "no reserved media stage");
  return parseFloat(String(stage.style.aspectRatio || ""));
};

await check("the reserved stage exists and loads", () => {
  assert.equal(importError, null, `PostMedia did not load: ${importError?.message}`);
  assert.equal(typeof PostMedia, "function");
});

await check("known dimensions reserve the EXACT ratio before any byte arrives", async () => {
  const view = await mountMedia({ url: "/api/media/x", mime: "image/jpeg", alt: "a", width: 1080, height: 1350, dataSaver: false });
  const r = ratioOf(view);
  assert.ok(Math.abs(r - 1080 / 1350) < 0.001, `expected 0.8, got ${r}`);
  assert.ok(view.q("[data-media-skeleton]"), "an unloaded media box must show a skeleton, not empty space");
  assert.equal(view.q("[data-post-media]").getAttribute("data-media-loaded"), "false");
});

await check("the ratio is clamped to the 4:5 … 1.91:1 window", async () => {
  const tall = await mountMedia({ url: "/api/media/x", mime: "image/jpeg", alt: "a", width: 1000, height: 5000, dataSaver: false });
  assert.ok(Math.abs(ratioOf(tall) - 0.8) < 0.001, "portrait beyond 4:5 must clamp to 4:5");
  const wide = await mountMedia({ url: "/api/media/x", mime: "image/jpeg", alt: "a", width: 10000, height: 1000, dataSaver: false });
  assert.ok(Math.abs(ratioOf(wide) - 1.91) < 0.001, "landscape beyond 1.91:1 must clamp");
});

await check("unknown dimensions fall back to 4:5, never to zero height", async () => {
  const view = await mountMedia({ url: "/api/media/x", mime: "image/jpeg", alt: "a", width: 0, height: 0, dataSaver: false });
  assert.ok(Math.abs(ratioOf(view) - 0.8) < 0.001, "a legacy row without dimensions must still reserve a box");
});

await check("the skeleton steps down when the image lands, without resizing", async () => {
  const view = await mountMedia({ url: "/api/media/x", mime: "image/jpeg", alt: "a", width: 1080, height: 1350, dataSaver: false });
  const before = ratioOf(view);
  const img = view.q("[data-post-media] img");
  assert.ok(img, "the reserved stage must hold the img");
  await dom.act(async () => {
    img.dispatchEvent(new dom.window.Event("load"));
  });
  await dom.flush();
  assert.equal(view.q("[data-post-media]").getAttribute("data-media-loaded"), "true", "loaded media must say so");
  assert.equal(view.q("[data-media-skeleton]"), null, "the skeleton must leave once the media is in");
  assert.ok(Math.abs(ratioOf(view) - before) < 0.001, "loading must not change the reserved ratio");
});

await check("video reserves its box too, and audio needs no stage", async () => {
  const video = await mountMedia({ url: "/api/media/x", mime: "video/mp4", alt: "", width: 1920, height: 1080, dataSaver: false });
  assert.ok(Math.abs(ratioOf(video) - 1920 / 1080) < 0.01, "video must reserve its own ratio");
  assert.ok(video.q("[data-post-media] video"), "the stage must hold the video element");
  const audio = await mountMedia({ url: "/api/media/x", mime: "audio/webm", alt: "", width: 0, height: 0, dataSaver: false });
  assert.equal(audio.q("[data-post-media]"), null, "audio has no geometry to reserve — a player row is stable by itself");
});

// ── Layer 2: dimensions travel upload → asset → post → feed ────────────────
const PNG_1x1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
);

await check("an upload stores its dimensions, and the post inherits them server-side", async () => {
  const me = makeUser("geom");
  const fd = new NativeFormData();
  fd.append("file", new NativeBlob([PNG_1x1], { type: "image/png" }), "one.png");
  fd.append("purpose", "post");
  fd.append("w", "1200");
  fd.append("h", "1500");
  const up = await fetch(`${BASE}/api/media/upload`, { method: "POST", body: fd, headers: { Cookie: me.cookie } });
  const upData = await up.json().catch(() => null);
  assert.equal(up.status, 201, `upload said ${up.status}`);
  const assetId = String(upData?.asset?.id || "");
  assert.ok(assetId, "no asset id");

  db((h) => {
    const row = h.prepare("SELECT width, height FROM media_assets WHERE id = ?").get(assetId);
    assert.equal(row.width, 1200, "media_assets must carry the upload's width");
    assert.equal(row.height, 1500);
  });

  const createdRes = await fetch(`${BASE}/api/posts`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: me.cookie },
    body: JSON.stringify({ content: "geometry check", media_url: `/api/media/${assetId}`, media_mime: "image/png" }),
  });
  const createdData = await createdRes.json().catch(() => null);
  assert.ok(createdRes.status === 200 || createdRes.status === 201, `publish said ${createdRes.status}`);

  const feed = await fetch(`${BASE}/api/feed?tab=foryou`, { headers: { Cookie: me.cookie } });
  const feedData = await feed.json().catch(() => null);
  const row = (feedData?.posts || []).find((p) => p.id === createdData?.id);
  assert.ok(row, "the new post must be in the feed");
  assert.ok(String(row.media_url || "").endsWith(assetId), "the feed row must be the post with our asset");
  assert.equal(row.media_width, 1200, "the feed row must carry the width read from the ASSET, not from the post body");
  assert.equal(row.media_height, 1500);
});

// ── Layer 3: the wiring ────────────────────────────────────────────────────
await check("the post card renders the reserved stage", () => {
  assert.match(appSrc, /<PostMedia/, "the post card must render PostMedia");
  assert.match(appSrc, /media_width/, "the card must feed stored dimensions into the stage");
});

await check("chat bubbles reserve their media box too", () => {
  assert.match(chatSrc, /<PostMedia/, "a chat image with no reserved box shifts the conversation under the thumb");
  assert.ok(
    !/alt="attachment" className="rounded-xl max-h-56/.test(chatSrc),
    "the unreserved chat img must be gone"
  );
});

await check("the dimension columns migrate additively", () => {
  assert.match(dbSrc, /ADD COLUMN media_width/, "posts.media_width must migrate additively");
  assert.match(dbSrc, /ALTER TABLE media_assets ADD COLUMN width/, "media_assets.width must migrate additively");
});

console.log(`\n${passed}/${passed + failed} feed-media-reserve checks passed`);
process.exit(failed ? 1 : 0);
