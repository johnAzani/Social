/**
 * Deleting a post deletes its media.
 *
 * Until now a post's photograph outlived the post by forever. `DELETE
 * /api/posts/[id]` removed the row and let foreign keys take the comments and
 * likes, but the upload itself — the `media_assets` row and the bytes sitting in
 * R2 behind it — stayed, referenced by nothing, and kept counting against the
 * uploader's storage. The gallery even had a name for the corpse: a "Not in use"
 * badge whose tooltip said, straight-faced, "It still counts toward your
 * storage." Every deleted post, replaced avatar and expired story added to the
 * pile, and nothing ever took it away.
 *
 * The instruction that ends it: *"I deleted the post of the one that is not in
 * use I want you to delete the media along with it."*
 *
 * So deletion now cascades, with one rule deciding everything:
 *
 *   a media row goes when NOTHING left on Elsku references it —
 *   no post, no LIVE story, no undeleted message, no current avatar or cover,
 *   no ad campaign or creative, no store product.
 *
 * That rule is what makes the cascade safe. A photo used by two posts survives
 * the first delete; the picture that is still somebody's avatar survives every
 * post delete on the platform; a voice note sitting in a chat is untouched.
 * "Unreferenced" is checked AFTER the post row is gone, so the deleted post can
 * never vouch for its own media.
 *
 * Three deletion paths feed it — the author's own delete, a moderator's
 * `remove_content`, and the week-up flag purge — plus a sweep for the orphans
 * those paths cannot see: a replaced avatar, an expired story, a soft-deleted
 * message. The sweep waits a day before touching anything, because an upload is
 * unreferenced for the minutes between picking a photo and publishing the post,
 * and a cleanup that eats a composition in progress is data loss with good
 * intentions.
 *
 * Layers: (1) live API + database against a running server; (2) source pins for
 * the wiring the live layer cannot observe — that every deletion path calls the
 * cascade, that the bytes in R2 go with the row, and that the sweep has its
 * unattended kick.
 *
 * Run: npm run test:media-cascade   (needs the server on :3000)
 */

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { register } from "node:module";

register("./lib/tsx-loader.mjs", import.meta.url);

const { openTestDb } = await import("./lib/testdb.mjs");

const BASE = process.env.KORA_BASE || "http://127.0.0.1:3000";
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

const rand = (n = 6) => Math.random().toString(36).slice(2, 2 + n);
const created = { users: [], posts: [], assets: [], stories: [], staff: [], communities: [] };

function db() {
  return openTestDb();
}

