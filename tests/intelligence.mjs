/**
 * Intelligence engine contracts.
 *
 * Four surfaces, one rule each:
 *
 *  1. RANKED FOR YOU — the unscoped feed orders by an affinity score that is
 *     explainable and cursor-stable. Ranking must NOT leak into scoped
 *     timelines: a profile (`?username=`), a community and a hashtag are
 *     chronologies the reader navigated to on purpose. The walk over score
 *     cursors must return every eligible post exactly once, and "see less like
 *     this" must demote the author and the hashtags of the rejected post for
 *     that reader only.
 *  2. CREATOR INSIGHTS — reach is recorded from what a signed-in feed actually
 *     showed, and follows-won only counts a follow that came after a view.
 *  3. DISCOVERY — every suggested person carries a reason, and topic
 *     suggestions are the neighbourhood of the member's taste (co-occurring
 *     tags), never a global trending list.
 *  4. MODERATION ASSIST — the queue orders by priority, so a target several
 *     people reported and a fresh report outrank a single old one.
 *
 * Run against a server seeded with KORA_SEED_DEMO=1:
 *   npm run start   (in another terminal)
 *   npm run test:intelligence
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";

const BASE = "http://127.0.0.1:3000";
const sfx = Date.now().toString().slice(-6);
const { openTestDb: open } = await import("./lib/testdb.mjs");

/** A user plus a valid session cookie. Written straight to the DB: this suite
 *  is about reading and ranking, not about the signup path. */
async function mkUser(name, role = "user") {
  const db = open();
  const now = Date.now();
  const id = `usr_${crypto.randomBytes(9).toString("hex")}`;
  const salt = crypto.randomBytes(16).toString("hex");
  db.prepare(
    `INSERT INTO users (id, username, email, password_hash, display_name, role, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?)`
  ).run(
    id,
    name,
    `${name}_${sfx}@kora.social`,
    `${salt}:${crypto.scryptSync("x", salt, 64).toString("hex")}`,
    name,
    role,
    now,
    now
  );
  const token = crypto.randomBytes(32).toString("hex");
  db.prepare(
    `INSERT INTO sessions (id, user_id, token_hash, user_agent, expires_at, created_at)
     VALUES (?,?,?,?,?,?)`
  ).run(
    `ses_${crypto.randomBytes(9).toString("hex")}`,
    id,
    crypto.createHash("sha256").update(token).digest("hex"),
    "f",
    now + 864e5,
    now
  );
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  db.close();
  return { id, name, cookie: `kora_session=${token}` };
}

const api = async (p, o = {}, c = "") => {
  const h = { ...(o.headers || {}), ...(c ? { cookie: c } : {}) };
  if (o.body) h["content-type"] = "application/json";
  const r = await fetch(`${BASE}${p}`, { ...o, headers: h });
  const t = await r.text();
  let d = {};
  try {
    d = JSON.parse(t);
  } catch {}
  return { status: r.status, data: d };
};

/** Direct-DB fixture writer: posts, tags, follows, likes, reports. */
function seed(fn) {
  const db = open();
  try {
    fn(db);
  } finally {
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    db.close();
  }
}

await fetch(`${BASE}/api/health`);

// ── fixtures ────────────────────────────────────────────────────────────────
const V = await mkUser(`viewer_${sfx}`); // the reader whose feed we rank
const V2 = await mkUser(`second_${sfx}`); // proves feedback is per-reader
const F = await mkUser(`followed_${sfx}`); // V follows F
const S = await mkUser(`stranger_${sfx}`); // V does not follow S
const G = await mkUser(`mutual_${sfx}`); // F follows G → suggested to V
const A = await mkUser(`mod_${sfx}`, "admin");

const now = Date.now();
const HOUR = 3600_000;
const P = {
  f1: `pst_${sfx}_f1`, // followed author, 3h old — must outrank a newer stranger
  f2: `pst_${sfx}_f2`,
  f3: `pst_${sfx}_f3`, // used for follows-won
  s1: `pst_${sfx}_s1`, // newest post in the DB, by a stranger; V likes it
  s2: `pst_${sfx}_s2`, // shares #beta with s1, also carries #gamma
  s3: `pst_${sfx}_s3`,
  v1: `pst_${sfx}_v1`, // the viewer's OWN post, reposted by a followee
  s4: `pst_${sfx}_s4`, // a stranger's post, reposted by a followee
};
const TAG = { alpha: `alpha${sfx}`, beta: `beta${sfx}`, gamma: `gamma${sfx}` };

