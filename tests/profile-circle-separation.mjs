/**
 * Personal profile ≠ Circle shelf.
 *
 * Owner directive (2027-01-02): "I don't want things from circles in my
 * personal profile" — posts made inside a Circle were surfacing on the
 * author's personal profile Posts tab (and their media in the Media
 * tab, and circle posts inflating the header post count), because:
 *
 *   - /api/feed?username= (profile mode) had the Circle READABILITY
 *     filter but no exclusion — Home tabs already excluded circle
 *     posts; the profile branch simply never got the same line
 *   - the profile header count (users/[username]) counted readable
 *     circle posts with the viewer's membership
 *   - the profile Media gallery (users/[username]/media) lists uploads
 *     by uploader, and circle-post media passed both the self and the
 *     PUBLIC_NOW public tests
 *
 * The separation now:
 *   - profile Posts / Reposts / Bookmarks tabs: personal posts only
 *     (community_id IS NULL) in username mode, for every viewer
 *   - header posts_count: personal posts only (own-view flagged
 *     exception unchanged)
 *   - profile Media gallery: an upload whose only post-home is a
 *     Circle post leaves the personal gallery (self and public alike);
 *     an asset also used by a personal post stays
 *   - circle media gets its own home: GET /api/communities/:id/media
 *     (Circle-readability rules, hybrid non-members see only public
 *     posts' media) behind a Media tab on the Circle profile
 *   - the Circle feed itself is untouched: circle posts still live
 *     there exactly as before
 *
 * Run: npm run test:profile-circle-separation   (needs the server on :3000)
 */

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { openTestDb } from "./lib/testdb.mjs";

const BASE = process.env.KORA_BASE || "http://127.0.0.1:3000";
const DAY = 24 * 60 * 60 * 1000;
const now = Date.now();

const rand = (n = 6) => Math.random().toString(36).slice(2, 2 + n);

function db() {
  return openTestDb();
}

process.on("exit", () => {
  try {
    const d = db();
    d.prepare("DELETE FROM reposts WHERE user_id LIKE 'usr_pcs_%'").run();
    d.prepare("DELETE FROM bookmarks WHERE user_id LIKE 'usr_pcs_%'").run();
    d.prepare("DELETE FROM posts WHERE id LIKE 'pst_pcs_%'").run();
    d.prepare("DELETE FROM media_assets WHERE id LIKE 'med_pcs_%'").run();
    d.prepare("DELETE FROM community_members WHERE community_id LIKE 'com_pcs_%'").run();
    d.prepare("DELETE FROM communities WHERE id LIKE 'com_pcs_%'").run();
    d.prepare("DELETE FROM sessions WHERE user_id LIKE 'usr_pcs_%'").run();
    d.prepare("DELETE FROM users WHERE id LIKE 'usr_pcs_%'").run();
    d.close();
  } catch {
    /* prefix-matched litter is reset-test-data.mjs's job */
  }
});

async function apiRaw(path, opts = {}, cookie = "") {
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
    /* empty/non-JSON body */
  }
  return { status: res.status, text, data };
}

function makeUser(name) {
  const d = db();
  const id = `usr_pcs_${name}_${rand()}`;
  const username = `pcs_${name}_${rand(5)}`;
  try {
    d.prepare(
      `INSERT INTO users (id, username, email, password_hash, display_name, role, created_at, updated_at)
       VALUES (?, ?, ?, 'x', ?, 'user', ?, ?)`
    ).run(id, username, `${username}@example.test`, name, now - 90 * DAY, now - 90 * DAY);
    const raw = `tok_${rand(12)}${rand(12)}`;
    d.prepare("INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?)")
      .run(`ses_pcs_${rand()}`, id, createHash("sha256").update(raw).digest("hex"), now, now + DAY);
    return { id, username, cookie: `kora_session=${raw}` };
  } finally {
    d.close();
  }
}