function cleanup() {
  const d = db();
  try {
    for (const id of created.stories) d.prepare("DELETE FROM stories WHERE id = ?").run(id);
    for (const id of created.posts) {
      for (const t of ["comments", "likes", "reposts", "bookmarks", "post_hashtags", "reports"]) {
        try {
          d.prepare(`DELETE FROM ${t} WHERE post_id = ?`).run(id);
        } catch {
          /* optional table */
        }
      }
      d.prepare("DELETE FROM posts WHERE id = ?").run(id);
    }
    for (const id of created.assets) d.prepare("DELETE FROM media_assets WHERE id = ?").run(id);
    for (const id of created.communities) d.prepare("DELETE FROM communities WHERE id = ?").run(id);
    for (const id of created.staff) d.prepare("DELETE FROM staff_access WHERE user_id = ?").run(id);
    for (const id of created.users) {
      for (const t of ["sessions", "notifications", "likes", "post_seen", "feed_feedback"]) {
        try {
          d.prepare(`DELETE FROM ${t} WHERE user_id = ?`).run(id);
        } catch {
          /* optional table */
        }
      }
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
  const text = await res.text();
  let data = {};
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }
  return { status: res.status, data };
}

function makeUser(prefix, role = "user") {
  const d = db();
  const now = Date.now();
  const id = `usr_${prefix}_${rand()}`;
  const username = `${prefix}_${String(Math.floor(Math.random() * 1e6)).padStart(6, "0")}`;
  try {
    d.prepare(
      `INSERT INTO users (id, username, email, password_hash, display_name, role, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, username, `${username}@example.test`, "x", `${prefix} Tester`, role, now, now);
    const raw = `tok_${rand(12)}${rand(12)}`;
    d.prepare(
      `INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?)`
    ).run(`ses_${prefix}_${rand()}`, id, createHash("sha256").update(raw).digest("hex"), now, now + DAY);
    created.users.push(id);
    return { id, username, cookie: `kora_session=${raw}` };
  } finally {
    d.close();
  }
}

function grantPermission(userId, permission) {
  const d = db();
  try {
    const now = Date.now();
    d.prepare(
      `INSERT INTO staff_access (user_id, preset, perms_add, perms_remove, note, granted_by, granted_at, updated_at)
       VALUES (?, '', ?, '', 'media-cascade fixture', '', ?, ?)`
    ).run(userId, permission, now, now);
    created.staff.push(userId);
  } finally {
    d.close();
  }
}

/** A media row with no bytes behind it: locally the R2 delete is a no-op. */
function makeAsset(uploaderId, { createdAt = Date.now(), purpose = "post" } = {}) {
  const d = db();
  const id = `med_${rand(9)}`;
  try {
    d.prepare(
      `INSERT INTO media_assets (id, uploader_id, filename, mime_type, size_bytes, storage_path, purpose, content_hash, duration_ms, created_at)
       VALUES (?, ?, ?, 'image/jpeg', 100000, ?, ?, '', 0, ?)`
    ).run(id, uploaderId, `${id}.jpg`, `uploads/${id}`, purpose, createdAt);
    created.assets.push(id);
    return id;
  } finally {
    d.close();
  }
}

function makePost(authorId, mediaId, content = "cascade fixture") {
  const d = db();
  const id = `pst_${rand(9)}`;
  const now = Date.now();
  try {
    d.prepare(
      `INSERT INTO posts (id, author_id, content, post_type, media_url, media_mime, created_at, updated_at)
       VALUES (?, ?, ?, 'image', ?, 'image/jpeg', ?, ?)`
    ).run(id, authorId, content, mediaId ? `/api/media/${mediaId}` : "", now, now);
    created.posts.push(id);
    return id;
  } finally {
    d.close();
  }
}

function makeStory(authorId, mediaId, expiresAt) {
  const d = db();
  const id = `sto_${rand(9)}`;
  const now = Date.now();
  try {
    d.prepare(
      `INSERT INTO stories (id, author_id, content, media_url, media_mime, bg_color, expires_at, created_at)
       VALUES (?, ?, '', ?, 'image/jpeg', '#000000', ?, ?)`
    ).run(id, authorId, `/api/media/${mediaId}`, expiresAt, now);
    created.stories.push(id);
    return id;
  } finally {
    d.close();
  }
}

function setAvatar(userId, mediaId) {
  const d = db();
  try {
    d.prepare("UPDATE users SET avatar_url = ? WHERE id = ?").run(`/api/media/${mediaId}`, userId);
  } finally {
    d.close();
  }
}

function makeCommunity(ownerId, mediaId) {
  const d = db();
  const id = `com_${rand(9)}`;
  const now = Date.now();
  try {
    d.prepare(
      `INSERT INTO communities (id, slug, name, avatar_url, owner_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(id, `cascade_${rand(9)}`, "Cascade Circle", `/api/media/${mediaId}`, ownerId, now);
    created.communities.push(id);
    return id;
  } finally {
    d.close();
  }
}

function assetExists(mediaId) {
  const d = db();
  try {
    return Boolean(d.prepare("SELECT 1 AS x FROM media_assets WHERE id = ?").get(mediaId));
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

const readIf = (rel) => {
  try {
    return readFileSync(new URL(rel, import.meta.url), "utf8");
  } catch {
    return "";
  }
};

// ─────────────────────────────────────────────────────────────────────────────
console.log("\nThe cascade: a deleted post takes its media with it");

const owner = makeUser("mca");
const mod = makeUser("mcm");
grantPermission(mod.id, "reports.act");

// 1 — the plain case: one post, one photo, delete the post
const solo = makeAsset(owner.id);
const soloPost = makePost(owner.id, solo);
const soloDelete = await api(`/api/posts/${soloPost}`, { method: "DELETE" }, owner.cookie);
await check("deleting your own post succeeds", () => assert.equal(soloDelete.status, 200));
await check("and the post's media goes with it, row and all", () =>
  assert.equal(assetExists(solo), false, "the upload outlived the post that referenced it"));

// 2 — shared media: two posts, one photo
const shared = makeAsset(owner.id);
const sharedPostA = makePost(owner.id, shared, "first post using the photo");
const sharedPostB = makePost(owner.id, shared, "second post using the photo");
await api(`/api/posts/${sharedPostA}`, { method: "DELETE" }, owner.cookie);
await check("a photo used by two posts survives the first post's deletion", () =>
  assert.equal(assetExists(shared), true, "the cascade deleted media another post still references"));
await api(`/api/posts/${sharedPostB}`, { method: "DELETE" }, owner.cookie);
await check("and goes when the last post using it goes", () =>
  assert.equal(assetExists(shared), false));

// 3 — the photo is also somebody's avatar
const avatarish = makeAsset(owner.id);
const avatarPost = makePost(owner.id, avatarish);
setAvatar(owner.id, avatarish);
await api(`/api/posts/${avatarPost}`, { method: "DELETE" }, owner.cookie);
await check("a post delete never deletes the picture that is still your avatar", () =>
  assert.equal(assetExists(avatarish), true));
setAvatar(owner.id, "");

// 4 — the photo is in a live story too
const storyish = makeAsset(owner.id);
const storyPost = makePost(owner.id, storyish);
makeStory(owner.id, storyish, Date.now() + 12 * HOUR);
await api(`/api/posts/${storyPost}`, { method: "DELETE" }, owner.cookie);
await check("nor one a live story is still showing", () => assert.equal(assetExists(storyish), true));

// 5 — moderation's two deletion paths cascade as well
const flagged = makeAsset(owner.id);
const flaggedPost = makePost(owner.id, flagged, "flagged cascade fixture");
const flag = await api(
  "/api/admin",
  { method: "POST", body: { action: "flag_content", target_type: "post", target_id: flaggedPost, reason: "cascade" } },
  mod.cookie
);
await check("a moderator can flag the fixture", () => assert.equal(flag.status, 200));
// push the flag past its week and let the purge run
{
  const d = db();
  try {
    d.prepare("UPDATE posts SET flagged_at = ? WHERE id = ?").run(Date.now() - 8 * DAY, flaggedPost);
  } finally {
    d.close();
  }
}
const purge = await api("/api/admin", { method: "POST", body: { action: "purge_expired_flags" } }, mod.cookie);
await check("the week-up purge deletes the post", () => {
  assert.equal(purge.status, 200);
  const d = db();
  try {
    assert.equal(d.prepare("SELECT 1 AS x FROM posts WHERE id = ?").get(flaggedPost), undefined);
  } finally {
    d.close();
  }
});
await check("and the purged post's media goes with it — automatic deletion is still deletion", () =>
  assert.equal(assetExists(flagged), false, "the purge left an orphan behind"));

const removed = makeAsset(owner.id);
const removedPost = makePost(owner.id, removed, "moderator-removed cascade fixture");
const removeRes = await api(
  "/api/admin",
  { method: "POST", body: { action: "remove_content", target_type: "post", target_id: removedPost } },
  mod.cookie
);
await check("a moderator's remove_content deletes the post's media too", () => {
  assert.equal(removeRes.status, 200);
  assert.equal(assetExists(removed), false);
});

// 6 — the sweep: orphans the event paths cannot see, after a day's grace.
// The gallery kick is throttled to one pass per isolate per minute, and in a
// full regression run some earlier suite may have kicked it seconds before
// this one arrives — so the sweep is given up to three kick windows to land
// rather than one read. A solo run takes the first.
// A Circle's profile photo: referenced ONLY by the communities row. The
// owner's report (2026-12-30) is a public Circle page whose photo renders as a
// broken image — the sweep must treat the Circle as a reference or it eats
// every Circle avatar a day after upload.
const circleAvatarAsset = makeAsset(owner.id, { createdAt: Date.now() - 25 * HOUR, purpose: "avatar" });
makeCommunity(owner.id, circleAvatarAsset);

const oldOrphan = makeAsset(owner.id, { createdAt: Date.now() - 25 * HOUR });
const youngOrphan = makeAsset(owner.id, { createdAt: Date.now() - 2 * HOUR });
let gallery = null;
for (let attempt = 0; attempt < 3; attempt += 1) {
  gallery = await api(`/api/users/${encodeURIComponent(owner.username)}/media`, {}, owner.cookie);
  if (!assetExists(oldOrphan)) break;
  await new Promise((r) => setTimeout(r, 65_000));
}
await check("the gallery still answers for its owner", () => assert.equal(gallery.status, 200));
await check("a day-old orphan with nothing referencing it is swept from storage", () =>
  assert.equal(assetExists(oldOrphan), false, "the sweep left a day-old orphan behind"));
await check("but an upload only two hours old is untouched — a composition in progress is not litter", () =>
  assert.equal(assetExists(youngOrphan), true, "the sweep ate an upload inside its grace day"));
await check("but a Circle's profile photo is a reference, not litter — the sweep leaves it alone", () =>
  assert.equal(assetExists(circleAvatarAsset), true, "the sweep deleted a Circle's profile photo; the Circle page shows a broken image"));

// 7 — the gallery's own numbers agree with what is left
await check("the gallery totals no longer count the dead", () => {
  const ids = (gallery.data.items || []).map((i) => i.id);
  assert.ok(!ids.includes(oldOrphan), "a swept orphan is still listed");
  assert.ok(!ids.includes(solo), "a cascaded upload is still listed");
  const bytes = Number(gallery.data.totals?.bytes ?? 0);
  assert.ok(Number.isFinite(bytes) && bytes >= 0);
});

// ─────────────────────────────────────────────────────────────────────────────
console.log("\nThe wiring the live layer cannot see");

const cleanupLib = readIf("../src/lib/media-cleanup.ts");
const postRoute = readIf("../src/app/api/posts/[id]/route.ts");
const flagsLib = readIf("../src/lib/moderation-flags.ts");
const adminRoute = readIf("../src/app/api/admin/route.ts");
const mediaRoute = readIf("../src/app/api/users/[username]/media/route.ts");
const cronRoute = readIf("../src/app/api/cron/settle-payments/route.ts");
const gallerySrc = readIf("../src/components/MediaGallery.tsx");

await check("one library owns the rule, so no deletion path can drift from it", () => {
  assert.match(cleanupLib, /posts/, "it must ask posts whether anything still references the file");
  assert.match(cleanupLib, /stories/, "and stories");
  assert.match(cleanupLib, /messages/, "and messages");
  assert.match(cleanupLib, /avatar_url/, "and the profile picture");
  assert.match(cleanupLib, /store_products/, "and store products — a sold file is the buyer's");
  assert.match(cleanupLib, /communities/, "and a Circle's profile photo — the communities row is its only reference");
});
await check("an expired story is not a reference: its media is storage, not content", () =>
  assert.match(cleanupLib, /expires_at\s*>/, "the sweep must treat only LIVE stories as references"));
await check("the row and the bytes go together", () => {
  assert.match(cleanupLib, /DELETE FROM media_assets/);
  assert.match(cleanupLib, /bucket\.delete|MEDIA_BUCKET/, "deleting the row and keeping the R2 object halves nothing");
  assert.match(cleanupLib, /r2:\/\//, "and only an r2:// path is a bucket key");
});
await check("every deletion path calls the cascade", () => {
  assert.match(postRoute, /deleteUnreferencedMedia|releaseMedia/, "the author's own delete does not cascade");
  assert.match(flagsLib, /deleteUnreferencedMedia|releaseMedia/, "the week-up purge does not cascade");
  assert.match(adminRoute, /deleteUnreferencedMedia|releaseMedia/, "remove_content does not cascade");
});
await check("the sweep has an unattended kick and a grace day", () => {
  assert.match(cleanupLib, /GRACE_MS\s*=\s*24\s*\*\s*60\s*\*\s*60\s*\*\s*1000/, "the grace is not one day");
  assert.match(mediaRoute, /kickMediaSweep|purgeDetachedMedia/, "nothing sweeps when the owner looks at their gallery");
  assert.match(cronRoute, /purgeDetachedMedia|kickMediaSweep/, "and no unattended path exists for the quiet hours");
});
await check("the gallery stops promising orphans a future", () =>
  assert.ok(
    !/still counts toward your storage/.test(gallerySrc),
    'the old tooltip promised the corpse would keep paying rent; the cascade ends that'
  ));

cleanup();

console.log(`\n  ${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
console.log("MEDIA CASCADE VERIFIED");