seed((db) => {
  const insPost = db.prepare(
    "INSERT INTO posts (id, author_id, content, post_type, created_at, updated_at) VALUES (?,?,?,?,?,?)"
  );
  const rows = [
    [P.f1, F.id, `followed author post ${sfx}`, now - 3 * HOUR],
    [P.f2, F.id, `second followed post ${sfx}`, now - 2 * HOUR],
    [P.f3, F.id, `third followed post ${sfx}`, now - 90 * 60_000],
    [P.s1, S.id, `stranger newest ${sfx}`, now - 60_000],
    [P.s2, S.id, `stranger neighbour ${sfx}`, now - 30 * 60_000],
    [P.s3, S.id, `stranger other ${sfx}`, now - 20 * 60_000],
    [P.v1, V.id, `the viewer's own post ${sfx}`, now - 4 * HOUR],
    [P.s4, S.id, `stranger reposted ${sfx}`, now - 50 * 60_000],
  ];
  for (const [id, author, content, ts] of rows) insPost.run(id, author, content, "text", ts, ts);

  const insTag = db.prepare(
    "INSERT INTO hashtags (id, tag, post_count) VALUES (?,?,1)"
  );
  const insLink = db.prepare(
    "INSERT INTO post_hashtags (post_id, hashtag_id) VALUES (?,?)"
  );
  for (const [key, tag] of Object.entries(TAG)) {
    insTag.run(`tag_${sfx}_${key}`, tag);
  }
  insLink.run(P.f1, `tag_${sfx}_alpha`);
  insLink.run(P.s1, `tag_${sfx}_beta`);
  insLink.run(P.s2, `tag_${sfx}_beta`);
  insLink.run(P.s2, `tag_${sfx}_gamma`);

  const insFollow = db.prepare(
    "INSERT INTO follows (follower_id, following_id, created_at) VALUES (?,?,?)"
  );
  insFollow.run(V.id, F.id, now - 5 * HOUR); // V follows F
  insFollow.run(F.id, G.id, now - 6 * HOUR); // F follows G → G is two hops from V

  const insLike = db.prepare(
    "INSERT INTO likes (user_id, post_id, created_at) VALUES (?,?,?)"
  );
  insLike.run(V.id, P.s1, now - 10 * 60_000); // V liked a #beta post
  insLike.run(V.id, P.v1, now - 3 * HOUR); // V liked their OWN post: not affinity

  // A followee's repost is the reason these two rows exist on For You at all:
  // the attribution join only carries reposts by people the viewer follows.
  const insRepost = db.prepare(
    "INSERT INTO reposts (user_id, post_id, created_at) VALUES (?,?,?)"
  );
  insRepost.run(F.id, P.v1, now - 30 * 60_000); // F reposted the viewer's post
  insRepost.run(F.id, P.s4, now - 25 * 60_000); // F reposted a stranger's post
});

/**
 * Walk the entire ranked feed and return id → row.
 *
 * One page is not enough to assert on scores: a demoted post sinks, so once
 * the corpus outgrows a page it would read as "missing" rather than "penalised"
 * — and every score here sits in a tight band around the +100 base, so even an
 * undemoted post is not guaranteed a place on page one.
 */
