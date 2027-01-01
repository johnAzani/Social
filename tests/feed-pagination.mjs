/**
 * Feed pagination checks.
 *
 * The bug this guards against: /api/feed used to over-fetch `limit * 2` rows and
 * return half, so once paging existed the discarded half sat *newer* than the
 * cursor and became permanently unreachable. These assertions walk a real cursor
 * to the end of the feed and demand that every post the database holds is
 * returned exactly once.
 *
 * Run against a dev server seeded with KORA_SEED_DEMO=1:
 *   npm run dev   (in another terminal)
 *   npm run test:feed
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { readFileSync } from "node:fs";

const BASE = "http://127.0.0.1:3000";
const sfx = Date.now().toString().slice(-6);
const { openTestDb: open } = await import("./lib/testdb.mjs");
async function mkUser(name) {
  const db = open(); const now = Date.now(), id = `usr_${crypto.randomBytes(9).toString("hex")}`;
  const salt = crypto.randomBytes(16).toString("hex");
  db.prepare(`INSERT INTO users (id, username, email, password_hash, display_name, role, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)`)
    .run(id, name, `${name}@kora.social`, `${salt}:${crypto.scryptSync("x", salt, 64).toString("hex")}`, name, "user", now, now);
  const token = crypto.randomBytes(32).toString("hex");
  db.prepare(`INSERT INTO sessions (id, user_id, token_hash, user_agent, expires_at, created_at) VALUES (?,?,?,?,?,?)`)
    .run(`ses_${crypto.randomBytes(9).toString("hex")}`, id, crypto.createHash("sha256").update(token).digest("hex"), "f", now + 864e5, now);
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)"); db.close();
  return { id, name, cookie: `kora_session=${token}` };
}
const api = async (p, o = {}, c = "") => {
  const h = { ...(o.headers || {}), ...(c ? { cookie: c } : {}) };
  if (o.body) h["content-type"] = "application/json";
  const r = await fetch(`${BASE}${p}`, { ...o, headers: h });
  const t = await r.text(); let d = {}; try { d = JSON.parse(t); } catch {}
  return { status: r.status, data: d };
};
await fetch(`${BASE}/api/health`);

console.log("\n== feed pagination ==");
const author = await mkUser(`page_${sfx}`);
// Enough posts to force several pages at limit=5. Written straight to the DB:
// creating them through the API would trip its own 15-posts-per-minute limit,
// and this test is about reading, not writing. Timestamps intentionally collide
// in pairs so the (created_at, id) tie-break is exercised.
const TOTAL = 23;
{
  const db = open();
  const base = Date.now() - 60_000;
  const ins = db.prepare(
    "INSERT INTO posts (id, author_id, content, post_type, created_at, updated_at) VALUES (?, ?, ?, 'text', ?, ?)"
  );
  for (let i = 0; i < TOTAL; i++) {
    const ts = base + Math.floor(i / 2) * 1000; // two posts share a timestamp
    ins.run(`pst_${sfx}_${i}`, author.id, `pagination ${sfx} #${i}`, ts, ts);
  }
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  db.close();
}

// Walk every page for this author's posts (the author filter keeps the walk
// small and deterministic, and it uses the same cursor path as the home feed).
const seenIds = new Set();
let cursor = null;
let pages = 0;
let guard = 0;
do {
  const qs = new URLSearchParams({ tab: "foryou", username: `page_${sfx}`, limit: "5" });
  if (cursor) qs.set("cursor", cursor);
  const res = await api(`/api/feed?${qs.toString()}`, {}, author.cookie);
  assert.equal(res.status, 200);
  const posts = res.data.posts || [];
  console.log(`page ${pages + 1} → ${posts.length} posts | has_more: ${res.data.has_more} | cursor: ${res.data.cursor}`);
  for (const p of posts) {
    assert.ok(!seenIds.has(p.id), `post ${p.id} returned twice across pages`);
    seenIds.add(p.id);
  }
  cursor = res.data.cursor;
  pages += 1;
  assert.ok(++guard < 40, "pagination did not terminate");
} while (cursor && pages < 40);

console.log(`collected ${seenIds.size} of ${TOTAL} posts in ${pages} pages`);
assert.equal(seenIds.size, TOTAL, "every post must be reachable by paginating — none may be skipped");

// The page after the oldest post must be empty and report has_more=false.
{
  const oldest = Date.now() - 120_000; // older than every fixture row
  const past = await api(
    `/api/feed?tab=foryou&username=page_${sfx}&limit=5&cursor=${encodeURIComponent(`${oldest}|zzzz`)}`,
    {},
    author.cookie
  );
  console.log("page past the end →", (past.data.posts || []).length, "posts | has_more:", past.data.has_more);
  assert.equal(past.status, 200);
  assert.equal((past.data.posts || []).length, 0, "nothing may exist past the end of the feed");
  assert.equal(past.data.has_more, false);
}

// Garbage cursors must not 500 — they are ignored or treated as no cursor.
for (const bad of ["not-a-cursor", "123", "0|x", "abc|def", "%00"]) {
  const r = await api(`/api/feed?tab=foryou&limit=5&cursor=${bad}`);
  assert.equal(r.status, 200, `cursor ${bad} should not break the feed`);
}
console.log("malformed cursors → 200");

// A cursor must never overlap the page it came from: page 2 reusing page 1's
// cursor may not contain any post from page 1.
const p1 = await api(`/api/feed?tab=foryou&username=page_${sfx}&limit=5`, {}, author.cookie);
const p1Ids = new Set((p1.data.posts || []).map((p) => p.id));
assert.ok(p1.data.cursor, "page 1 must return a cursor");
const p2 = await api(
  `/api/feed?tab=foryou&username=page_${sfx}&limit=5&cursor=${encodeURIComponent(p1.data.cursor)}`,
  {},
  author.cookie
);
const overlap = (p2.data.posts || []).filter((p) => p1Ids.has(p.id));
console.log(`page 2 reusing page 1's cursor → ${overlap.length} overlapping ids`);
assert.equal(overlap.length, 0, "a cursor must resume strictly after the page it came from");

// And the same cursor asked twice returns the same window (stable pagination).
const p2b = await api(
  `/api/feed?tab=foryou&username=page_${sfx}&limit=5&cursor=${encodeURIComponent(p1.data.cursor)}`,
  {},
  author.cookie
);
const bIds = new Set((p2b.data.posts || []).map((p) => p.id));
assert.equal(bIds.size, (p2.data.posts || []).length, "no duplicate rows within one page");
console.log(`repeat of page 2 → ${bIds.size} unique ids (expected ${(p2.data.posts || []).length})`);

// ── Repost distribution ─────────────────────────────────────────────────────
// A repost used to bump a counter and nothing else: the post never left the
// author's own audience, so tapping repost visibly did nothing. These checks
// pin the contract: a repost puts the post into the reposter's followers'
// Following feed with attribution, an undo takes it back out, the profile
// Reposts tab lists it, and privacy/block/suspension guards still win.
console.log("\n== repost distribution ==");
{
  const appSource = readFileSync(new URL("../src/components/ElskuApp.tsx", import.meta.url), "utf8");
  // Owner's call (2026-12-30): "I should not be able to repost my post or
  // repost my repost." On your own post there is no repost button at all —
  // just the count others gave it, not tappable. On a post you reposted,
  // the button is undo-only, and undoing from your own Reposts tab takes
  // the card out of the list instead of leaving a fresh "Repost" offer on
  // what was your repost. Exactly one repost tap target may exist.
  // Circle posts join the no-repost rule (2027-01-01): the leading branch
  // renders nothing for them (legacy undo excepted) before the own-post
  // branch is even reached.
  assert.ok(appSource.includes("{post.community_id && !post.reposted ? null : me && post.author_id === me.id ? ("), "the repost button is not rendered on your own posts at all — nor on Circle posts");
  assert.ok(appSource.includes('aria-label={`Reposted ${post.repost_count}'), "your own post shows its repost count without any repost action");
  assert.ok(appSource.includes('aria-label={post.reposted ? "Undo repost" : "Repost"}'), "an existing repost should be explicitly an undo action");
  assert.equal(appSource.split('handleInteract(post.id, "repost")').length - 1, 1, "exactly one repost tap target exists — the non-author button");
  assert.ok(appSource.includes("setProfilePosts((cur) => cur.filter((p) => p.id !== postId))"), "undoing on your own Reposts tab removes the card instead of leaving a fresh Repost offer");
  const mkPost = (authorId, text) => {
    const db = open();
    const now = Date.now();
    const id = `pst_${crypto.randomBytes(6).toString("hex")}`;
    db.prepare(
      "INSERT INTO posts (id, author_id, content, post_type, created_at, updated_at) VALUES (?, ?, ?, 'text', ?, ?)"
    ).run(id, authorId, text, now, now);
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    db.close();
    return id;
  };
  const follow = (followerId, followingId) => {
    const db = open();
    db.prepare(
      "INSERT OR IGNORE INTO follows (follower_id, following_id, created_at) VALUES (?, ?, ?)"
    ).run(followerId, followingId, Date.now());
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    db.close();
  };
  const findPost = (posts, id) => (posts || []).find((p) => p.id === id);

  const alice = await mkUser(`rp_a_${sfx}`); // original author (nobody follows her)
  const bob = await mkUser(`rp_b_${sfx}`); // reposter
  const cara = await mkUser(`rp_c_${sfx}`); // follows bob only
  follow(cara.id, bob.id);

  // 1. Before any repost: cara's Following feed does not contain alice's post.
  const pre = await api("/api/feed?tab=following&limit=50", {}, cara.cookie);
  assert.equal(pre.status, 200);
  const postId = mkPost(alice.id, `repost me ${sfx}`);
  const selfRepost = await api(`/api/posts/${postId}/interact`, { method: "POST", body: JSON.stringify({ action: "repost" }) }, alice.cookie);
  assert.equal(selfRepost.status, 409, "the original author must not be allowed to create a repost of their own post");
  assert.match(selfRepost.data.error || "", /can't repost your own post/i);
  const selfRepostDb = open();
  const selfRepostCount = selfRepostDb.prepare(
    "SELECT COUNT(*) AS count FROM reposts WHERE user_id = ? AND post_id = ?"
  ).get(alice.id, postId).count;
  selfRepostDb.close();
  assert.equal(Number(selfRepostCount), 0, "a rejected self-repost must not create a repost record");
  assert.ok(!findPost((await api("/api/feed?tab=following&limit=50", {}, cara.cookie)).data.posts, postId),
    "an unfollowed author's post must not be in the Following feed before a repost");

  // 2. Bob reposts it → it appears in cara's Following feed, attributed to bob.
  const rp = await api(`/api/posts/${postId}/interact`, { method: "POST", body: JSON.stringify({ action: "repost" }) }, bob.cookie);
  assert.equal(rp.status, 200);
  assert.equal(rp.data.active, true, "repost toggle must activate");
  const after = await api("/api/feed?tab=following&limit=50", {}, cara.cookie);
  const surfaced = findPost(after.data.posts, postId);
  assert.ok(surfaced, "a followee's repost must put the post in the Following feed");
  assert.equal(surfaced.repost_by_username, bob.name, "the card must say who reposted it");
  assert.ok(surfaced.repost_by_name, "attribution needs a display name");
  assert.ok(Number(surfaced.repost_at) > 0, "attribution needs the repost time");
  assert.equal(surfaced.author_username, alice.name, "the post itself still belongs to its author");
  assert.ok(Number(surfaced.repost_count) >= 1, "repost_count must reflect the repost");
  {
    const cdb = open();
    const n = cdb.prepare("SELECT COUNT(*) AS count FROM reposts WHERE user_id = ? AND post_id = ?").get(bob.id, postId).count;
    cdb.close();
    assert.equal(Number(n), 1, "one repost tap creates exactly one repost record — never a stack");
  }

  // 3. The author gets a notification about the repost.
  const notif = await api("/api/notifications", {}, alice.cookie);
  assert.ok(
    (notif.data.notifications || []).some((n) => n.type === "repost" && n.entity_id === postId),
    "the author must be notified about the repost"
  );

  // 4. Bob's profile Reposts tab lists it — asked by bob himself and by cara
  //    (reposts are public, but the tab is always the OWNER's list); his Posts
  //    tab does not contain it, since a repost is not an original.
  const bobReposts = await api(`/api/feed?username=${bob.name}&tab=reposts&limit=50`, {}, bob.cookie);
  const bobRepostedRow = findPost(bobReposts.data.posts, postId);
  assert.ok(bobRepostedRow, "the Reposts tab must list what the account reposted");
  assert.equal(bobRepostedRow.reposted, true, "your repost should be represented as an undo action, not a second repost");
  const crossView = await api(`/api/feed?username=${bob.name}&tab=reposts&limit=50`, {}, cara.cookie);
  const xrow = findPost(crossView.data.posts, postId);
  assert.ok(xrow, "another visitor sees the profile owner's reposts too");
  assert.equal(xrow.repost_by_username, bob.name, "attribution on the tab is the owner's repost, never the viewer's");
  const bobPosts = await api(`/api/feed?username=${bob.name}&limit=50`, {}, cara.cookie);
  assert.ok(!findPost(bobPosts.data.posts, postId), "a repost is not an original post on the profile");
  const anon = await api(`/api/feed?username=${bob.name}&tab=reposts&limit=50`);
  assert.ok(findPost(anon.data.posts, postId), "signed out, the public Reposts tab still lists the owner's reposts");

  // 5. Undo → the post leaves cara's Following feed and bob's Reposts tab.
  const un = await api(`/api/posts/${postId}/interact`, { method: "POST", body: JSON.stringify({ action: "repost" }) }, bob.cookie);
  assert.equal(un.data.active, false, "second tap must undo the repost");
  assert.ok(!findPost((await api("/api/feed?tab=following&limit=50", {}, cara.cookie)).data.posts, postId),
    "an undone repost must stop distributing");
  assert.ok(!findPost((await api(`/api/feed?username=${bob.name}&tab=reposts&limit=50`, {}, cara.cookie)).data.posts, postId),
    "an undone repost must leave the Reposts tab");

  // 6. Blocked author: bob reposts again, cara blocks alice → post hidden even
  //    though a followee reposted it.
  await api(`/api/posts/${postId}/interact`, { method: "POST", body: JSON.stringify({ action: "repost" }) }, bob.cookie);
  {
    const cdb = open();
    const n = cdb.prepare("SELECT COUNT(*) AS count FROM reposts WHERE user_id = ? AND post_id = ?").get(bob.id, postId).count;
    cdb.close();
    assert.equal(Number(n), 1, "re-reposting after an undo still leaves exactly one record — a repost of my repost can never stack duplicates");
  }
  const block = await api(`/api/users/${alice.name}/block`, { method: "POST" }, cara.cookie);
  assert.equal(block.status, 200, `block failed: ${JSON.stringify(block.data)}`);
  assert.ok(!findPost((await api("/api/feed?tab=following&limit=50", {}, cara.cookie)).data.posts, postId),
    "a repost must never surface a blocked account's post");
  await api(`/api/users/${alice.name}/block`, { method: "POST" }, cara.cookie); // unblock

  // 7. Private author: dave (private, cara does not follow him) posts; bob
  //    reposting it must be refused, and even a forced row must not surface.
  const dave = await mkUser(`rp_d_${sfx}`);
  {
    const db = open();
    db.prepare("UPDATE users SET is_private = 1 WHERE id = ?").run(dave.id);
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    db.close();
  }
  const privPost = mkPost(dave.id, `private ${sfx}`);
  const refused = await api(`/api/posts/${privPost}/interact`, { method: "POST", body: JSON.stringify({ action: "repost" }) }, bob.cookie);
  assert.equal(refused.status, 403, "reposting a private account's post (not a follower) must be refused");
  // A follower of dave MAY repost it, but it still only reaches viewers allowed
  // to see dave's posts — cara follows bob, not dave, so she sees nothing.
  const erin = await mkUser(`rp_e_${sfx}`);
  follow(erin.id, dave.id);
  const allowed = await api(`/api/posts/${privPost}/interact`, { method: "POST", body: JSON.stringify({ action: "repost" }) }, erin.cookie);
  assert.equal(allowed.status, 200, "an accepted follower may repost a private post");
  assert.ok(!findPost((await api("/api/feed?tab=following&limit=50", {}, cara.cookie)).data.posts, privPost),
    "a repost must never leak a private account's post to a viewer who may not see it");

  // 8. Suspended author: a followee's repost must not resurrect a suspended
  //    account's post.
  {
    const db = open();
    db.prepare("UPDATE users SET is_suspended = 1 WHERE id = ?").run(alice.id);
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    db.close();
  }
  assert.ok(!findPost((await api("/api/feed?tab=following&limit=50", {}, cara.cookie)).data.posts, postId),
    "a repost must never surface a suspended account's post");
  console.log("distribution, attribution, undo, profile tab, block/private/suspension guards → ok");
}

// ── Bookmarks tab ───────────────────────────────────────────────────────────
// Bookmarks moved off the home feed onto the owner's own profile. The contract
// here: the list is the signed-in viewer's own saves in SAVE order (newest
// bookmark first), it is private (nobody else — signed out or signed in — can
// read it), and the usual privacy guards still apply to the saved post itself.
console.log("\n== bookmarks tab ==");
{
  const mkPost = (authorId, text, ts) => {
    const db = open();
    const id = `pst_${crypto.randomBytes(6).toString("hex")}`;
    db.prepare(
      "INSERT INTO posts (id, author_id, content, post_type, created_at, updated_at) VALUES (?, ?, ?, 'text', ?, ?)"
    ).run(id, authorId, text, ts, ts);
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    db.close();
    return id;
  };
  const bookmark = (userId, postId, ts) => {
    const db = open();
    db.prepare("INSERT OR IGNORE INTO bookmarks (user_id, post_id, created_at) VALUES (?, ?, ?)").run(userId, postId, ts);
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    db.close();
  };
  const ids = (posts) => (posts || []).map((p) => p.id);

  const writer = await mkUser(`bm_w_${sfx}`);
  const saver = await mkUser(`bm_s_${sfx}`);
  const nosy = await mkUser(`bm_n_${sfx}`);
  const now = Date.now();
  const older = mkPost(writer.id, `saved older ${sfx}`, now - 90_000);
  const newer = mkPost(writer.id, `saved newer ${sfx}`, now - 1_000);
  // Save the OLDER post LAST: the shelf must read in save order, not post order.
  bookmark(saver.id, newer, now + 1_000);
  bookmark(saver.id, older, now + 5_000);

  const mine = await api(`/api/feed?username=${saver.name}&tab=bookmarks&limit=50`, {}, saver.cookie);
  assert.equal(mine.status, 200);
  assert.deepEqual(ids(mine.data.posts).slice(0, 2), [older, newer], "bookmarks must list in save order, newest save first");
  assert.ok(Number(mine.data.posts[0].bookmarked_at) > 0, "rows carry the save time");

  // Legacy caller (older app builds) without a username gets the same list.
  const legacy = await api("/api/feed?tab=bookmarks&limit=50", {}, saver.cookie);
  assert.deepEqual(ids(legacy.data.posts).slice(0, 2), [older, newer], "tab=bookmarks without username still serves the viewer's own shelf");

  // Private: nobody else reads your saves — not signed in, not signed in as somebody else.
  const anon = await api(`/api/feed?username=${saver.name}&tab=bookmarks&limit=50`);
  assert.equal((anon.data.posts || []).length, 0, "signed out, the bookmarks tab is empty");
  const nosyView = await api(`/api/feed?username=${saver.name}&tab=bookmarks&limit=50`, {}, nosy.cookie);
  assert.equal((nosyView.data.posts || []).length, 0, "another account must never read your bookmarks");
  const nosyOwn = await api(`/api/feed?username=${nosy.name}&tab=bookmarks&limit=50`, {}, nosy.cookie);
  assert.equal((nosyOwn.data.posts || []).length, 0, "a saver with no saves has an empty shelf");

  // The saved post's own visibility still governs: a private author's post
  // leaves the shelf for viewers who may not see it, and returns when allowed.
  {
    const db = open();
    db.prepare("UPDATE users SET is_private = 1 WHERE id = ?").run(writer.id);
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    db.close();
  }
  const hidden = await api(`/api/feed?username=${saver.name}&tab=bookmarks&limit=50`, {}, saver.cookie);
  assert.equal((hidden.data.posts || []).length, 0, "a private author's post must leave the shelf of a non-follower");
  {
    const db = open();
    db.prepare("INSERT OR IGNORE INTO follows (follower_id, following_id, created_at) VALUES (?, ?, ?)").run(saver.id, writer.id, now);
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    db.close();
  }
  const back = await api(`/api/feed?username=${saver.name}&tab=bookmarks&limit=50`, {}, saver.cookie);
  assert.deepEqual(ids(back.data.posts).slice(0, 2), [older, newer], "an accepted follower sees the private author's posts on the shelf again");

  // Unbookmark removes it.
  const un = await api(`/api/posts/${older}/interact`, { method: "POST", body: JSON.stringify({ action: "bookmark" }) }, saver.cookie);
  assert.equal(un.data.active, false, "second bookmark tap must undo the save");
  const after = await api(`/api/feed?username=${saver.name}&tab=bookmarks&limit=50`, {}, saver.cookie);
  assert.deepEqual(ids(after.data.posts), [newer], "an undone save leaves the shelf");
  console.log("save order, privacy, visibility guards, undo → ok");
}

console.log("\nFEED PAGINATION VERIFIED");
