/**
 * A brand-new creator gets a first audience — as a reserved slot, not a rumour.
 *
 *   > "New creator discovery must give small creators genuine reach: initial
 *    distribution, underexposed discovery, performance-based expansion,
 *    small-sample evaluation, exploration, exposure fairness. Follower count and
 *    historical popularity must not permanently determine reach."
 *
 * Before r191 the ranked For You feed had NO organic discovery mechanism at all.
 * Candidate retrieval was one query over the follow graph plus the last thirty
 * days, and the score rewarded exactly three things a newcomer does not have:
 * being followed, being interacted with, and having velocity. `scripts/
 * feed-bench.mjs` measured the consequence on a 6,000-post network: a creator
 * with zero followers and one fresh post was NOT FOUND in 150 served rows, and
 * 96.7% of everything served came from the 120 authors the reader already
 * followed. "For You" was a Following tab with extra latency.
 *
 * The first attempt fixed it with a score term — +2.5 for an underexposed
 * creator's fresh post — and the benchmark measured that failing too. The reason
 * is worth keeping, because it is the reason this suite exists in this shape:
 * the score distribution is compressed to 0.35 points across 175 ranks (25th
 * candidate 109.08, 200th 108.73), so a newcomer scoring ~105.2 needs about +3.6
 * to reach page six — and 586 candidates in that pool are discovery-eligible, so
 * any subsidy big enough to lift ONE of them into view lifts all 586 above the
 * entire follow graph at once. A score subsidy cannot deliver *bounded*
 * discovery: too small and the newcomer is invisible, large enough and relevance
 * is destroyed, with no setting in between.
 *
 * So discovery is a RESERVED BUDGET: a second bounded retrieval, reusing the
 * candidate query's FROM/WHERE verbatim, whose rows are guaranteed a fixed share
 * of the page. Least-exposed creator first, so the budget is exposure fairness
 * with a denominator rather than a lottery. The cost to relevance is exactly the
 * budget and nothing more, and the newcomer is found on page one.
 *
 * What this suite pins:
 *   1. reach     — a zero-follower creator's first post IS served, labelled, and
 *                  the label tells the truth about why it is there
 *   2. bounds    — the budget is capped, one voice per creator, and it never
 *                  takes slot 0 or 1 (the own-post guarantee and the two
 *                  strongest relevance candidates are not for sale or for charity)
 *   3. safety    — private, flagged, suspended, blocked and "see less" content
 *                  cannot arrive through the discovery source, because that
 *                  source inherits the eligibility WHERE instead of restating it
 *   4. audience  — discovery is for people new to YOU: never your own post, never
 *                  somebody you follow, never something you were already shown
 *   5. money     — a paid boost and a house ad cannot buy an organic slot
 *   6. paging    — discovery rows carry no score, so the keyset cursor is not
 *                  dragged backwards, and a walk does not repeat rows
 *   7. quality   — engagement rate is a RATE: it needs a measured denominator,
 *                  and an unmeasured post sits on the neutral prior instead of
 *                  scoring its raw engagement a fourth time
 *
 * Layers: (1) live API against a running server on :3000; (2) direct DB reads for
 * the reach snapshots, which are written off the request path; (3) source pins for
 * the guarantees a black-box response can only observe indirectly.
 *
 * Run: npm run test:feed-discovery   (needs the server on :3000)
 */

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { openTestDb } from "./lib/testdb.mjs";

const BASE = process.env.KORA_BASE || "http://127.0.0.1:3000";
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const LIMIT = 25;
/** Must match DISCOVERY_SHARE in src/app/api/feed/route.ts. */
const BUDGET = Math.round(LIMIT * 0.2);

const rand = (n = 6) => Math.random().toString(36).slice(2, 2 + n);
const created = { users: [], posts: [], follows: [], likes: [], views: [], feedback: [], blocks: [], reach: [], staff: [] };

function db() {
  return openTestDb();
}