async function walkRanked(cookie) {
  const out = new Map();
  let cursor = "";
  for (let page = 0; page < 60; page++) {
    const q = `/api/feed?tab=foryou&limit=50${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
    const r = await api(q, {}, cookie);
    assert.equal(r.status, 200, "every ranked page must return 200");
    for (const row of r.data.posts || []) out.set(row.id, row);
    if (!r.data.has_more || !r.data.cursor) break;
    cursor = r.data.cursor;
  }
  return out;
}

console.log("\n== 1. ranked For You ==");

// The unscoped For You feed is ranked: rows explain themselves, and the cursor
// is a (score, id) pair. Scores sit in the low hundreds; timestamps are 13
// digits, so the two shapes cannot be confused.
const rankedFirst = await api(`/api/feed?tab=foryou&limit=50`, {}, V.cookie);
assert.equal(rankedFirst.status, 200, "ranked feed must return 200");
const rankedRows = rankedFirst.data.posts;
assert.ok(Array.isArray(rankedRows) && rankedRows.length > 0, "ranked feed must return rows");
const firstSeg = Number(String(rankedFirst.data.cursor || "").split("|")[0]);
assert.ok(
  Number.isFinite(firstSeg) && firstSeg > 0 && firstSeg < 100000,
  `ranked cursor must be score-shaped, got ${rankedFirst.data.cursor}`
);
const whyRows = rankedRows.filter((r) => typeof r.why === "string" && r.why.length > 0);
assert.ok(whyRows.length > 0, "ranked rows must carry a plain-language 'why'");
console.log(`  cursor score-shaped (${firstSeg}) · ${whyRows.length}/${rankedRows.length} rows explain themselves`);

// Affinity beats recency: a 3-hour-old post from someone V follows outranks the
// newest post in the database by a stranger. Compared on score, not position —
// the demo seed contributes other rows and position would be brittle.
const byId = await walkRanked(V.cookie);
for (const id of [P.f1, P.s1]) {
  assert.ok(byId.has(id), `fixture ${id} must be reachable somewhere in the ranked feed`);
}
const f1Score = Number(byId.get(P.f1)._score);
const s1Score = Number(byId.get(P.s1)._score);
assert.ok(
  f1Score > s1Score,
  `followed author's 3h-old post (${f1Score}) must outrank a stranger's newest post (${s1Score})`
);
assert.match(
  String(byId.get(P.f1).why),
  /follow/i,
  "the followed author's post must say the follow is why"
);
console.log(`  followed 3h-old ${f1Score.toFixed(2)} > stranger newest ${s1Score.toFixed(2)} · why="${byId.get(P.f1).why}"`);

// Your own post and a stranger's post, both reaching the feed through a
// followee's repost — the two shapes a phone actually shows. The explanation
// must name the repost, and must never explain your own post to you in the
// second person: "You've interacted with @you" is a mirror, not a reason.
{
  const own = byId.get(P.v1);
  assert.ok(own, "your own post, reposted by a followee, must reach For You");
  assert.equal(
    String(own.why),
    `@${F.name} reposted your post`,
    `own-post explanation wrong: "${own.why}"`
  );
  assert.ok(
    !/you'?ve interacted with @/i.test(String(own.why)),
    "your own post must not be explained as interacting with yourself"
  );
  assert.ok(!String(own.why).includes(V.name), "the chip must never name you to yourself");
  assert.equal(Number(own.c_interact), 0, "liking your own post is not affinity — c_interact must be zero");
  assert.equal(Number(own.c_rep), 1, "a followee's repost must register as an endorsement");

  const rep = byId.get(P.s4);
  assert.ok(rep, "a stranger's post reposted by a followee must reach For You");
  assert.equal(
    String(rep.why),
    `Reposted by @${F.name}, whom you follow`,
    `repost explanation wrong: "${rep.why}"`
  );
  // The score must equal the documented composition of the components the row
  // itself carries — weights included. Deriving it from the row's components
  // (rather than hand-counting which signals fire) keeps this a pin on the
  // WEIGHTS, not on my arithmetic: s4's author is S, and V liked another of
  // S's posts, so c_interact legitimately fires here too.
  const n = (x) => Number(x || 0);
  // r191 added two terms to this composition and each is a NAMED column on the
  // row, so the sum below still pins the weights rather than my arithmetic:
  //   c_qual  engagement per impression — a RATE, so it is only computed once
  //           reach has actually been measured
  //   c_seen  a demotion for what THIS reader was already shown, which is what
  //           lets "see less of this" work across pages instead of only within
  //           the page the client happened to name
  // Discovery is deliberately NOT a term here. It was implemented as one first
  // (+2.5 for underexposed creators) and the benchmark measured it failing: the
  // score distribution is so compressed — rank 25 at 109.08, rank 200 at 108.73 —
  // that no subsidy is big enough to surface a newcomer without also lifting
  // every other underexposed post above the whole follow graph. It is a reserved
  // retrieval budget instead, pinned by tests/feed-discovery.mjs.
  const expected =
    100 +
    3 * n(rep.c_follow) +
    Math.min(5, n(rep.c_interact)) +
    Math.min(3, n(rep.c_tag)) +
    1.5 * n(rep.c_comm) +
    2 * n(rep.c_rep) +
    0.5 * Math.min(10, n(rep.c_vel)) +
    2 * n(rep.c_dec) +
    n(rep.c_qual) -
    6 * n(rep.c_seen) -
    5 * n(rep.c_penA) -
    2 * n(rep.c_penT);
  assert.ok(
    Math.abs(Number(rep._score) - expected) < 0.001,
    `score must equal the documented composition (got ${rep._score}, expected ${expected})`
  );
  assert.equal(n(rep.c_rep), 1, "and the repost component must be part of that composition");

  // The gate that keeps the quality term honest: a rate is only a rate once reach
  // has been measured, so an unmeasured row sits on the neutral prior (the same
  // value as every other unmeasured row) instead of scoring its raw engagement a
  // second time — this fixture's single like is already credited by c_interact,
  // c_tag and c_vel, and a fourth crediting is popularity wearing a rate's clothes.
  assert.ok(
    n(rep.c_imp) >= 10 || Math.abs(n(rep.c_qual) - 0.72) < 0.001,
    `with ${n(rep.c_imp)} impressions quality must be the neutral prior, got ${rep.c_qual}`
  );
  console.log(`  own post: "${own.why}" · stranger repost: "${rep.why}" (+2 endorsement)`);
}

// Ranking must NOT leak into a scoped timeline. A profile arrives at this
// endpoint as ?username= with no tab, which defaults to "foryou" — the exact
// shape that would silently reorder somebody's grid by the visitor's affinity.
for (const [label, query] of [
  ["profile", `tab=foryou&username=${F.name}`],
  ["hashtag", `tab=foryou&hashtag=${TAG.beta}`],
]) {
  const scoped = await api(`/api/feed?${query}&limit=50`, {}, V.cookie);
  assert.equal(scoped.status, 200, `${label} timeline must return 200`);
  const rows = scoped.data.posts || [];
  assert.ok(rows.length > 0, `${label} timeline must return rows`);
  assert.ok(
    rows.every((r) => r.why === undefined),
    `${label} timeline is a chronology — it must not carry ranking explanations`
  );
  const seg = Number(String(scoped.data.cursor || "").split("|")[0]);
  assert.ok(seg > 1e12, `${label} cursor must stay timestamp-shaped, got ${scoped.data.cursor}`);
  // Chronological, newest first.
  const times = rows.map((r) => Number(r.repost_at || r.created_at || 0));
  assert.deepEqual(times, [...times].sort((a, b) => b - a), `${label} timeline must stay chronological`);

  // And STABLE: the page-local re-rank carries a ±15% jitter, so a scoped
  // timeline that went through it would reshuffle between visits — a profile
  // grid that moves by itself reads as a broken screen. Two identical requests
  // must return an identical order. This is the assertion that catches jitter
  // deterministically; ordering alone only catches it sometimes.
  const again = await api(`/api/feed?${query}&limit=50`, {}, V.cookie);
  assert.deepEqual(
    (again.data.posts || []).map((r) => r.id),
    rows.map((r) => r.id),
    `${label} timeline must return the same order on every visit — no jitter on a chronology`
  );
  console.log(`  ${label} timeline stays chronological and identical across visits`);
}

// Walking score cursors must return every eligible post exactly once: the score
// is hour-bucketed so it cannot move under a cursor mid-scroll.
{
  const seen = new Set();
  let cursor = "";
  let pages = 0;
  for (;;) {
    const q = `/api/feed?tab=foryou&limit=5${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
    const r = await api(q, {}, V.cookie);
    assert.equal(r.status, 200, "every ranked page must return 200");
    const rows = r.data.posts || [];
    for (const row of rows) {
      assert.ok(!seen.has(row.id), `ranked walk repeated post ${row.id} on page ${pages + 1}`);
      seen.add(row.id);
    }
    pages += 1;
    if (!r.data.has_more || !r.data.cursor) break;
    cursor = r.data.cursor;
    assert.ok(pages < 60, "ranked walk must terminate");
  }
  for (const id of Object.values(P)) {
    assert.ok(seen.has(id), `ranked walk must reach fixture ${id}`);
  }
  console.log(`  score-cursor walk: ${seen.size} posts in ${pages} pages, no repeats, all fixtures reached`);
}

console.log("\n== 2. see less like this ==");
{
  const before = new Map([...(await walkRanked(V.cookie))].map(([id, r]) => [id, Number(r._score)]));
  assert.ok(before.has(P.s2) && before.has(P.f1), "both comparison posts must be on the feed before feedback");

  const fb = await api(`/api/feed/feedback`, { method: "POST", body: JSON.stringify({ post_id: P.s1 }) }, V.cookie);
  assert.equal(fb.status, 201, `feedback must be accepted, got ${fb.status}`);
  // Idempotent: a second tap must not stack a second penalty.
  const again = await api(`/api/feed/feedback`, { method: "POST", body: JSON.stringify({ post_id: P.s1 }) }, V.cookie);
  assert.equal(again.status, 201, "repeated feedback must stay accepted");

  const after = new Map([...(await walkRanked(V.cookie))].map(([id, r]) => [id, Number(r._score)]));
  assert.ok(!after.has(P.s1), "the rejected post must leave this reader's feed entirely");

  // s2 shares the author AND #beta with the rejected post: -5 author, -2 tag.
  const drop = before.get(P.s2) - after.get(P.s2);
  assert.ok(
    Math.abs(drop - 7) < 0.001,
    `author+hashtag penalties must subtract exactly 7 from a matching post, got ${drop}`
  );
  const f1Delta = Math.abs(before.get(P.f1) - after.get(P.f1));
  assert.ok(f1Delta < 0.001, `an unrelated author's score must not move, got delta ${f1Delta}`);
  console.log(`  rejected post gone · matching post -${drop.toFixed(2)} (author 5 + tag 2) · unrelated author unchanged`);

  // Per-reader: somebody else still sees the post at full score.
  const otherRows = await walkRanked(V2.cookie);
  assert.ok(otherRows.has(P.s1), "negative feedback is per-reader — another member must still see the post");

  // Guardrails: no post id, and a post that does not exist.
  const noId = await api(`/api/feed/feedback`, { method: "POST", body: JSON.stringify({}) }, V.cookie);
  assert.equal(noId.status, 400, "missing post_id must be a 400");
  const ghost = await api(`/api/feed/feedback`, { method: "POST", body: JSON.stringify({ post_id: "pst_nope" }) }, V.cookie);
  assert.equal(ghost.status, 404, "unknown post must be a 404");
  const anon = await api(`/api/feed/feedback`, { method: "POST", body: JSON.stringify({ post_id: P.s2 }) });
  assert.equal(anon.status, 401, "anonymous feedback must be a 401");
  console.log("  400 / 404 / 401 guards hold");
}

console.log("\n== 3. creator insights ==");
{
  const anon = await api(`/api/insights`);
  assert.equal(anon.status, 401, "insights are private to the creator");

  const ping = await api(`/api/feed/views`, { method: "POST", body: JSON.stringify({ ids: [P.f1, P.f2, P.f1] }) }, V.cookie);
  assert.equal(ping.status, 200, `reach ping must succeed, got ${ping.status}`);
  assert.equal(ping.data.recorded, 2, "duplicate ids in one ping must collapse");
  const reping = await api(`/api/feed/views`, { method: "POST", body: JSON.stringify({ ids: [P.f1] }) }, V.cookie);
  assert.equal(reping.status, 200, "a repeated ping must upsert, not fail");
  const empty = await api(`/api/feed/views`, { method: "POST", body: JSON.stringify({ ids: [] }) }, V.cookie);
  assert.equal(empty.status, 200, "an empty ping is a no-op, not an error");
  assert.equal(empty.data.recorded, 0);
  const anonPing = await api(`/api/feed/views`, { method: "POST", body: JSON.stringify({ ids: [P.f1] }) });
  assert.equal(anonPing.status, 401, "anonymous reach must be rejected — it has no viewer identity");

  // follows-won: V2 sees f3, THEN follows F. A follow that predates the view
  // must not be credited to the post.
  await api(`/api/feed/views`, { method: "POST", body: JSON.stringify({ ids: [P.f3] }) }, V2.cookie);
  seed((db) => {
    db.prepare("INSERT INTO follows (follower_id, following_id, created_at) VALUES (?,?,?)").run(
      V2.id,
      F.id,
      Date.now()
    );
  });

  const ins = await api(`/api/insights?days=7`, {}, F.cookie);
  assert.equal(ins.status, 200, "creator insights must return 200");
  assert.equal(ins.data.days, 7);
  assert.ok(ins.data.totals.views >= 3, `reach must count the pings, got ${ins.data.totals.views}`);
  const f1Row = ins.data.posts.find((p) => p.id === P.f1);
  assert.ok(f1Row, "the viewed post must appear in the per-post breakdown");
  assert.equal(f1Row.views, 1, "one distinct viewer means one reach, however many times they scrolled");
  const f3Row = ins.data.posts.find((p) => p.id === P.f3);
  assert.ok(f3Row && f3Row.follows_won >= 1, "a follow after a view must be credited to the post");
  assert.ok(
    ins.data.totals.follows_won >= 1,
    "follows-won must roll up into the totals"
  );
  console.log(
    `  reach ${ins.data.totals.views} · f1 views=${f1Row.views} · f3 follows_won=${f3Row.follows_won} · best_hour=${ins.data.best_hour}`
  );

  // Another creator's numbers are not this creator's business.
  const asStranger = await api(`/api/insights?days=7`, {}, S.cookie);
  assert.equal(asStranger.status, 200);
  assert.ok(
    asStranger.data.posts.every((p) => [P.s1, P.s2, P.s3, P.s4].includes(p.id)),
    "insights must only ever return the caller's own posts"
  );
  console.log("  insights never leak another creator's posts");
}

console.log("\n== 4. discovery ==");
{
  const anon = await api(`/api/discover`);
  assert.equal(anon.status, 401, "discovery is derived from the member's graph — anonymous gets nothing");

  const d = await api(`/api/discover`, {}, V.cookie);
  assert.equal(d.status, 200);
  const people = d.data.people || [];
  const g = people.find((p) => p.id === G.id);
  assert.ok(g, "someone two hops away through a follow must be suggested");
  assert.match(g.reason, new RegExp(F.name), "the reason must name the mutual connection");
  const everyHasReason = people.every((p) => typeof p.reason === "string" && p.reason.length > 0);
  assert.ok(everyHasReason, "every suggested person must carry a reason — a recommendation without one is a rumour");
  assert.ok(
    !people.some((p) => p.id === F.id),
    "somebody V already follows must not be suggested"
  );
  console.log(`  ${people.length} people suggested · "${g.reason}"`);

  // Tag affinity is a second, independent route to a suggestion.
  const sPerson = people.find((p) => p.id === S.id);
  assert.ok(sPerson, "an author posting about a tag V liked must be suggested");
  assert.match(sPerson.reason, new RegExp(TAG.beta), "the tag reason must name the tag");

  const topics = (d.data.topics || []).map((t) => t.tag);
  assert.ok(topics.includes(TAG.gamma), `#gamma co-occurs with liked #beta on an unliked post → suggest it (got ${topics.join(", ") || "none"})`);
  assert.ok(!topics.includes(TAG.beta), "a tag V already likes is not a suggestion");
  assert.ok(!topics.includes(TAG.alpha), "an unrelated tag must not be suggested");
  console.log(`  topics: ${topics.join(", ") || "(none)"} — neighbourhood of taste, not global trending`);
}

console.log("\n== 5. moderation assist ==");
{
  const tOld = `tgt_old_${sfx}`;
  const tHot = `tgt_hot_${sfx}`;
  const rOld = `rep_old_${sfx}`;
  const rHot1 = `rep_hot1_${sfx}`;
  const rHot2 = `rep_hot2_${sfx}`;
  seed((db) => {
    const ins = db.prepare(
      `INSERT INTO reports (id, reporter_id, target_type, target_id, reason, status, created_at)
       VALUES (?,?, 'post', ?, 'spam', 'open', ?)`
    );
    // One old report on its own target, two fresh reports on another: the
    // repeated-and-fresh target must jump the queue.
    ins.run(rOld, V.id, tOld, now - 10 * 24 * HOUR);
    ins.run(rHot1, V2.id, tHot, now - 1 * HOUR);
    ins.run(rHot2, F.id, tHot, now - 2 * HOUR);
  });

  const asMember = await api(`/api/admin`, {}, V.cookie);
  assert.notEqual(asMember.status, 200, "the moderation queue is staff-only");

  const adm = await api(`/api/admin`, {}, A.cookie);
  assert.equal(adm.status, 200, `admin console must open for role=admin, got ${adm.status}`);
  const reports = adm.data.reports || [];
  const iHot = reports.findIndex((r) => r.id === rHot1);
  const iOld = reports.findIndex((r) => r.id === rOld);
  assert.ok(iHot >= 0 && iOld >= 0, "both fixture reports must be in the queue");
  assert.ok(iHot < iOld, "a twice-reported fresh target must outrank a single 10-day-old report");

  const hot = reports[iHot];
  const old = reports[iOld];
  assert.equal(hot.target_open_count, 2, "the queue must show how many open reports share the target");
  assert.equal(hot.recency_bonus, 3, "a report under 24h old gets the top recency bonus");
  assert.equal(hot.priority, 7, "priority = 2×open-on-target + recency = 2×2 + 3");
  assert.equal(old.priority, 2, "a lone 10-day-old report = 2×1 + 0");

  // The whole queue must arrive priority-ordered, not merely contain the badges.
  const prios = reports.map((r) => Number(r.priority || 0));
  assert.deepEqual(prios, [...prios].sort((a, b) => b - a), "the queue must be sorted by priority");
  // UI badge thresholds: >=6 P1, >=3 P2, else P3.
  assert.ok(hot.priority >= 6, "a repeated fresh report must land in the P1 band");
  assert.ok(old.priority < 3, "a lone old report must land in the P3 band");
  console.log(`  hot target priority ${hot.priority} (P1) ahead of lone old report ${old.priority} (P3), queue sorted`);
}

// ── cleanup: leave the DB as this suite found it ─────────────────────────────
seed((db) => {
  const ids = [V.id, V2.id, F.id, S.id, G.id, A.id];
  const q = ids.map(() => "?").join(",");
  const postIds = Object.values(P);
  const pq = postIds.map(() => "?").join(",");
  db.prepare(`DELETE FROM post_views WHERE post_id IN (${pq})`).run(...postIds);
  db.prepare(`DELETE FROM feed_feedback WHERE post_id IN (${pq})`).run(...postIds);
  db.prepare(`DELETE FROM post_hashtags WHERE post_id IN (${pq})`).run(...postIds);
  db.prepare(`DELETE FROM likes WHERE post_id IN (${pq})`).run(...postIds);
  db.prepare(`DELETE FROM posts WHERE id IN (${pq})`).run(...postIds);
  db.prepare(`DELETE FROM hashtags WHERE id LIKE ?`).run(`tag_${sfx}_%`);
  db.prepare(`DELETE FROM reports WHERE id LIKE ?`).run(`rep_%_${sfx}`);
  db.prepare(`DELETE FROM follows WHERE follower_id IN (${q}) OR following_id IN (${q})`).run(...ids, ...ids);
  db.prepare(`DELETE FROM sessions WHERE user_id IN (${q})`).run(...ids);
  db.prepare(`DELETE FROM users WHERE id IN (${q})`).run(...ids);
});

console.log("\nINTELLIGENCE ENGINE VERIFIED");
