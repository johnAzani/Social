/**
 * Your new post is position #1 in YOUR feed — as a rule, not as a rumour.
 *
 *   > "The new post immediately appears at position #1 in that user's feed.
 *    Other posts follow according to the normal recommendation algorithm.
 *    Refreshing the feed should not make the new post disappear or move down
 *    immediately. Your own feed: your newly published post always appears
 *    first. Your followers' feeds: your post competes for ranking based on
 *    relevance, freshness and their interests. Public profile: your newest
 *    post appears first. I recommend implementing this as a guaranteed feed
 *    rule, not merely giving your post a higher algorithm score."
 *
 * Before this, a brand-new post entered the ranked For You feed with zero
 * signal: no likes, no comments, no shared tags, no velocity history. The
 * score is honest about that — it is exactly what a post nobody has reacted to
 * yet deserves — and the honest score could put your own minutes-old post on
 * page two of your own feed, or let a refresh shuffle it down. Publishing felt
 * like shouting into a room that had already started other conversations.
 *
 * So the feed now carries a guarantee, and the guarantee is personal:
 *
 *   YOUR feed (For You and Following, unscoped, first page): your most recent
 *     post, if it is less than a day old and not under a moderator's flag, is
 *     position #1. Every other row keeps its algorithmic order. Page two and
 *     beyond never repeat it — the keyset cursor walks the same scores as
 *     before, with the pinned row's guaranteed score sitting above the walk.
 *   FOLLOWERS' feeds: untouched. Your post competes there on follow, affinity,
 *     velocity and decay like everybody else's. The guarantee is about the
 *     feeling of publishing, not about reaching audiences you have not earned.
 *   PUBLIC profile (and every scoped chronology — community, hashtag): strict
 *     newest-post-first. It used to be newest-*sort-key*-first, and the sort
 *     key is the repost time when somebody you follow reposted an old post —
 *     so a friend's repost could lift a month-old post above yesterday's on
 *     the author's own profile grid. A chronology a reader navigated to on
 *     purpose now means what it says.
 *
 * The day is the edge that keeps the rule honest. "Your newly published post"
 * is not "your post, forever": pinning a months-old post to the top of your
 * feed would freeze your feed on the last thing you said. Within the day, any
 * number of refreshes keeps it at #1; after the day, the algorithm takes it
 * back and it lives or dies on its merits like everything else.
 *
 * And the quarantine outranks the guarantee: a flagged post is visible to its
 * author in exactly one place — their own profile — so the pin refuses it. A
 * guarantee that could resurrect a quarantined post into the home feed would
 * undo the moderation round that created the quarantine.
 *
 * Layers: (1) live API against a running server, including a bait post with
 * real signal so "position #1" is proven against a feed that has something
 * else it would rather show, and a follower-side control so the guarantee is
 * proven personal; (2) source pins for the gate conditions the live layer can
 * only observe indirectly (cursor pages, scoped feeds, the flag, the day).
 *
 * Run: npm run test:feed-pin   (needs the server on :3000)
 */

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { openTestDb } from "./lib/testdb.mjs";

const BASE = process.env.KORA_BASE || "http://127.0.0.1:3000";
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

const rand = (n = 6) => Math.random().toString(36).slice(2, 2 + n);
const created = { users: [], posts: [], follows: [], likes: [], reposts: [], staff: [] };

function db() {
  return openTestDb();
}

