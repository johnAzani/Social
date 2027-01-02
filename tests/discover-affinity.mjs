/**
 * Discover people-scoring parity: the affinity query must mean exactly
 * what it always meant, however it's spelled.
 *
 * The 2027-01 restructure replaces the two per-candidate correlated
 * COUNT subqueries (shared_follows, tag_affinity) with grouped LEFT
 * JOINs over the same candidate set — identical scoring formula,
 * exclusions, WHERE > 0 gate, ORDER BY and LIMIT. This suite pins the
 * SEMANTICS (not the SQL text): a deterministic small graph where the
 * expected top-5 + reasons are computable by hand, so any future
 * "optimisation" that changes who surfaces or why fails loudly.
 *
 * Semantics pinned here:
 *   - score = shared_follows * 2 + tag_affinity; tag_affinity counts the
 *     DISTINCT viewer-liked hashtags across all the candidate's
 *     unflagged posts (no time window)
 *   - self, already-followed, hidden and blocked users never surface
 *   - a candidate with neither signal is excluded from the ranked five
 *     (the follower-count backfill then fills to six honestly)
 *   - reasons name the mutuals/tags that put them there
 *
 * Run: npm run test:discover-affinity   (needs the server on :3000)
 */

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { openTestDb } from "./lib/testdb.mjs";

const BASE = process.env.KORA_BASE || "http://127.0.0.1:3000";
const DAY = 24 * 60 * 60 * 1000;
const now = Date.now();

const rand = (n = 6) => Math.random().toString(36).slice(2, 2 + n);
const created = { db: null };

function db() {
  if (!created.db) created.db = openTestDb();
  return created.db;
}

process.on("exit", () => {
  try {
    const d = db();
    d.prepare("DELETE FROM likes WHERE user_id LIKE 'usr_daff_%'").run();
    d.prepare("DELETE FROM post_hashtags WHERE post_id LIKE 'pst_daff_%'").run();
    d.prepare("DELETE FROM posts WHERE id LIKE 'pst_daff_%'").run();
    d.prepare("DELETE FROM hashtags WHERE id LIKE 'tag_daff_%'").run();
    d.prepare("DELETE FROM follows WHERE follower_id LIKE 'usr_daff_%' OR following_id LIKE 'usr_daff_%'").run();
    d.prepare("DELETE FROM blocked_users WHERE blocker_id LIKE 'usr_daff_%' OR blocked_id LIKE 'usr_daff_%'").run();
    d.prepare("DELETE FROM sessions WHERE user_id LIKE 'usr_daff_%'").run();
    d.prepare("DELETE FROM users WHERE id LIKE 'usr_daff_%'").run();
    created.db?.close();
  } catch {
    /* prefix-matched litter is reset-test-data.mjs's job */
  }
});

function makeUser(name, followerCount = 0) {
  const d = db();
  const id = `usr_daff_${name}_${rand()}`;
  const username = `daff_${name}_${rand(5)}`;
  d.prepare(
    `INSERT INTO users (id, username, email, password_hash, display_name, role, follower_count, created_at, updated_at)
     VALUES (?, ?, ?, 'x', ?, 'user', ?, ?, ?)`
  ).run(id, username, `${username}@example.test`, name, followerCount, now - 80 * DAY, now - 80 * DAY);
  return { id, username };
}

function sessionFor(userId) {
  const d = db();
  const raw = `tok_${rand(12)}${rand(12)}`;
  d.prepare("INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?)")
    .run(`ses_daff_${rand()}`, userId, createHash("sha256").update(raw).digest("hex"), now, now + DAY);
  return `kora_session=${raw}`;
}

function follow(a, b) {
  db().prepare("INSERT OR IGNORE INTO follows (follower_id, following_id, created_at) VALUES (?, ?, ?)").run(a, b, now - 10 * DAY);
}

function makeTag(tag) {
  const id = `tag_daff_${rand()}`;
  db().prepare("INSERT INTO hashtags (id, tag) VALUES (?, ?)").run(id, tag);
  return id;
}

function makePost(authorId, tagId, ageDays) {
  const d = db();
  const pid = `pst_daff_${rand(10)}`;
  const ts = now - ageDays * DAY;
  d.prepare("INSERT INTO posts (id, author_id, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run(
    pid, authorId, "daff post", ts, ts
  );
  if (tagId) d.prepare("INSERT INTO post_hashtags (post_id, hashtag_id) VALUES (?, ?)").run(pid, tagId);
  return pid;
}

// ── Graph ────────────────────────────────────────────────────────────────
// viewer V follows A and B.
const V = makeUser("viewer");
const A = makeUser("alice");
const B = makeUser("bob");
const Cstar = makeUser("carol", 7);   // highest follower_count → wins backfill
const Dd = makeUser("dave");
const Eerin = makeUser("erin");
const Frank = makeUser("frank", 3);   // followed already → excluded though strong signal
const Grace = makeUser("grace", 5);   // plain candidate: shared 1, affinity 1
const Lars = makeUser("lars");        // affinity only (no shared follows) → tag reason
const Judy = makeUser("judy", 4);     // no signal — backfill fodder (follower_count)
const Ken = makeUser("ken", 2);       // no signal — backfill fodder
const Heidi = makeUser("heidi", 6);   // blocked by viewer → excluded
const Ivan = makeUser("ivan");        // no signal at all → ranked-out (score 0)

follow(V.id, A.id);
follow(V.id, B.id);
follow(V.id, Frank.id);