function cleanup() {
  const d = db();
  try {
    for (const [userId, postId] of created.likes) {
      d.prepare("DELETE FROM likes WHERE user_id = ? AND post_id = ?").run(userId, postId);
    }
    for (const [userId, postId] of created.views) {
      d.prepare("DELETE FROM post_views WHERE user_id = ? AND post_id = ?").run(userId, postId);
    }
    for (const [userId, postId] of created.feedback) {
      d.prepare("DELETE FROM feed_feedback WHERE user_id = ? AND post_id = ?").run(userId, postId);
    }
    for (const [blocker, blocked] of created.blocks) {
      d.prepare("DELETE FROM blocked_users WHERE blocker_id = ? AND blocked_id = ?").run(blocker, blocked);
    }
    for (const [follower, following] of created.follows) {
      d.prepare("DELETE FROM follows WHERE follower_id = ? AND following_id = ?").run(follower, following);
    }
    for (const postId of created.reach) {
      d.prepare("DELETE FROM post_reach WHERE post_id = ?").run(postId);
    }
    for (const id of created.posts) {
      for (const t of ["comments", "likes", "reposts", "bookmarks", "post_hashtags", "reports", "feed_feedback", "post_views", "post_reach"]) {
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
      for (const t of ["sessions", "notifications", "likes", "feed_feedback", "creator_reach"]) {
        try {
          d.prepare(`DELETE FROM ${t} WHERE user_id = ?`).run(id);
        } catch {
          /* optional table */
        }
      }
      try {
        d.prepare("DELETE FROM creator_reach WHERE author_id = ?").run(id);
      } catch {
        /* optional table */
      }
      d.prepare("DELETE FROM follows WHERE follower_id = ? OR following_id = ?").run(id, id);
      d.prepare("DELETE FROM blocked_users WHERE blocker_id = ? OR blocked_id = ?").run(id, id);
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

function makeUser(prefix, { isPrivate = 0, isSuspended = 0 } = {}) {
  const d = db();
  const now = Date.now();
  const id = `usr_${prefix}_${rand()}`;
  const username = `${prefix}_${String(Math.floor(Math.random() * 1e6)).padStart(6, "0")}`;
  try {
    d.prepare(
      `INSERT INTO users (id, username, email, password_hash, display_name, role, is_private, is_suspended, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'user', ?, ?, ?, ?)`
    ).run(id, username, `${username}@example.test`, "x", `${prefix} Tester`, isPrivate, isSuspended, now, now);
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

/**
 * A post with exactly the properties a check needs. Every flag here corresponds
 * to an eligibility rule the discovery source must inherit rather than restate.
 */
function makePost(authorId, opts = {}) {
  const {
    createdAt = Date.now(),
    content = "discovery fixture",
    flaggedAt = 0,
    boostedUntil = 0,
    boostTier = "",
    isAd = 0,
    adCampaignId = null,
    id = `pst_fd_${rand(9)}`,
  } = opts;
  const d = db();
  try {
    d.prepare(
      `INSERT INTO posts (id, author_id, content, post_type, created_at, updated_at, flagged_at,
                          boosted_until, boost_tier, is_ad, ad_campaign_id)
       VALUES (?, ?, ?, 'text', ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, authorId, content, createdAt, createdAt, flaggedAt, boostedUntil, boostTier, isAd, adCampaignId);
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

function block(blockerId, blockedId) {
  const d = db();
  try {
    d.prepare("INSERT INTO blocked_users (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)").run(
      blockerId,
      blockedId,
      Date.now()
    );
    created.blocks.push([blockerId, blockedId]);
  } finally {
    d.close();
  }
}

/** An impression the server recorded: what the discovery source treats as "shown". */
function recordView(userId, postId, at = Date.now()) {
  const d = db();
  try {
    d.prepare(
      `INSERT INTO post_views (post_id, user_id, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(post_id, user_id) DO UPDATE SET last_seen_at = excluded.last_seen_at`
    ).run(postId, userId, at, at);
    created.views.push([userId, postId]);
  } finally {
    d.close();
  }
}

/**
 * A reach snapshot for the CURRENT hour bucket. That choice is the point: the
 * hourly sweep refuses to overwrite the bucket it already wrote
 * (`WHERE post_reach.hour_bucket < excluded.hour_bucket`) and only deletes rows
 * from older buckets, so a fixture stamped with this hour is stable no matter
 * whether the sweep happens to run mid-suite. Anything else would make these
 * checks flaky in a way that looks like a ranking bug.
 */
function setReach(postId, impressions) {
  const d = db();
  const bucket = Math.floor(Date.now() / HOUR) * HOUR;
  try {
    d.prepare(
      `INSERT INTO post_reach (post_id, impressions, hour_bucket) VALUES (?, ?, ?)
       ON CONFLICT(post_id) DO UPDATE SET impressions = excluded.impressions, hour_bucket = excluded.hour_bucket`
    ).run(postId, impressions, bucket);
    created.reach.push(postId);
  } finally {
    d.close();
  }
}

async function feedRows(cookie, query = "") {
  const res = await api(`/api/feed?${query || `tab=foryou&limit=${LIMIT}`}`, {}, cookie);
  assert.equal(res.status, 200, `feed must return 200, got ${res.status}`);
  const posts = Array.isArray(res.data.posts) ? res.data.posts : [];
  return { rows: posts, cursor: res.data.cursor, has_more: res.data.has_more };
}

const discoveryRows = (rows) => rows.filter((r) => Number(r.discovery || 0) === 1);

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

const viewer = makeUser("fda");
const followed = makeUser("fdc");
follow(viewer.id, followed.id);

/**
 * A busy follow graph, because without one this suite proves nothing.
 *
 * On an empty database every post is already inside the organic window, so the
 * newcomer arrives through the MAIN retrieval and there is nothing left to
 * reserve — the first version of this suite passed its safety checks and failed
 * its reach checks for exactly that reason, which is the most dangerous kind of
 * green: the feature looked broken and the fixtures were at fault.
 *
 * Thirty followed authors with fresh, lightly-engaged posts score about 105.7
 * against a stranger's fresh post at about 102.7, so they fill the 25-row organic
 * page and push the newcomer out of it. That is the real shape of the problem the
 * benchmark measured on 6,000 posts: the newcomer is not missing because the feed
 * is small, it is missing because the follow graph outranks it. One connection for
 * the whole graph, because 90 separate opens would dominate the runtime.
 */
function seedBusyFollowGraph(n = 30) {
  const d = db();
  const now = Date.now();
  try {
    for (let i = 0; i < n; i += 1) {
      const uid = `usr_fds_${rand()}${i}`;
      const username = `fds_${String(Math.floor(Math.random() * 1e6)).padStart(6, "0")}`;
      d.prepare(
        `INSERT INTO users (id, username, email, password_hash, display_name, role, created_at, updated_at)
         VALUES (?, ?, ?, 'x', 'Busy Followee', 'user', ?, ?)`
      ).run(uid, username, `${username}@example.test`, now - 100 * DAY, now);
      d.prepare("INSERT INTO follows (follower_id, following_id, created_at) VALUES (?, ?, ?)").run(viewer.id, uid, now);
      created.users.push(uid);
      created.follows.push([viewer.id, uid]);
      const pid = `pst_fds_${rand()}${i}`;
      d.prepare("INSERT INTO posts (id, author_id, content, post_type, created_at, updated_at) VALUES (?, ?, ?, 'text', ?, ?)")
        .run(pid, uid, `followed author chatter ${i} ${rand(5)}`, now - HOUR - i * 60000, now - HOUR);
      created.posts.push(pid);
      const lid = `usr_fdsl_${rand()}${i}`;
      d.prepare(
        `INSERT INTO users (id, username, email, password_hash, display_name, role, created_at, updated_at)
         VALUES (?, ?, ?, 'x', 'Busy Liker', 'user', ?, ?)`
      ).run(lid, `fdsl_${String(Math.floor(Math.random() * 1e6)).padStart(6, "0")}`, `fdsl${i}@example.test`, now, now);
      created.users.push(lid);
      d.prepare("INSERT INTO likes (user_id, post_id, created_at) VALUES (?, ?, ?)").run(lid, pid, now - HOUR);
      created.likes.push([lid, pid]);
    }
  } finally {
    d.close();
  }
}
seedBusyFollowGraph();

// ─────────────────────────────────────────────────────────────────────────────
console.log("\nReach: a creator nobody has heard of gets a first audience");

const newbie = makeUser("fdb");
// Created last, so it is the newest discovery-eligible post in the pool: the
// budget is ordered least-exposed first and then newest first, which is what
// makes this deterministic instead of a race against fixture litter.
const newbiePost = makePost(newbie.id, { content: `first post from a brand new creator ${rand(5)}` });

let page1 = await feedRows(viewer.cookie);

await check("a zero-follower creator's first post is served on page one", () => {
  const hit = page1.rows.find((r) => r.id === newbiePost);
  assert.ok(hit, `the newcomer's post was not served at all in ${page1.rows.length} rows`);
  assert.equal(Number(hit.discovery || 0), 1, "it must arrive as a reserved discovery slot, not by luck");
});

await check("and the feed says out loud why it is there", () => {
  const hit = page1.rows.find((r) => r.id === newbiePost);
  assert.ok(hit, "the newcomer's post was not served");
  assert.match(String(hit.why || ""), /first audience/i, `the chip must disclose the slot, got "${hit.why}"`);
  assert.match(String(hit.why || ""), new RegExp(newbie.username), "and it must name the creator it is for");
});

await check("the newcomer's post is a complete row, not a half-described one", () => {
  const hit = page1.rows.find((r) => r.id === newbiePost);
  assert.ok(hit, "the newcomer's post was not served");
  // Both retrievals run their rows through ONE enrichment path, so a post cannot
  // reach the client missing its counts or its author depending on which source
  // found it. This is the assertion that would catch a second, cheaper hydrate.
  for (const field of ["author_username", "author_name", "like_count", "comment_count", "repost_count", "created_at"]) {
    assert.ok(hit[field] !== undefined, `a discovery row must carry ${field} like any other row`);
  }
  assert.equal(hit.author_username, newbie.username, "and it must be the right author");
});

// ─────────────────────────────────────────────────────────────────────────────
console.log("\nBounds: the budget is a budget");

await check(`at most ${BUDGET} reserved slots on a ${LIMIT}-row page`, () => {
  const disc = discoveryRows(page1.rows);
  assert.ok(disc.length > 0, "no discovery rows were served at all");
  assert.ok(
    disc.length <= BUDGET,
    `${disc.length} discovery rows exceeds the reserved budget of ${BUDGET} — exploration must be bounded`
  );
});

await check("slot 0 and slot 1 are never given away", () => {
  // Slot 0 belongs to the own-post guarantee and slot 1 to the strongest
  // relevance candidate. A fairness feature that spends the top of the page is
  // not being fair to the reader.
  for (const i of [0, 1]) {
    const row = page1.rows[i];
    assert.ok(row, `page must have a row at index ${i}`);
    assert.notEqual(Number(row.discovery || 0), 1, `index ${i} must not be a discovery slot`);
  }
});

await check("the own-post guarantee still leads the page", async () => {
  // Discovery blends into the page after the re-rank has already put the pinned
  // row on top, so the two features have to coexist rather than compete. A FRESH
  // newcomer is created for this check because the first one has already spent
  // its slot — see the rotation check below, which is the behaviour that makes
  // reusing it here a false failure rather than a real one.
  const late = makeUser("fdt");
  const latePost = makePost(late.id, { content: `another brand new creator ${rand(5)}` });
  const mine = makePost(viewer.id, { content: `my own brand new post ${rand(5)}` });
  const { rows } = await feedRows(viewer.cookie);
  assert.equal(rows[0].id, mine, "your own new post must still be position #1");
  const disc = discoveryRows(rows);
  assert.ok(disc.length > 0, "discovery must still run on a page that has a pinned post");
  assert.ok(!disc.some((r) => r.id === mine), "and your own post is not discovery material");
  assert.ok(
    rows.findIndex((r) => r.id === latePost) >= 2,
    "a discovery slot must never displace the pinned post or the top relevance candidate"
  );
});

await check("a creator who got their first audience does not immediately get another", async () => {
  // The budget is self-limiting, and this is the mechanism: injecting a row
  // records the impression, the discovery source refuses anything this reader has
  // an impression of, and reach accrues into `creator_reach` until the creator
  // climbs out of the underexposed pool entirely. Expansion on evidence instead of
  // a permanent subsidy — without it the same five newcomers would hold the five
  // slots forever and "fairness" would be a queue that never moves.
  const { rows } = await feedRows(viewer.cookie);
  const again = rows.find((r) => r.id === newbiePost);
  assert.ok(
    !again || Number(again.discovery || 0) !== 1,
    "the same post took a second discovery slot from the same reader — the budget is not rotating"
  );
  const d = db();
  try {
    const seen = d
      .prepare("SELECT COUNT(*) AS c FROM post_views WHERE post_id = ? AND user_id = ?")
      .get(newbiePost, viewer.id);
    assert.equal(seen.c, 1, "serving a discovery row must record the impression that makes rotation possible");
  } finally {
    d.close();
  }
});

await check("one voice per creator inside the budget", async () => {
  const twin = makeUser("fdk");
  makePost(twin.id, { content: `twin creator first post ${rand(5)}` });
  const twinPost2 = makePost(twin.id, { content: `twin creator second post ${rand(5)}` });
  const { rows } = await feedRows(viewer.cookie);
  const fromTwin = rows.filter((r) => r.author_id === twin.id && Number(r.discovery || 0) === 1);
  assert.ok(
    fromTwin.length <= 1,
    `one creator took ${fromTwin.length} discovery slots (${fromTwin.map((r) => r.id).join(", ")} including ${twinPost2}) — ` +
      "the budget exists to widen the feed, so spending two slots on one voice buys reach without buying diversity"
  );
});

// ─────────────────────────────────────────────────────────────────────────────
console.log("\nSafety: the discovery source inherits eligibility, it does not restate it");

// Each of these is the newest post in the pool at the moment it is created, so
// each one WOULD take a discovery slot if its eligibility rule were not inherited
// from the candidate query's WHERE. That is what makes these real tests rather
// than assertions about rows that were never eligible anyway.
async function assertNeverServed(label, build) {
  await check(label, async () => {
    const postId = build();
    const { rows } = await feedRows(viewer.cookie);
    assert.ok(
      !rows.some((r) => r.id === postId),
      `${label}: the post was served anyway — the discovery source bypassed an eligibility rule`
    );
  });
}

await assertNeverServed("a private account's post never arrives through discovery", () => {
  const priv = makeUser("fdd", { isPrivate: 1 });
  return makePost(priv.id, { content: `private newcomer post ${rand(5)}` });
});

await assertNeverServed("a moderator's quarantine outranks the discovery budget", () => {
  const flaggedAuthor = makeUser("fde");
  return makePost(flaggedAuthor.id, {
    content: `flagged newcomer post ${rand(5)}`,
    flaggedAt: Date.now(),
  });
});

await assertNeverServed("a suspended author's post never arrives through discovery", () => {
  const sus = makeUser("fdf", { isSuspended: 1 });
  return makePost(sus.id, { content: `suspended newcomer post ${rand(5)}` });
});

await assertNeverServed("an author you blocked never arrives through discovery", () => {
  const blockedAuthor = makeUser("fdg");
  block(viewer.id, blockedAuthor.id);
  return makePost(blockedAuthor.id, { content: `blocked newcomer post ${rand(5)}` });
});

await assertNeverServed("a post you asked to see less of never arrives through discovery", async () => {
  const rejected = makeUser("fdj");
  const postId = makePost(rejected.id, { content: `rejected newcomer post ${rand(5)}` });
  const fb = await api("/api/feed/feedback", { method: "POST", body: { post_id: postId } }, viewer.cookie);
  // 201 on a first marking, 200 when the reader has already marked this post.
  assert.ok([200, 201].includes(fb.status), `negative feedback must be accepted, got ${fb.status}`);
  created.feedback.push([viewer.id, postId]);
  return postId;
});

// ─────────────────────────────────────────────────────────────────────────────
console.log("\nAudience: discovery is for people new to YOU");

await check("somebody you already follow is affinity, not discovery", async () => {
  const followedPost = makePost(followed.id, { content: `a followee's fresh post ${rand(5)}` });
  const { rows } = await feedRows(viewer.cookie);
  const row = rows.find((r) => r.id === followedPost);
  if (row) {
    assert.notEqual(Number(row.discovery || 0), 1, "a followed author's post must not occupy a discovery slot");
  }
});

await check("something you were already shown is not shown to you again as discovery", async () => {
  const shown = makeUser("fdl");
  const shownPost = makePost(shown.id, { content: `already shown to this reader ${rand(5)}` });
  recordView(viewer.id, shownPost);
  const { rows } = await feedRows(viewer.cookie);
  const row = rows.find((r) => r.id === shownPost);
  if (row) {
    assert.notEqual(
      Number(row.discovery || 0),
      1,
      "a post with a recorded impression for this reader is not a first audience"
    );
  }
});

// ─────────────────────────────────────────────────────────────────────────────
console.log("\nMoney: paid placement cannot buy the organic budget");

await check("a paid boost does not buy an organic discovery slot", async () => {
  const payer = makeUser("fdh");
  const boosted = makePost(payer.id, {
    content: `boosted newcomer post ${rand(5)}`,
    boostedUntil: Date.now() + 3 * DAY,
    boostTier: "72h",
  });
  const { rows } = await feedRows(viewer.cookie);
  const row = rows.find((r) => r.id === boosted);
  assert.ok(
    !row || Number(row.discovery || 0) !== 1,
    "a boosted post took an organic discovery slot — the budget for creators who cannot pay became something money can buy"
  );
});

await check("a house ad does not buy an organic discovery slot", async () => {
  const advertiser = makeUser("fdi");
  const ad = makePost(advertiser.id, {
    content: `house ad newcomer post ${rand(5)}`,
    isAd: 1,
    adCampaignId: `camp_fd_${rand(6)}`,
  });
  const { rows } = await feedRows(viewer.cookie);
  const row = rows.find((r) => r.id === ad);
  assert.ok(!row || Number(row.discovery || 0) !== 1, "an ad post took an organic discovery slot");
});

await check("and a boost that DOES buy placement is labelled as bought", async () => {
  // `boosted_until` has exactly one reader in the whole product: the Trending
  // scorer. Deleting it would leave people paying for nothing, so the purchase
  // keeps working and becomes disclosed instead — which is also what keeps
  // sponsored and organic ranking separate.
  const promoter = makeUser("fdm");
  const rival = makeUser("fdn");
  const promotedPost = makePost(promoter.id, {
    content: `promoted in trending ${rand(5)}`,
    createdAt: Date.now() - HOUR,
    boostedUntil: Date.now() + 3 * DAY,
    boostTier: "72h",
  });
  const organicPost = makePost(rival.id, {
    content: `ordinary in trending ${rand(5)}`,
    createdAt: Date.now() - HOUR,
  });
  const res = await api(`/api/feed?tab=trending&limit=${LIMIT}`, {}, viewer.cookie);
  assert.equal(res.status, 200, "trending must return 200");
  const rows = Array.isArray(res.data.posts) ? res.data.posts : [];
  const p = rows.find((r) => r.id === promotedPost);
  const o = rows.find((r) => r.id === organicPost);
  if (p) assert.equal(Number(p.promoted || 0), 1, "a live boost must be disclosed to the reader it is aimed at");
  if (o) assert.notEqual(Number(o.promoted || 0), 1, "an unboosted post must not wear the label");
});

// ─────────────────────────────────────────────────────────────────────────────
console.log("\nPaging: a fairness feature does not get to spend pagination reliability");

await check("discovery rows carry no score, so the keyset cursor stays honest", () => {
  const disc = discoveryRows(page1.rows);
  assert.ok(disc.length > 0, "expected discovery rows on page one");
  for (const row of disc) {
    assert.ok(
      typeof row.score !== "number",
      `discovery row ${row.id} carries score ${row.score} — a low-scoring row inside the cursor's page would drag the walk backwards and re-serve a page the reader already read`
    );
  }
  const cursorScore = Number(String(page1.cursor || "").split("|")[0]);
  assert.ok(Number.isFinite(cursorScore) && cursorScore > 0, `cursor must stay score-shaped, got ${page1.cursor}`);
});

await check("the cursor describes the ranked window, not the blended page", () => {
  // `cursorFor` takes the lowest-scoring row on the page. With discovery rows
  // scoreless, the cursor must equal the lowest score among the RANKED rows.
  const scored = page1.rows.filter((r) => typeof r.score === "number");
  assert.ok(scored.length > 0, "the page must still carry ranked rows");
  const lowest = scored.reduce((min, r) => (Number(r.score) < Number(min.score) ? r : min), scored[0]);
  const cursorScore = Number(String(page1.cursor || "").split("|")[0]);
  assert.ok(
    Math.abs(cursorScore - Number(lowest.score)) < 0.001,
    `cursor ${page1.cursor} must point at the lowest ranked score ${lowest.score}`
  );
});

await check("walking pages with the reader's seen list repeats nothing", async () => {
  const seen = [];
  const ids = [];
  let cursor = "";
  for (let page = 0; page < 4; page += 1) {
    const query = `tab=foryou&limit=${LIMIT}&seen=${encodeURIComponent(seen.slice(-100).join(","))}${
      cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""
    }`;
    const { rows, cursor: next, has_more } = await feedRows(viewer.cookie, query);
    if (rows.length === 0) break;
    for (const r of rows) {
      assert.ok(!ids.includes(r.id), `row ${r.id} was served twice during the walk (page ${page + 1})`);
      ids.push(r.id);
      seen.push(r.id);
    }
    if (!has_more || !next) break;
    cursor = next;
  }
  assert.ok(ids.length > LIMIT, `the walk must cover more than one page, got ${ids.length} rows`);
});

// ─────────────────────────────────────────────────────────────────────────────
console.log("\nQuality: engagement rate is a rate, so it needs a denominator");

await check("with measured reach, quality is the measured rate", async () => {
  const author = makeUser("fdo");
  follow(viewer.id, author.id);
  const post = makePost(author.id, { content: `a post whose reach has been measured ${rand(5)}`, createdAt: Date.now() - 2 * HOUR });
  for (let i = 0; i < 20; i += 1) like(makeUser("fdp").id, post);
  setReach(post, 100);
  const { rows } = await feedRows(viewer.cookie);
  const row = rows.find((r) => r.id === post);
  assert.ok(row, "the measured post must be served");
  // MIN(6, 12 * (20 likes + 40 * 0.06) / (100 + 40)) = 12 * 22.4 / 140 = 1.92
  assert.ok(
    Math.abs(Number(row.c_qual) - 1.92) < 0.02,
    `20 engagements over 100 measured impressions must score as a rate, got c_qual=${row.c_qual} (expected ≈1.92)`
  );
});

await check("without measured reach, quality is the neutral prior and not raw engagement", async () => {
  const author = makeUser("fdq");
  follow(viewer.id, author.id);
  const post = makePost(author.id, { content: `a post whose reach is unknown ${rand(5)}`, createdAt: Date.now() - 2 * HOUR });
  for (let i = 0; i < 20; i += 1) like(makeUser("fdr").id, post);
  const { rows } = await feedRows(viewer.cookie);
  const row = rows.find((r) => r.id === post);
  assert.ok(row, "the unmeasured post must be served");
  // Same twenty likes, no denominator: 12 * 0.06 = 0.72, identical to a post with
  // no engagement at all. Anything higher means raw engagement is leaking through
  // the Beta prior and being credited a fourth time (c_interact, c_tag and c_vel
  // already credit it) — popularity wearing a rate's clothes.
  assert.ok(
    Math.abs(Number(row.c_qual) - 0.72) < 0.02,
    `an unmeasured post must sit on the neutral prior, got c_qual=${row.c_qual} (expected 0.72)`
  );
});

// ─────────────────────────────────────────────────────────────────────────────
console.log("\nThe wiring: gates in the source, not hopes in the response");

const feedSrc = readIf("../src/app/api/feed/route.ts");
const reachSrc = readIf("../src/lib/feed-reach.ts");
const adsSrc = readIf("../src/components/Ads.tsx");
const appSrc = readIf("../src/components/ElskuApp.tsx");

await check("discovery reuses the candidate query's eligibility instead of restating it", () => {
  // A second source with its own copy of the privacy and moderation rules would
  // be a second way to leak a private or flagged post into a feed.
  assert.match(feedSrc, /const fromWhere = /, "the FROM/WHERE must be factored out so both sources share it");
  assert.match(feedSrc, /\$\{selectHead\}\s*\n\s*\$\{fromWhere\}/, "the discovery retrieval must reuse fromWhere verbatim");
});

await check("the budget is a named share, and its slots start below the top of the page", () => {
  assert.match(feedSrc, /const DISCOVERY_SHARE = /, "the budget must be a named constant, not a magic number");
  assert.match(feedSrc, /const DISCOVERY_FIRST_SLOT = ([2-9]|\d\d)/, "slot 0 and 1 must be reserved for relevance and the own-post guarantee");
});

await check("sponsored and boosted posts are excluded from the organic budget in SQL", () => {
  assert.match(feedSrc, /COALESCE\(p\.is_ad, 0\) = 0/, "house ads must be excluded in the query, not filtered afterwards");
  assert.match(feedSrc, /COALESCE\(p\.boosted_until, 0\) < \?/, "an active paid boost must be excluded in the query");
});

await check("the reach snapshots are hour-locked, so the cursor cannot drift mid-walk", () => {
  assert.match(reachSrc, /hour_bucket < excluded\.hour_bucket/, "a sweep must refuse to overwrite the hour it already wrote");
  assert.match(reachSrc, /DELETE FROM post_reach WHERE hour_bucket < \?/, "and must drop rows its window no longer covers");
  assert.match(feedSrc, /void kickReachRefresh\(\)/, "the request path must kick the sweep WITHOUT awaiting it — no reader waits on housekeeping");
});

await check("the unattended cron runs the same sweep, so there is no second implementation", () => {
  const cronSrc = readIf("../src/app/api/cron/settle-payments/route.ts");
  assert.match(cronSrc, /refreshReachSnapshots\(\)/, "a quiet hour must not leave the ranking judging rate on stale reach");
});

await check("a paid boost is disclosed where it is honoured", () => {
  assert.match(adsSrc, /export function PromotedPostStrip/, "the label must exist as its own component");
  assert.match(appSrc, /post\.promoted/, "and the feed must render it");
  assert.match(feedSrc, /row\.promoted = 1/, "the server must mark the rows the boost actually bought");
});

console.log(`\n  ${passed} passed, ${failed} failed\n`);
if (failed > 0) {
  console.error("FEED DISCOVERY CONTRACT BROKEN");
  process.exit(1);
}
console.log("FEED DISCOVERY CONTRACT VERIFIED");
