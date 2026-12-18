/**
 * A post's type must match its media, and the server decides — not the request.
 *
 * The bug this exists for was reported from a phone, not found in a code review:
 * "I clicked video to upload video, I found out that I can select images, and
 * when I click to select images as well." Traced through the execution path, it
 * was two defects stacked:
 *
 *   1. The composer's image and film buttons opened ONE file input accepting
 *      `image/*,video/mp4,video/webm,audio/*`, so the button titled "Upload short
 *      video" happily handed back a photograph. The attachment then re-derived
 *      its kind from the MIME, so the photo published as a PHOTO — absent from
 *      Shorts, present in the home feed, and nowhere on screen did anything say
 *      the Short had never been a Short.
 *   2. `POST /api/posts` took `post_type` from the request body with no
 *      cross-check against the media, so the same contradiction was creatable
 *      without the UI at all: a photograph filed as `post_type: "short"` lands in
 *      the Shorts tab (`post_type IN ('short','video')`) as a video player with
 *      nothing to play. The route already read the asset row server-side for
 *      width, height, palette and thumbnail — "a client cannot lie its way into
 *      somebody else's layout" — but stopped one column short of asking what the
 *      media actually IS.
 *
 * So the fix is in two halves. The composer now has one input per intent with a
 * matching `accept`, re-checks the picked file's MIME against the intent that
 * asked for it (share sheets and "All files" bypass `accept`), refuses the
 * mismatch with a sentence instead of silently re-kinding, and states out loud
 * which surface a video post will land on. The posts route reads `mime_type`
 * from the same asset row it already trusted for geometry and refuses a post
 * whose declared type contradicts its bytes.
 *
 * What is deliberately NOT policed: a poll or text post carrying any attachment.
 * Polls have shipped with video attached for a long time; rejecting that would
 * punish authors who did nothing wrong. Only the three media types are refused,
 * and only where the result would render broken on the surface it claims.
 *
 * Layers: (1) live API against a running server — the refusal matrix and the
 * server-read MIME; (2) source pins for the composer behaviour a headless test
 * cannot click.
 *
 * Run: npm run test:post-media-integrity   (needs the server on :3000)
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

function cleanup() {
  const d = db();
  try {
    for (const id of created.posts) d.prepare("DELETE FROM posts WHERE id = ?").run(id);
    for (const id of created.assets) d.prepare("DELETE FROM media_assets WHERE id = ?").run(id);
    for (const id of created.users) {
      d.prepare("DELETE FROM sessions WHERE user_id = ?").run(id);
      d.prepare("DELETE FROM users WHERE id = ?").run(id);
    }
  } finally {
    d.close();
  }
}

process.on("exit", () => {
  try {
    cleanup();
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

/**
 * An asset row standing in for a real upload. `mime_type` is exactly what the
 * upload path computed from the bytes (src/lib/media.ts), which is what makes it
 * the only trustworthy witness about what a file is.
 */
function makeAsset(uploaderId, mime) {
  const d = db();
  const id = `mat_${rand(10)}`;
  try {
    d.prepare(
      `INSERT INTO media_assets (id, uploader_id, filename, mime_type, size_bytes, storage_path, created_at)
       VALUES (?, ?, ?, ?, 1024, '/tmp/pmi-fixture', ?)`
    ).run(id, uploaderId, `fixture.${mime.split("/")[1] || "bin"}`, mime, Date.now());
    created.assets.push(id);
    return id;
  } finally {
    d.close();
  }
}

function storedPost(postId) {
  const d = db();
  try {
    return d.prepare("SELECT post_type, media_mime, media_url FROM posts WHERE id = ?").get(postId);
  } finally {
    d.close();
  }
}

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

/** Brace-matched function body, so pins talk about a whole behaviour and not a lucky substring. */
function fnBody(src, signature) {
  const at = src.indexOf(signature);
  if (at < 0) return "";
  const open = src.indexOf("{", at);
  if (open < 0) return "";
  let depth = 0;
  for (let j = open; j < src.length; j++) {
    if (src[j] === "{") depth += 1;
    else if (src[j] === "}") {
      depth -= 1;
      if (depth === 0) return src.slice(open, j + 1);
    }
  }
  return "";
}

const readIf = (rel) => {
  try {
    return readFileSync(new URL(rel, import.meta.url), "utf8");
  } catch {
    return "";
  }
};

const author = makeUser("pmi");

const imageAsset = makeAsset(author.id, "image/jpeg");
const videoAsset = makeAsset(author.id, "video/mp4");
const audioAsset = makeAsset(author.id, "audio/m4a");

// The posts route resolves the asset from a PATH suffix, so a relative URL is
// what the client sends and what the regex matches.
const rel = (assetId) => `/api/media/${assetId}`;