function cleanup() {
  const d = db();
  try {
    for (const [userId, postId] of created.likes) {
      d.prepare("DELETE FROM likes WHERE user_id = ? AND post_id = ?").run(userId, postId);
    }
    for (const [userId, postId] of created.reposts) {
      d.prepare("DELETE FROM reposts WHERE user_id = ? AND post_id = ?").run(userId, postId);
    }
    for (const [follower, following] of created.follows) {
      d.prepare("DELETE FROM follows WHERE follower_id = ? AND following_id = ?").run(follower, following);
    }
    for (const id of created.posts) {
      for (const t of ["comments", "likes", "reposts", "bookmarks", "post_hashtags", "reports", "feed_feedback"]) {
        try {
          d.prepare(`DELETE FROM ${t} WHERE post_id = ?`).run(id);
        } catch {
          /* optional table */
        }
      }
      d.prepare("DELETE FROM posts WHERE id = ?").run(id);
    }
    for (const id of created.staff) d.prepare("DELETE FROM staff_access WHERE user_id = ?").run(id);
    for (const id of created.users) {
      for (const t of ["sessions", "notifications", "likes", "post_seen", "feed_feedback"]) {
        try {
          d.prepare(`DELETE FROM ${t} WHERE user_id = ?`).run(id);
        } catch {
          /* optional table */
        }
      }
      d.prepare("DELETE FROM follows WHERE follower_id = ? OR following_id = ?").run(id, id);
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
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, username, `${username}@example.test`, "x", `${prefix} Tester`, "user", now, now);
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
       VALUES (?, '', ?, '', 'feed-pin fixture', '', ?, ?)`
    ).run(userId, permission, now, now);
    created.staff.push(userId);
  } finally {
    d.close();
  }
}

function makePost(authorId, { createdAt = Date.now(), content = "feed pin fixture" } = {}) {
  const d = db();
  const id = `pst_${rand(9)}`;
  try {
    d.prepare(
      `INSERT INTO posts (id, author_id, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`
    ).run(id, authorId, content, createdAt, createdAt);
    created.posts.push(id);
    return id;
  } finally {
    d.close();
  }
}

function follow(followerId, followingId) {
  const d = db();
  try {
    d.prepare("INSERT INTO follows (follower_id, following_id, created_at) VALUES (?, ?, ?)").run(
      followerId,
      followingId,
      Date.now()
    );
    created.follows.push([followerId, followingId]);
  } finally {
    d.close();
  }
}

function like(userId, postId) {
  const d = db();
  try {
    d.prepare("INSERT INTO likes (user_id, post_id, created_at) VALUES (?, ?, ?)").run(userId, postId, Date.now());
    created.likes.push([userId, postId]);
  } finally {
    d.close();
  }
}

function repost(userId, postId) {
  const d = db();
  try {
    d.prepare("INSERT INTO reposts (user_id, post_id, created_at) VALUES (?, ?, ?)").run(userId, postId, Date.now());
    created.reposts.push([userId, postId]);
  } finally {
    d.close();
  }
}

async function feedIds(cookie, query = "") {
  const res = await api(`/api/feed${query ? `?${query}` : ""}`, {}, cookie);
  const posts = Array.isArray(res.data.posts) ? res.data.posts : [];
  return posts.map((p) => p.id);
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
console.log("\nYour own feed: the new post is #1, and stays #1");

const author = makeUser("fpa");
const follower = makeUser("fpb");
const bait = makeUser("fpc"); // an author with real signal the feed would rather show
const friend = makeUser("fpd"); // follows nobody's rules; reposts an old post
const mod = makeUser("fpm");
grantPermission(mod.id, "reports.act");

follow(author.id, bait.id); // the author follows the bait, so the bait is eligible
follow(follower.id, author.id);
follow(follower.id, bait.id);
follow(author.id, friend.id);

// The bait post: an hour old, liked by several people — exactly the row the
// ranked feed prefers over a zero-signal post published seconds ago.
const baitPost = makePost(bait.id, { createdAt: Date.now() - HOUR, content: `bait ${rand(5)}` });
for (let i = 0; i < 4; i += 1) like(makeUser("fpl").id, baitPost);
like(follower.id, baitPost); // the follower has history with the bait author

// The author publishes NOW, with nothing: no likes, no comments, no tags.
const fresh = makePost(author.id, { content: `fresh ${rand(5)}` });

await check("the author's For You feed puts their minutes-old post at #1", async () => {
  const ids = await feedIds(author.cookie);
  assert.equal(ids[0], fresh, `expected the new post first, got ${(ids[0] || "empty feed")}`);
});
await check("with the post the algorithm would have preferred sitting right behind it", async () => {
  const ids = await feedIds(author.cookie);
  assert.ok(ids.includes(baitPost), "the bait post should still be in the author's feed");
  assert.equal(ids[1], baitPost, "the rest of the page must keep its algorithmic order");
});
await check("refreshing does not move it: a second load, with the post in `seen`, keeps #1", async () => {
  const ids = await feedIds(author.cookie, `seen=${fresh}`);
  assert.equal(ids[0], fresh, "a refresh demoted or lost the new post");
});
await check("and the Following tab honours the same guarantee", async () => {
  const ids = await feedIds(author.cookie, "tab=following");
  assert.equal(ids[0], fresh, "the Following feed did not lead with the new post");
});
await check("even when a friend's repost is newer than the post itself", async () => {
  // A chronological feed sorts a repost by the time it was REPOSTED — that is
  // when the post entered this reader's world. So a friend who reposts a
  // month-old post right now lifts it above everything published since. The
  // author publishes first, the friend reposts a moment later, and the guarantee
  // still puts the author's own newest post on top.
  const newest = makePost(author.id, { content: `just published ${rand(5)}` });
  const old = makePost(friend.id, { createdAt: Date.now() - 30 * DAY, content: `old reposted ${rand(5)}` });
  repost(friend.id, old);
  const ids = await feedIds(author.cookie, "tab=following");
  assert.ok(ids.includes(old), "the friend's repost never reached the Following feed, so this proves nothing");
  assert.equal(ids[0], newest, "a friend's repost outranked the author's own new post");
});
await check("the walk serves the pinned post exactly once", async () => {
  // Small pages, so the walk really does turn over: the pinned row has to be
  // stepped over on every later page, not merely absent from page two. A pin
  // that inflates the score on the first page ONLY leaves the row's natural
  // score below the cursor, and the next page serves it again.
  const seen = new Map();
  let cursor = "";
  for (let page = 1; page <= 6; page += 1) {
    const q = `limit=3${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
    const res = await api(`/api/feed?${q}`, {}, author.cookie);
    assert.equal(res.status, 200, `page ${page} did not return 200`);
    const rows = res.data.posts || [];
    for (const row of rows) {
      assert.ok(!seen.has(row.id), `page ${page} repeated post ${row.id} (first seen on page ${seen.get(row.id)})`);
      seen.set(row.id, page);
    }
    if (!res.data.has_more || !res.data.cursor) break;
    cursor = res.data.cursor;
  }
  // Not `fresh`: the repost check above published a newer post, and the
  // guarantee follows the NEWEST one. Ask the database which row that is rather
  // than hard-coding a fixture name that the earlier checks have overtaken.
  const d = db();
  let pinnedNow;
  try {
    pinnedNow = d
      .prepare(
        "SELECT id FROM posts WHERE author_id = ? AND COALESCE(flagged_at, 0) = 0 ORDER BY created_at DESC LIMIT 1"
      )
      .get(author.id).id;
  } finally {
    d.close();
  }
  assert.equal(seen.get(pinnedNow), 1, "the pinned post must be served on page one and never again");
});

// ─────────────────────────────────────────────────────────────────────────────
console.log("\nFollowers' feeds: the post competes, it is not crowned");

await check("a follower's feed is not forced to lead with the author's new post", async () => {
  const ids = await feedIds(follower.cookie);
  assert.notEqual(ids[0], fresh, "the guarantee leaked into somebody else's feed");
});
await check("but the follower can still reach it through ordinary ranking", async () => {
  const ids = await feedIds(follower.cookie);
  assert.ok(ids.includes(fresh), "the follower follows the author; the post must be eligible");
});

// ─────────────────────────────────────────────────────────────────────────────
console.log("\nPublic profile: newest post first, strictly");

await check("a visitor sees the author's newest post first", async () => {
  // A friend the visitor follows reposts a weeks-old post NOW. Under a
  // repost-lifted sort key that resurrected post would outrank everything the
  // author actually wrote this week; a chronology must not do that.
  follow(follower.id, friend.id);
  const oldProfile = makePost(friend.id, { createdAt: Date.now() - 20 * DAY, content: `profile bait ${rand(5)}` });
  repost(friend.id, oldProfile);
  const ids = await feedIds(follower.cookie, `username=${encodeURIComponent(author.username)}`);
  const newest = ids[0];
  assert.ok(newest, "profile feed was empty");
  // The newest row on the profile must be the most recently CREATED post, even
  // though a friend's repost lifted an older one in the home chronology.
  const d = db();
  try {
    const top = d.prepare("SELECT id, created_at FROM posts WHERE id = ?").get(newest);
    const anyNewer = d
      .prepare("SELECT COUNT(*) AS c FROM posts WHERE author_id = ? AND created_at > ? AND COALESCE(flagged_at, 0) = 0")
      .get(author.id, top.created_at);
    assert.equal(anyNewer.c, 0, `profile led with ${newest} while a newer post exists`);
  } finally {
    d.close();
  }
});
await check("and the author's own profile agrees", async () => {
  const ids = await feedIds(author.cookie, `username=${encodeURIComponent(author.username)}`);
  const d = db();
  try {
    const top = d.prepare("SELECT created_at FROM posts WHERE id = ?").get(ids[0]);
    const anyNewer = d
      .prepare("SELECT COUNT(*) AS c FROM posts WHERE author_id = ? AND created_at > ? AND COALESCE(flagged_at, 0) = 0")
      .get(author.id, top.created_at);
    assert.equal(anyNewer.c, 0, "the author's own profile did not lead with their newest post");
  } finally {
    d.close();
  }
});

// ─────────────────────────────────────────────────────────────────────────────
console.log("\nThe edges: a day, and a flag, both outrank the guarantee");

await check("a post older than the day is not pinned — the algorithm takes it back", async () => {
  const elder = makeUser("fpe");
  follow(elder.id, bait.id);
  const oldPost = makePost(elder.id, { createdAt: Date.now() - 25 * HOUR, content: `elder ${rand(5)}` });
  const ids = await feedIds(elder.cookie);
  assert.notEqual(ids[0], oldPost, "a 25-hour-old post was still pinned to #1");
  assert.equal(ids[0], baitPost, "without the pin the ranked order should stand");
});

await check("and a flagged post is never pinned: the quarantine outranks the guarantee", async () => {
  const flag = await api(
    "/api/admin",
    { method: "POST", body: { action: "flag_content", target_type: "post", target_id: fresh, reason: "pin quarantine" } },
    mod.cookie
  );
  assert.equal(flag.status, 200);
  const ids = await feedIds(author.cookie);
  assert.notEqual(ids[0], fresh, "a flagged post was pinned to the top of the home feed");
  assert.ok(!ids.includes(fresh), "a flagged post appeared in the home feed at all");
});

// ─────────────────────────────────────────────────────────────────────────────
console.log("\nThe wiring: a rule with gates, not a bonus with hopes");

const feedSrc = readIf("../src/app/api/feed/route.ts");

await check("the guarantee is a rule in the query, not a nudge to the score terms", () => {
  assert.match(feedSrc, /OWN_FEED_PIN_MS|PIN_MS/, "the window must be a named constant");
  assert.match(feedSrc, /THEN 1000/, "the ranked feed must make the pin unreachable by any other score");
  assert.match(feedSrc, /CASE WHEN p\.id = \? THEN 1 ELSE 0 END/, "the chronological home tabs need the same guarantee");
});
await check("and it is gated on exactly the conditions the promise names", () => {
  assert.match(
    feedSrc,
    /CASE WHEN q1\.id = \? THEN 1000\.0 ELSE 0\.0 END/,
    "the pin must live inside the scored SELECT, so the cursor compares the pinned score and steps over the row"
  );
  assert.match(feedSrc, /scopedTimeline/, "a profile, community or hashtag chronology is not your feed");
  assert.match(feedSrc, /flagged_at, 0\) = 0/, "the pin must refuse a quarantined post");
  assert.match(feedSrc, /author_id = \?/, "and it must only ever pin the viewer's OWN post");
});
await check("scoped chronologies sort by creation, so newest-first means newest", () => {
  const at = feedSrc.indexOf("const sortKey");
  assert.ok(at >= 0, "sortKey not found");
  const block = feedSrc.slice(at, at + 700);
  assert.match(block, /p\.created_at/, "the scoped sort key is not plain creation time");
});

cleanup();

console.log(`\n  ${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
console.log("FEED PIN CONTRACT VERIFIED");