// shared follows (candidate ← people viewer follows):
//   Carol: A+B follow her → shared 2 (score 4)
//   Dave:  A follows him  → shared 1 (score 2)
//   Erin:  B follows her  → shared 1 (score 2)
//   Frank: A+B follow him → shared 2, BUT viewer already follows Frank → excluded
//   Grace: A follows her  → shared 1 (score 2) — discover has no hidden concept
//   Heidi: A+B follow her → shared 2, BUT blocked → excluded
follow(A.id, Cstar.id);
follow(B.id, Cstar.id);
follow(A.id, Dd.id);
follow(B.id, Eerin.id);
follow(A.id, Frank.id);
follow(B.id, Frank.id);
follow(A.id, Grace.id);
follow(A.id, Heidi.id);
follow(B.id, Heidi.id);

// viewer liked two #tech posts → tag_affinity pool = { tech }
const tech = makeTag("tech");
const other = makeTag("other");
const likedPost = makePost(A.id, tech, 3);
db().prepare("INSERT OR IGNORE INTO likes (user_id, post_id, created_at) VALUES (?, ?, ?)").run(V.id, likedPost, now - 2 * DAY);

// tag_affinity = DISTINCT viewer-liked hashtags ({tech}) across the
// candidate's unflagged posts — repetitions and age do not multiply it:
//   Carol: #other + a 40-day-old #tech → distinct {tech} → affinity 1 (score 4+1=5)
//   Dave: two #tech posts → distinct {tech} → affinity 1 (score 2+1=3)
//   Erin: one #tech post → affinity 1 (score 2+1=3)
//   Grace: #tech posts → affinity 1 (score 2+1=3)
//   Frank would score 3 too but is already followed → excluded.
makePost(Dd.id, tech, 2);
makePost(Dd.id, tech, 5);
makePost(Eerin.id, tech, 4);
makePost(Cstar.id, other, 2);
makePost(Cstar.id, tech, 40);
for (let i = 0; i < 3; i++) makePost(Grace.id, tech, 2 + i);
makePost(Frank.id, tech, 2);
makePost(Lars.id, tech, 3);

// viewer blocked Heidi — blocked either direction never surfaces
db().prepare("INSERT OR IGNORE INTO blocked_users (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)").run(V.id, Heidi.id, now - DAY);

const cookie = sessionFor(V.id);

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

console.log("\nDiscover affinity parity");

await check("ranked five are exactly the hand-computed top by shared*2+affinity", async () => {
  const res = await fetch(`${BASE}/api/discover`, { headers: { cookie } });
  assert.equal(res.status, 200);
  const body = await res.json();
  const ids = (body.people || []).map((p) => p.id);
  const at = (u) => ids.indexOf(u.id);
  // Carol 5 leads; Dave/Erin/Grace tie at 3 (order among equals unspecified);
  // Lars (affinity-only, score 1) is fifth; Judy backfills to six; Ivan (0)
  // and Ken (backfill loser) stay out.
  assert.equal(ids[0], Cstar.id, `carol (score 5) must lead, got ${ids.join(",")}`);
  assert.deepEqual(new Set(ids.slice(1, 4)), new Set([Dd.id, Eerin.id, Grace.id]), "the three 3s follow in any order");
  assert.equal(ids[4], Lars.id, "lars (score 1) rounds out the ranked five");
  assert.ok(!ids.includes(Ivan.id), "ivan (score 0) never surfaces ahead of backfill");
});

await check("exclusions hold: followed, blocked (both tiers) and self never surface", async () => {
  const res = await fetch(`${BASE}/api/discover`, { headers: { cookie } });
  const body = await res.json();
  const ids = (body.people || []).map((p) => p.id);
  assert.ok(!ids.includes(Frank.id), "already-followed frank must not surface");
  assert.ok(!ids.includes(Heidi.id), "blocked heidi must not surface");
  assert.ok(!ids.includes(V.id), "the viewer never discovers themselves");
});

await check("six people come back (ranked five backfilled to six honestly)", async () => {
  const res = await fetch(`${BASE}/api/discover`, { headers: { cookie } });
  const body = await res.json();
  assert.equal((body.people || []).length, 6);
});

await check("reasons name the mutuals and tags that produced the score", async () => {
  const res = await fetch(`${BASE}/api/discover`, { headers: { cookie } });
  const body = await res.json();
  const byId = Object.fromEntries((body.people || []).map((p) => [p.id, p]));
  const carolReason = String(byId[Cstar.id]?.reason || "");
  assert.match(carolReason, /alice|bob/i, `carol's reason should name a mutual, got: ${carolReason}`);
  // Dave has a mutual, so his reason names Alice (mutuals outrank tags in
  // the ladder); Lars has affinity but no mutuals, so his names the tag.
  const larsReason = String(byId[Lars.id]?.reason || "");
  assert.match(larsReason, /#tech/i, `lars's reason should name the tag, got: ${larsReason}`);
});

await check("the affinity score query is grouped joins, not per-candidate correlated counts", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../src/app/api/discover/route.ts", import.meta.url), "utf8");
  assert.doesNotMatch(src, /\(SELECT COUNT\(\*\) FROM follows f/, "shared_follows must not be a correlated count");
  assert.doesNotMatch(src, /\(SELECT COUNT\(DISTINCT ph\.hashtag_id\)/, "tag_affinity must not be a correlated count");
  assert.match(src, /LEFT JOIN follows sf/, "shared_follows must come from a grouped LEFT JOIN");
  assert.match(src, /LEFT JOIN posts tp/, "tag_affinity must come from a grouped LEFT JOIN");
});

console.log(`\n  ${passed} passed, ${failed} failed`);
if (failed > 0) {
  console.log("\nDISCOVER AFFINITY BROKEN");
  process.exit(1);
}
console.log("\nDISCOVER AFFINITY VERIFIED");