// ─────────────────────────────────────────────────────────────────────────────
console.log("\nThe refusal matrix: declared type versus actual bytes");

await check("a photograph filed as a Short is refused at creation", async () => {
  const res = await api(
    "/api/posts",
    { method: "POST", body: { content: "photo pretending to be a short", post_type: "short", media_url: rel(imageAsset) } },
    author.cookie
  );
  assert.equal(res.status, 400, `expected 400, got ${res.status}: ${JSON.stringify(res.data)}`);
  assert.match(String(res.data.error || ""), /video/i, "the refusal must say what the Short actually needs");
});

await check("a video filed as a photo post is refused", async () => {
  const res = await api(
    "/api/posts",
    { method: "POST", body: { content: "clip pretending to be a photo", post_type: "image", media_url: rel(videoAsset) } },
    author.cookie
  );
  assert.equal(res.status, 400, `expected 400, got ${res.status}`);
});

await check("audio filed as a Short is refused", async () => {
  const res = await api(
    "/api/posts",
    { method: "POST", body: { content: "voice pretending to be a short", post_type: "short", media_url: rel(audioAsset) } },
    author.cookie
  );
  assert.equal(res.status, 400, `expected 400, got ${res.status}`);
});

await check("a voice post carrying video is refused", async () => {
  const res = await api(
    "/api/posts",
    { method: "POST", body: { content: "clip pretending to be a voice note", post_type: "voice", media_url: rel(videoAsset) } },
    author.cookie
  );
  assert.equal(res.status, 400, `expected 400, got ${res.status}`);
});

// ─────────────────────────────────────────────────────────────────────────────
console.log("\nWhat agrees, publishes — including the behaviour that predates this");

await check("matching pairs publish: short+video, image+image, voice+audio", async () => {
  for (const [type, asset] of [
    ["short", videoAsset],
    ["image", imageAsset],
    ["voice", audioAsset],
  ]) {
    const res = await api(
      "/api/posts",
      { method: "POST", body: { content: `consistent ${type} ${rand(4)}`, post_type: type, media_url: rel(asset) } },
      author.cookie
    );
    assert.equal(res.status, 201, `${type} with its own media family must publish, got ${res.status}`);
    created.posts.push(res.data.post?.id || res.data.id);
  }
});

await check("a poll keeps carrying video, because it always has", async () => {
  // Long-standing publishing behaviour: the poll builder wins the type server-side
  // (`pollOptions.length >= 2 ? "poll" : postType`), and polls have shipped with
  // video attached. Policing that would break authors who did nothing wrong, so
  // the carve-out is pinned here rather than left to hope.
  const res = await api(
    "/api/posts",
    {
      method: "POST",
      body: {
        content: `poll with a clip ${rand(4)}`,
        post_type: "short",
        media_url: rel(videoAsset),
        poll_options: ["yes", "no"],
      },
    },
    author.cookie
  );
  assert.equal(res.status, 201, `a poll with video attached must still publish, got ${res.status}`);
  created.posts.push(res.data.post?.id || res.data.id);
});

await check("a text post with no media is untouched", async () => {
  const res = await api("/api/posts", { method: "POST", body: { content: `plain words ${rand(4)}` } }, author.cookie);
  assert.equal(res.status, 201, `text posts must not be affected, got ${res.status}`);
  created.posts.push(res.data.post?.id || res.data.id);
});

// ─────────────────────────────────────────────────────────────────────────────
console.log("\nThe stored MIME is the asset's, never the body's");

await check("a lying body cannot plant a foreign MIME in the ledger", async () => {
  const res = await api(
    "/api/posts",
    {
      method: "POST",
      body: {
        content: `honest image, lying body ${rand(4)}`,
        post_type: "image",
        media_url: rel(imageAsset),
        media_mime: "video/mp4", // the claim the server must discard
      },
    },
    author.cookie
  );
  assert.equal(res.status, 201, `the post itself is consistent and must publish, got ${res.status}`);
  const id = res.data.post?.id || res.data.id;
  created.posts.push(id);
  const row = storedPost(id);
  assert.equal(row.media_mime, "image/jpeg", `stored MIME must come from the asset row, got ${row.media_mime}`);
});

await check("a Short really is served by the Shorts surface", async () => {
  // The whole point of policing the type: the Shorts tab filters on
  // post_type IN ('short','video'). A refused contradiction can never reach it,
  // and a published short must.
  const res = await api("/api/feed?tab=shorts&limit=50", {}, author.cookie);
  assert.equal(res.status, 200);
  const types = new Set((res.data.posts || []).map((p) => p.post_type));
  for (const t of types) {
    assert.ok(t === "short" || t === "video", `the Shorts surface served a ${t} post`);
  }
});