function makeCircle(name, ownerId, visibility) {
  const d = db();
  const id = `com_pcs_${rand(10)}`;
  try {
    d.prepare(
      `INSERT INTO communities (id, slug, name, owner_id, visibility, is_private, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(id, `pcs-${rand(8)}`, name, ownerId, visibility, visibility === "private" ? 1 : 0, now - 80 * DAY);
    d.prepare("INSERT INTO community_members (community_id, user_id, role, joined_at) VALUES (?, ?, 'owner', ?)")
      .run(id, ownerId, now - 80 * DAY);
    return id;
  } finally {
    d.close();
  }
}

function makePost({ authorId, communityId = null, content, mediaId = null, ageDays }) {
  const d = db();
  const pid = `pst_pcs_${rand(10)}`;
  const ts = now - ageDays * DAY;
  try {
    d.prepare(
      `INSERT INTO posts (id, author_id, community_id, content, post_type, media_url, media_mime, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'text', ?, ?, ?, ?)`
    ).run(pid, authorId, communityId, content, mediaId ? `/api/media/${mediaId}` : "", mediaId ? "image/png" : "", ts, ts);
    return pid;
  } finally {
    d.close();
  }
}

function makeAsset(uploaderId, ageDays) {
  const d = db();
  const id = `med_pcs_${rand(10)}`;
  try {
    d.prepare(
      `INSERT INTO media_assets (id, uploader_id, filename, mime_type, size_bytes, storage_path, purpose, created_at)
       VALUES (?, ?, ?, 'image/png', 1024, ?, 'post', ?)`
    ).run(id, uploaderId, `${id}.png`, `pcs/${id}.png`, now - ageDays * DAY);
    return id;
  } finally {
    d.close();
  }
}

// ── Fixtures ─────────────────────────────────────────────────────────────
const U = makeUser("owner");
const O = makeUser("outsider");
const pubCircle = makeCircle("PCS Public", U.id, "public");
const privCircle = makeCircle("PCS Private", U.id, "private");

const A1 = makeAsset(U.id, 3); // personal-post media
const A2 = makeAsset(U.id, 1); // public-circle-post media
const A3 = makeAsset(U.id, 1); // private-circle-post media

const P1 = makePost({ authorId: U.id, content: "personal text", ageDays: 4 });
const P2 = makePost({ authorId: U.id, content: "personal media", mediaId: A1, ageDays: 3 });
const P3 = makePost({ authorId: U.id, communityId: pubCircle, content: "circle text", ageDays: 2 });
const P4 = makePost({ authorId: U.id, communityId: pubCircle, content: "circle media", mediaId: A2, ageDays: 1 });
const P5 = makePost({ authorId: U.id, communityId: privCircle, content: "private circle media", mediaId: A3, ageDays: 1 });

{
  const d = db();
  try {
    d.prepare("INSERT OR IGNORE INTO reposts (user_id, post_id, created_at) VALUES (?, ?, ?)").run(U.id, P4, now - DAY);
    d.prepare("INSERT OR IGNORE INTO bookmarks (user_id, post_id, created_at) VALUES (?, ?, ?)").run(U.id, P4, now - DAY);
    d.prepare("INSERT OR IGNORE INTO bookmarks (user_id, post_id, created_at) VALUES (?, ?, ?)").run(U.id, P2, now - DAY);
  } finally {
    d.close();
  }
}

const PROFILE = `/api/users/${U.username}`;

let passed = 0;
let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`  FAIL  ${name}\n        ${String(err?.message || err).split("\n").join("\n        ")}`);
  }
}

async function feedIds(path, cookie) {
  const r = await apiRaw(path, {}, cookie);
  assert.equal(r.status, 200, `${path} -> ${r.status}: ${r.text.slice(0, 200)}`);
  return (r.data.posts || []).map((p) => p.id);
}

console.log("\nProfile Posts tab: personal only, for owner and visitor alike");

await check("own profile Posts shows personal posts and no Circle posts", async () => {
  const ids = await feedIds(`/api/feed?username=${U.username}`, U.cookie);
  assert.ok(ids.includes(P1) && ids.includes(P2), `personal posts missing: ${ids.join(",")}`);
  assert.ok(!ids.includes(P3) && !ids.includes(P4) && !ids.includes(P5), `circle posts leaked: ${ids.join(",")}`);
});

await check("a visitor's view of the same profile is equally circle-free", async () => {
  const ids = await feedIds(`/api/feed?username=${U.username}`, O.cookie);
  assert.ok(ids.includes(P1), "public personal post must stay visible");
  assert.ok(!ids.includes(P3) && !ids.includes(P4) && !ids.includes(P5), `circle posts leaked to visitor: ${ids.join(",")}`);
});

await check("Reposts and Bookmarks tabs on the profile carry no Circle posts either", async () => {
  const reposts = await feedIds(`/api/feed?username=${U.username}&tab=reposts`, U.cookie);
  assert.ok(!reposts.includes(P4), "a reposted Circle post must not surface on the personal profile");
  const bookmarks = await feedIds(`/api/feed?username=${U.username}&tab=bookmarks`, U.cookie);
  assert.ok(bookmarks.includes(P2), "a bookmarked personal post stays");
  assert.ok(!bookmarks.includes(P4), "a bookmarked Circle post lives on the Circle, not the profile");
});

await check("the header post count counts personal posts only", async () => {
  const r = await apiRaw(PROFILE, {}, U.cookie);
  assert.equal(r.status, 200, r.text.slice(0, 200));
  assert.equal(r.data.profile?.posts_count, 2, `expected 2 personal posts, got ${r.data.profile?.posts_count}`);
});

console.log("\nProfile Media tab: circle media leaves the personal gallery");

await check("the owner's own Media tab shows personal uploads, not Circle uploads", async () => {
  const r = await apiRaw(`${PROFILE}/media`, {}, U.cookie);
  assert.equal(r.status, 200, r.text.slice(0, 200));
  const ids = (r.data.items || []).map((i) => i.id);
  assert.ok(ids.includes(A1), `personal media missing: ${ids.join(",")}`);
  assert.ok(!ids.includes(A2) && !ids.includes(A3), `circle media leaked into personal gallery: ${ids.join(",")}`);
});

await check("a visitor's Media view is likewise free of Circle media", async () => {
  const r = await apiRaw(`${PROFILE}/media`, {}, O.cookie);
  assert.equal(r.status, 200, r.text.slice(0, 200));
  const ids = (r.data.items || []).map((i) => i.id);
  assert.ok(!ids.includes(A2) && !ids.includes(A3), `circle media leaked to visitor: ${ids.join(",")}`);
});

console.log("\nCircle media gets its own home inside the Circle");

await check("the Circle feed still carries its posts (unchanged home)", async () => {
  const ids = await feedIds(`/api/feed?tab=foryou&communityId=${pubCircle}&limit=50`, U.cookie);
  assert.ok(ids.includes(P3) && ids.includes(P4), `circle feed lost its posts: ${ids.join(",")}`);
});

await check("GET /api/communities/:id/media serves the Circle's media to readers", async () => {
  const r = await apiRaw(`/api/communities/${pubCircle}/media`, {}, O.cookie);
  assert.equal(r.status, 200, r.text.slice(0, 200));
  const ids = (r.data.items || []).map((i) => i.id);
  assert.ok(ids.includes(A2), `circle media missing: ${ids.join(",")}`);
  assert.ok(!ids.includes(A1), "personal media must not leak into the Circle gallery");
});

await check("a private Circle's media refuses outsiders and serves its owner", async () => {
  const denied = await apiRaw(`/api/communities/${privCircle}/media`, {}, O.cookie);
  assert.equal(denied.status, 403, `outsider got ${denied.status}`);
  const allowed = await apiRaw(`/api/communities/${privCircle}/media`, {}, U.cookie);
  assert.equal(allowed.status, 200, allowed.text.slice(0, 200));
  const ids = (allowed.data.items || []).map((i) => i.id);
  assert.ok(ids.includes(A3), `owner lost the private Circle's media: ${ids.join(",")}`);
});

await check("an unknown Circle's media is a clean 404", async () => {
  const r = await apiRaw(`/api/communities/com_pcs_nope/media`, {}, U.cookie);
  assert.equal(r.status, 404);
});

console.log("\nWiring pins");

await check("the profile branches exclude Circle posts at the SQL level", () => {
  const feed = readFileSync(new URL("../src/app/api/feed/route.ts", import.meta.url), "utf8");
  assert.match(feed, /if \(authorUsername && !communityId\) \{[\s\S]{0,400}?p\.community_id IS NULL/, "username (profile) mode must exclude circle posts");
  const users = readFileSync(new URL("../src/app/api/users/[username]/route.ts", import.meta.url), "utf8");
  assert.match(users, /AND p\.community_id IS NULL/, "the header count must be personal-only");
  const countBlock = users.slice(users.indexOf("SELECT COUNT(*) as c"), users.indexOf("SELECT COUNT(*) as c") + 700);
  assert.doesNotMatch(countBlock, /community_members/, "the header count must no longer depend on the viewer's Circle membership");
  const media = readFileSync(new URL("../src/app/api/users/[username]/media/route.ts", import.meta.url), "utf8");
  assert.match(media, /IN_CIRCLE_POST/, "the personal gallery must name its circle-post exclusion");
  assert.match(media, /community_id IS NOT NULL/, "the exclusion must key on posts that live in a Circle");
});

await check("the Circle profile carries a Media tab backed by the new endpoint", () => {
  const hub = readFileSync(new URL("../src/components/CirclesHub.tsx", import.meta.url), "utf8");
  assert.match(hub, /\{ id: "media", label: "Media" \}/, "the Circle profile tablist must offer Media");
  assert.match(hub, /\/media/, "the hub must fetch the Circle media endpoint");
  assert.match(hub, /profileSection === "media"/, "the Media section must render on its tab");
});

console.log(`\n  ${passed} passed, ${failed} failed`);
if (failed > 0) {
  console.log("\nPROFILE/CIRCLE SEPARATION BROKEN");
  process.exit(1);
}
console.log("\nPROFILE/CIRCLE SEPARATION VERIFIED");