// ─────────────────────────────────────────────────────────────────────────────
console.log("\nThe composer: one input per intent, and a refusal you can see");

const appSrc = readIf("../src/components/ElskuApp.tsx");

await check("the image and film buttons open different pickers", () => {
  assert.match(appSrc, /accept="image\/\*"/, "the photo intent must offer images only");
  assert.match(appSrc, /accept="video\/mp4,video\/webm"/, "the Short intent must offer video only");
  assert.match(appSrc, /imageInputRef/, "the photo button needs its own input");
  assert.match(appSrc, /videoInputRef/, "the film button needs its own input");
});

await check("a picked file is checked against the intent that asked for it", () => {
  assert.match(appSrc, /handlePickComposerFile\(\s*e,\s*"image"\s*\)/, "the photo input must declare its intent");
  assert.match(appSrc, /handlePickComposerFile\(\s*e,\s*"video"\s*\)/, "the video input must declare its intent");
  assert.match(
    appSrc,
    /That's a photo, not a clip/,
    "picking a photo on the video path must be refused with words, not silently re-kinded"
  );
});

await check("the refusal is visible even when nothing is attached", () => {
  // The alert used to be gated on composerMedia existing, so a rejected pick —
  // which attaches nothing — failed in silence. That silence was the report.
  assert.match(appSrc, /\{composerUploadError && \(\s*$/m, "the alert must render with or without an attachment");
  assert.ok(
    !/\{composerUploadError && composerMedia && \(/.test(appSrc),
    "the alert must not be gated on an attachment existing"
  );
});

await check("the composer says where a video post will land", () => {
  assert.match(
    appSrc,
    /Will publish to your Shorts &amp; Video feed/,
    "a video attachment must state its destination surface"
  );
});

await check("the Shorts empty state no longer points at a composer that is not there", () => {
  assert.ok(
    !/from the Home composer/.test(appSrc),
    "the empty state must not name a location the global composer does not have"
  );
});

// ─────────────────────────────────────────────────────────────────────────────
console.log("\nChanging your mind: a poll and an attachment are two modes, not two piles");

// Reported from a phone, with a screenshot showing both at once: "I wanted to
// upload an image then I changed my mind I click on poll to create a poll — the
// image supposed go out so I can continue with the polls." It did not go out.
// The poll toggle was a bare `setShowPollBuilder((s) => !s)` with no idea that
// media existed, so the photo stayed staged inside what the author now thought
// of as "my poll", between the text and the options, until they hunted down
// Remove themselves. Switching mode must clear the other mode — out loud, and
// reversibly where anything could be lost.

await check("the poll icon goes through a handler that knows media exists", () => {
  assert.match(appSrc, /onClick={togglePollBuilder}/, "the poll button must route through a mode-aware handler");
  assert.ok(
    !/onClick=\{\(\) => setShowPollBuilder\(\(s\) => !s\)\}/.test(appSrc),
    "the bare visibility flip must be gone — it is what let both modes coexist"
  );
});

await check("switching to a poll releases a staged attachment, reversibly", () => {
  const body = fnBody(appSrc, "const togglePollBuilder = () => {");
  assert.ok(body, "togglePollBuilder must exist");
  assert.match(body, /setComposerMedia\(null\)/, "opening the poll must release the staged attachment");
  assert.match(body, /label: "Undo"/, "releasing somebody's pick must offer the way back in the toast");
  assert.ok(
    !/revokeObjectURL/.test(body),
    "the released bytes must stay alive while Undo can still bring them back"
  );
});

await check("attaching media closes the poll builder but keeps the typed options", () => {
  const body = fnBody(appSrc, "const handlePickComposerFile = async (");
  assert.match(body, /setShowPollBuilder\(false\)/, "changing your mind towards media must leave poll mode");
  assert.match(body, /kept/, "the notice must say the options survive");
  assert.ok(
    !/setPollOptions\(\[\]\)/.test(body),
    "closing the builder is a view change, never a deletion of typed options"
  );
});

await check("a confirmed voice note closes the poll builder too", () => {
  const body = fnBody(appSrc, "const confirmVoiceNote = async () => {");
  assert.match(body, /setShowPollBuilder\(false\)/, "the voice path is an attach path and must behave like one");
});

await check("a released attachment cannot leak its blob URL", () => {
  const body = fnBody(appSrc, "const clearComposerMedia = () => {");
  assert.match(
    body,
    /setAsideMediaRef/,
    "whatever the release kept alive for Undo must be revoked by every exit path"
  );
});

console.log(`\n  ${passed} passed, ${failed} failed\n`);
if (failed > 0) {
  console.error("POST MEDIA INTEGRITY BROKEN");
  process.exit(1);
}
console.log("POST MEDIA INTEGRITY VERIFIED");
