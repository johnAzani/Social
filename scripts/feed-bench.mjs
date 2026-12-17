/**
 * Feed benchmark: seed a realistic network, time the feed, clean up after itself.
 *
 * Why this exists: "the feed feels slow" and "the feed is slow" are different
 * claims, and only one of them can be fixed. Every optimisation in the feed
 * route is measured with this script before and after, so an improvement is a
 * number rather than an opinion — and so a regression that only appears at
 * scale (a thousand candidates, not ten) cannot ship because a suite with a
 * handful of fixture rows happened to stay green.
 *
 * It talks to the SAME database the running server uses (tests/lib/testdb.mjs
 * resolves the miniflare D1 file exactly the way src/lib/db.ts does), so the
 * timings are the real endpoint's, not a simulation of it.
 *
 * Everything it creates is prefixed `bench_` and deleted on the way out —
 * including on Ctrl-C — so it can be run against a dev database without leaving
 * a thousand phantom posts behind for the next suite to trip over.
 *
 *   node scripts/feed-bench.mjs                # default network
 *   node scripts/feed-bench.mjs --posts 12000  # bigger candidate window
 *   node scripts/feed-bench.mjs --keep         # leave the network in place
 *   node scripts/feed-bench.mjs --plan         # also print EXPLAIN QUERY PLAN
 */

import { openTestDb } from "../tests/lib/testdb.mjs";

const BASE = process.env.KORA_BASE || "http://127.0.0.1:3000";
const HOUR = 3600_000;
const DAY = 24 * HOUR;

const argv = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? Number(argv[i + 1]) : fallback;
};
const has = (name) => argv.includes(`--${name}`);

const N_USERS = arg("users", 300);
const N_POSTS = arg("posts", 6000);
const N_LIKES = arg("likes", 25000);
const N_COMMENTS = arg("comments", 9000);
const N_REPOSTS = arg("reposts", 4000);
const N_FOLLOWS = arg("follows", 120);
const N_VIEWS = arg("views", 300);
const REPEATS = arg("repeats", 7);

let db = openTestDb();

/**
 * Deterministic pseudo-random: a seedable 32-bit LCG, so two runs are comparable.
 * Math.imul, not `*`: a JS multiply of two 32-bit constants exceeds 2^53, loses
 * its low bits, and the sequence degenerates into a handful of repeating values.
 * That silently turned "25,000 likes" into 2,720 distinct rows (the rest collided
 * on the (user_id, post_id) primary key and were ignored), which under-measured
 * the very engagement counts the benchmark exists to stress.
 */
let seed = 20261208 >>> 0;
const rnd = () => {
  seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
  return (seed >>> 8) / 16777216; // high bits: an LCG's low bits are weak
};
const pick = (arr) => arr[Math.floor(rnd() * arr.length) % arr.length];

const ids = { users: [], posts: [], hashtags: [] };
const viewerId = "usr_bench_viewer";

function cleanup() {
  try {
    db.exec("PRAGMA foreign_keys = OFF");
    // Post-scoped rows first: the FK cascade is off, so order is ours to keep.
    for (const t of ["likes", "reposts", "bookmarks", "comments", "post_hashtags", "post_views", "poll_votes"]) {
      try {
        db.prepare(
          `DELETE FROM ${t} WHERE post_id IN (SELECT id FROM posts WHERE author_id LIKE 'usr_bench_%' OR id LIKE 'pst_bench_%')`
        ).run();
      } catch {
        /* table may not exist in this schema vintage */
      }
    }
    try {
      db.prepare("DELETE FROM comments WHERE author_id LIKE 'usr_bench_%'").run();
    } catch {}
    try {
      db.prepare("DELETE FROM likes WHERE user_id LIKE 'usr_bench_%'").run();
      db.prepare("DELETE FROM reposts WHERE user_id LIKE 'usr_bench_%'").run();
      db.prepare("DELETE FROM post_views WHERE user_id LIKE 'usr_bench_%'").run();
    } catch {}
    db.prepare("DELETE FROM posts WHERE id LIKE 'pst_bench_%' OR author_id LIKE 'usr_bench_%'").run();
    db.prepare("DELETE FROM follows WHERE follower_id LIKE 'usr_bench_%' OR following_id LIKE 'usr_bench_%'").run();
    db.prepare("DELETE FROM post_hashtags WHERE hashtag_id LIKE 'htag_bench_%'").run();
    db.prepare("DELETE FROM hashtags WHERE id LIKE 'htag_bench_%'").run();
    db.prepare("DELETE FROM sessions WHERE user_id LIKE 'usr_bench_%'").run();
    db.prepare("DELETE FROM users WHERE id LIKE 'usr_bench_%'").run();
    db.exec("PRAGMA foreign_keys = ON");
  } catch (err) {
    console.error("cleanup failed:", err.message);
  }
}

process.on("exit", () => {
  if (!has("keep")) cleanup();
  try {
    db.close();
  } catch {}
});
process.on("SIGINT", () => process.exit(130));

const count = (sql) => Number(db.prepare(sql).get().c || 0);

function snapshot() {
  return {
    users: count("SELECT COUNT(*) AS c FROM users"),
    posts: count("SELECT COUNT(*) AS c FROM posts"),
    likes: count("SELECT COUNT(*) AS c FROM likes"),
    comments: count("SELECT COUNT(*) AS c FROM comments"),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
async function session(userId) {
  const raw = `bench_${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
  const { createHash } = await import("node:crypto");
  db.prepare(
    "INSERT INTO sessions (id, user_id, token_hash, user_agent, created_at, expires_at) VALUES (?, ?, ?, 'feed-bench', ?, ?)"
  ).run(
    `ses_bench_${Math.random().toString(36).slice(2, 10)}`,
    userId,
    createHash("sha256").update(raw).digest("hex"),
    Date.now(),
    Date.now() + DAY
  );
  return `kora_session=${raw}`;
}

function seedNetwork() {
  const now = Date.now();
  db.exec("BEGIN");
  try {
    db.prepare(
      `INSERT INTO users (id, username, email, password_hash, display_name, role, country_code, created_at, updated_at)
       VALUES (?, ?, ?, 'x', ?, 'user', 'NG', ?, ?)`
    ).run(viewerId, `bench_viewer`, `bench_viewer@example.test`, "Bench Viewer", now - 400 * DAY, now);

    for (let i = 0; i < N_USERS; i += 1) {
      const id = `usr_bench_${String(i).padStart(4, "0")}`;
      ids.users.push(id);
      db.prepare(
        `INSERT INTO users (id, username, email, password_hash, display_name, role, country_code, created_at, updated_at)
         VALUES (?, ?, ?, 'x', ?, 'user', ?, ?, ?)`
      ).run(
        id,
        `bench_u${i}`,
        `bench_u${i}@example.test`,
        `Bench User ${i}`,
        pick(["NG", "GH", "KE", "ZA", "GB", "US"]),
        now - (30 + Math.floor(rnd() * 700)) * DAY,
        now
      );
    }

    // The viewer follows a slice of the network: enough that "posts by authors
    // you follow" is a real second candidate source at any age.
    for (let i = 0; i < N_FOLLOWS && i < ids.users.length; i += 1) {
      db.prepare("INSERT INTO follows (follower_id, following_id, created_at) VALUES (?, ?, ?)").run(
        viewerId,
        ids.users[i],
        now - Math.floor(rnd() * 200) * DAY
      );
    }

    const tags = [];
    for (let t = 0; t < 40; t += 1) {
      const id = `htag_bench_${t}`;
      const tag = `benchtag${t}`;
      tags.push(id);
      ids.hashtags.push(id);
      db.prepare("INSERT INTO hashtags (id, tag) VALUES (?, ?)").run(id, tag);
    }

    // 70% of posts inside the ranked candidate window (30 days), the rest older —
    // and a slice of the older ones by followed authors, which the window keeps.
    for (let i = 0; i < N_POSTS; i += 1) {
      const id = `pst_bench_${String(i).padStart(6, "0")}`;
      ids.posts.push(id);
      const recent = rnd() < 0.7;
      const createdAt = recent
        ? now - Math.floor(rnd() * 30 * DAY)
        : now - (30 + Math.floor(rnd() * 300)) * DAY;
      const author = pick(ids.users);
      const type = rnd() < 0.12 ? "poll" : rnd() < 0.3 ? "photo" : "text";
      db.prepare(
        `INSERT INTO posts (id, author_id, content, post_type, country_code, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        author,
        `bench post ${i} about ${pick(["music", "code", "food", "football", "travel", "film"])} #${pick(tags).slice(11)}`,
        type,
        pick(["NG", "GH", "KE", "ZA", "GB", "US"]),
        createdAt,
        createdAt
      );
      if (rnd() < 0.35) {
        db.prepare("INSERT INTO post_hashtags (post_id, hashtag_id) VALUES (?, ?)").run(id, pick(tags));
      }
    }

    const insertLike = db.prepare("INSERT OR IGNORE INTO likes (user_id, post_id, created_at) VALUES (?, ?, ?)");
    for (let i = 0; i < N_LIKES; i += 1) {
      insertLike.run(rnd() < 0.02 ? viewerId : pick(ids.users), pick(ids.posts), now - Math.floor(rnd() * 30 * DAY));
    }
    const insertComment = db.prepare(
      "INSERT INTO comments (id, post_id, author_id, content, created_at) VALUES (?, ?, ?, ?, ?)"
    );
    for (let i = 0; i < N_COMMENTS; i += 1) {
      insertComment.run(
        `cmt_bench_${i}`,
        pick(ids.posts),
        rnd() < 0.02 ? viewerId : pick(ids.users),
        `bench comment ${i}`,
        now - Math.floor(rnd() * 30 * DAY)
      );
    }
    const insertRepost = db.prepare("INSERT OR IGNORE INTO reposts (user_id, post_id, created_at) VALUES (?, ?, ?)");
    for (let i = 0; i < N_REPOSTS; i += 1) {
      insertRepost.run(pick(ids.users), pick(ids.posts), now - Math.floor(rnd() * 30 * DAY));
    }
    // Impressions the viewer already has: the durable "I have seen this" signal.
    // OR IGNORE throughout the interaction seeding: (user_id, post_id) is the
    // primary key on all three, and random draws over a 6k-post pool collide.
    // The reported totals are read back from the tables, so a skipped duplicate
    // never inflates the numbers the benchmark claims.
    const insertView = db.prepare(
      "INSERT OR IGNORE INTO post_views (post_id, user_id, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?)"
    );
    for (let i = 0; i < N_VIEWS; i += 1) {
      const t = now - Math.floor(rnd() * 5 * DAY);
      insertView.run(pick(ids.posts), viewerId, t, t);
    }
    db.exec("COMMIT");
    const real = (sql) => Number(db.prepare(sql).get().c || 0);
    console.log(
      `feed-bench: interaction rows landed — likes=${real("SELECT COUNT(*) AS c FROM likes WHERE user_id LIKE 'usr_bench_%' OR user_id = 'usr_bench_viewer'")} ` +
        `comments=${real("SELECT COUNT(*) AS c FROM comments WHERE id LIKE 'cmt_bench_%'")} ` +
        `reposts=${real("SELECT COUNT(*) AS c FROM reposts WHERE user_id LIKE 'usr_bench_%'")} ` +
        `views=${real("SELECT COUNT(*) AS c FROM post_views WHERE user_id = 'usr_bench_viewer'")}"`
    );
  } catch (err) {
    try {
      db.exec("ROLLBACK");
    } catch {}
    throw err;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
async function timeFetch(url, cookie) {
  const t0 = performance.now();
  const res = await fetch(`${BASE}${url}`, { headers: { cookie } });
  const body = await res.json().catch(() => ({}));
  const ms = performance.now() - t0;
  const posts = Array.isArray(body.posts) ? body.posts : [];
  return { ms, status: res.status, rows: posts.length, cursor: body.cursor || "" };
}

const stats = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return { median: s[Math.floor(s.length / 2)], min: s[0], max: s[s.length - 1] };
};

async function measure(label, url, cookie) {
  const samples = [];
  let last = null;
  for (let i = 0; i < REPEATS + 2; i += 1) {
    last = await timeFetch(url, cookie);
    if (i >= 2) samples.push(last.ms); // two warmups: isolate JIT and page cache
  }
  const s = stats(samples);
  console.log(
    `  ${label.padEnd(34)} ${String(last.status).padEnd(4)} rows=${String(last.rows).padEnd(3)} ` +
      `median ${s.median.toFixed(0).padStart(6)} ms   min ${s.min.toFixed(0).padStart(5)}   max ${s.max.toFixed(0).padStart(6)}`
  );
  return { label, ...s, last };
}

function queryPlan() {
  console.log("\nEXPLAIN QUERY PLAN — the per-candidate-row cost of one score component");
  const probes = [
    [
      "c_interact: comments by viewer",
      "SELECT COUNT(*) FROM comments c6 JOIN posts pb2 ON pb2.id = c6.post_id WHERE c6.author_id = 'usr_bench_0001'",
    ],
    [
      "c_interact: likes by viewer",
      "SELECT COUNT(*) FROM likes l6 JOIN posts pa ON pa.id = l6.post_id WHERE l6.user_id = 'usr_bench_0001'",
    ],
    [
      "seen: viewer's impressions",
      "SELECT post_id FROM post_views WHERE user_id = 'usr_bench_viewer' ORDER BY last_seen_at DESC LIMIT 400",
    ],
  ];
  for (const [label, sql] of probes) {
    try {
      const rows = db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all();
      console.log(`  ${label}`);
      for (const r of rows) console.log(`      ${r.detail}`);
    } catch (err) {
      console.log(`  ${label}\n      (probe failed: ${err.message})`);
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
const before = snapshot();
console.log("feed-bench: database before seeding", JSON.stringify(before));

cleanup(); // a previous --keep run must not double the network
seedNetwork();
const after = snapshot();
console.log(
  `feed-bench: seeded users=${after.users - before.users} posts=${after.posts - before.posts} ` +
    `likes=${after.likes - before.likes} comments=${after.comments - before.comments} ` +
    `follows=${N_FOLLOWS} views=${N_VIEWS}`
);

if (has("plan")) queryPlan();

const cookie = await session(viewerId);
const health = await fetch(`${BASE}/api/health`).then((r) => r.status).catch(() => 0);
if (health !== 200) {
  console.error(`\nfeed-bench: server at ${BASE} did not answer /api/health with 200 (got ${health}).`);
  console.error("Start it first: set -a; . /tmp/vapid.env; set +a; NODE_ENV=development npm run start");
  process.exit(1);
}

console.log(`\nTimings — ${REPEATS} samples after 2 warmups, viewer follows ${N_FOLLOWS} of ${N_USERS} authors`);
const results = [];
results.push(await measure("For You page 1 (ranked)", "/api/feed?tab=foryou&limit=25", cookie));
const page1 = results[0].last;
if (page1.cursor) {
  results.push(
    await measure("For You page 2 (ranked walk)", `/api/feed?tab=foryou&limit=25&cursor=${encodeURIComponent(page1.cursor)}`, cookie)
  );
}
results.push(await measure("Following page 1", "/api/feed?tab=following&limit=25", cookie));
results.push(await measure("Trending (week, auto country)", "/api/feed?tab=trending&limit=25", cookie));
results.push(await measure("Profile chronology (scoped)", `/api/feed?username=bench_u0007&limit=25`, cookie));
results.push(await measure("Anonymous For You", "/api/feed?tab=foryou&limit=25", ""));

// ─────────────────────────────────────────────────────────────────────────────
// Relevance, fairness and sponsorship probes. A feed can be fast and still be
// wrong: these measure who actually gets served, whether a brand-new creator can
// be found at all, and whether a paid boost buys anything on the main feed.
console.log("\nRelevance, fairness and sponsorship");

// The reach snapshots are the denominator behind engagement rate and the
// underexposure test, so a benchmark that measures the feed while they are empty
// is measuring a different system than production runs. They are refreshed by a
// throttled kick (ten minutes, per isolate) on the request path, which means a
// suite that ran just before this one can leave the sweep suppressed — restart
// the server immediately before benchmarking, and read this line to confirm the
// numbers below were produced with live reach data.
{
  const cnt = (sql) => Number(db.prepare(sql).get().c || 0);
  const pr = cnt("SELECT COUNT(*) AS c FROM post_reach");
  const cr = cnt("SELECT COUNT(*) AS c FROM creator_reach");
  console.log(
    `  reach snapshots                       post_reach=${pr} creator_reach=${cr}` +
      (pr === 0 && cr === 0
        ? "   ⚠ EMPTY — engagement rate is running on its prior; restart the server and re-run"
        : "")
  );
}

async function walk(query, pages, cookie) {
  const served = [];
  let cursor = "";
  for (let i = 0; i < pages; i += 1) {
    const url = `${query}&limit=25${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
    const res = await fetch(`${BASE}${url}`, { headers: cookie ? { cookie } : {} });
    const body = await res.json().catch(() => ({}));
    const rows = Array.isArray(body.posts) ? body.posts : [];
    rows.forEach((r, idx) =>
      served.push({
        id: r.id,
        author: r.author_id,
        page: i + 1,
        pos: idx + 1,
        why: r.why || "",
        // A discovery row is a reserved slot, and it deliberately carries no
        // numeric score so it cannot drag the keyset cursor backwards.
        discovery: r.discovery ? 1 : 0,
        scored: typeof r.score === "number",
      })
    );
    if (!body.has_more || !body.cursor) break;
    cursor = body.cursor;
  }
  return served;
}

// 1 — Cold start: a creator who joined today, follows nobody, has nobody
// following them, and has never been interacted with. One fresh post.
{
  const now = Date.now();
  const newbie = "usr_bench_newbie";
  db.prepare(
    `INSERT INTO users (id, username, email, password_hash, display_name, role, country_code, created_at, updated_at)
     VALUES (?, 'bench_newbie', 'bench_newbie@example.test', 'x', 'Bench Newbie', 'user', 'NG', ?, ?)`
  ).run(newbie, now, now);
  const newPost = "pst_bench_newbie_1";
  db.prepare(
    `INSERT INTO posts (id, author_id, content, post_type, country_code, created_at, updated_at)
     VALUES (?, ?, 'a brand new creator speaking about music #benchtag1', 'text', 'NG', ?, ?)`
  ).run(newPost, newbie, now, now);

  const served = await walk("/api/feed?tab=foryou", 6, cookie);
  const hit = served.find((r) => r.id === newPost);
  console.log(
    `  cold start (0 followers, 1 fresh post)   ${
      hit ? `found on page ${hit.page} at position ${hit.pos} — "${hit.why}"` : `NOT FOUND in ${served.length} served rows`
    }`
  );

  // 1b — The reserved budget: how many served rows are discovery slots, whether
  // they respect the cap, and whether any of them carries a score it should not.
  {
    const disc = served.filter((r) => r.discovery);
    const perPage = new Map();
    for (const r of disc) perPage.set(r.page, (perPage.get(r.page) || 0) + 1);
    const cap = Math.round(25 * 0.2);
    const over = [...perPage.entries()].filter(([, n]) => n > cap);
    console.log(
      `  reserved discovery budget             ${disc.length} of ${served.length} served rows ` +
        `(cap ${cap}/page)${over.length ? `   ⚠ OVER CAP on page(s) ${over.map(([p]) => p).join(",")}` : ""}` +
        (disc.some((r) => r.scored) ? "   ⚠ a discovery row carries a score — the cursor is exposed" : "")
    );
  }

  // 2 — Is "For You" actually a discovery feed? Count how much of it comes from
  // authors the viewer already follows. A recommendation surface that only
  // replays the follow graph is a Following tab with extra latency.
  const followed = new Set(
    db.prepare("SELECT following_id AS f FROM follows WHERE follower_id = ?").all(viewerId).map((r) => r.f)
  );
  const fromFollowed = served.filter((r) => followed.has(r.author)).length;
  console.log(
    `  discovery vs follow graph             ${((fromFollowed / Math.max(1, served.length)) * 100).toFixed(1)}% of served rows ` +
      `are from the ${followed.size} authors already followed`
  );

  // 3 — Concentration: how much of the served feed belongs to how few authors.
  const byAuthor = new Map();
  for (const r of served) byAuthor.set(r.author, (byAuthor.get(r.author) || 0) + 1);
  const shares = [...byAuthor.values()].sort((a, b) => b - a);
  const top5 = shares.slice(0, 5).reduce((a, b) => a + b, 0);
  console.log(
    `  creator diversity over ${String(served.length).padEnd(4)} rows      ${byAuthor.size} distinct authors, ` +
      `top 5 hold ${((top5 / Math.max(1, served.length)) * 100).toFixed(1)}% of the feed`
  );

  // 4 — Sponsorship: two identical posts, one paid-boosted, one not. If the
  // boost buys nothing on the main feed they land in the same place.
  const a = "usr_bench_spons_a";
  const b = "usr_bench_spons_b";
  for (const [id, name] of [[a, "Spons A"], [b, "Spons B"]]) {
    db.prepare(
      `INSERT INTO users (id, username, email, password_hash, display_name, role, country_code, created_at, updated_at)
       VALUES (?, ?, ?, 'x', ?, 'user', 'NG', ?, ?)`
    ).run(id, `bench_${id.slice(9)}`, `bench_${id.slice(9)}@example.test`, name, now - 200 * DAY, now);
  }
  const boosted = "pst_bench_boosted";
  const plain = "pst_bench_plain";
  const boostCols = { until: now + 3 * DAY, tier: "72h" };
  db.prepare(
    `INSERT INTO posts (id, author_id, content, post_type, country_code, boosted_until, boost_tier, created_at, updated_at)
     VALUES (?, ?, 'boosted sponsored candidate about music #benchtag2', 'text', 'NG', ?, ?, ?, ?)`
  ).run(boosted, a, boostCols.until, boostCols.tier, now - HOUR, now - HOUR);
  db.prepare(
    `INSERT INTO posts (id, author_id, content, post_type, country_code, created_at, updated_at)
     VALUES (?, ?, 'ordinary organic candidate about music #benchtag2', 'text', 'NG', ?, ?)`
  ).run(plain, b, now - HOUR, now - HOUR);

  const served2 = await walk("/api/feed?tab=foryou", 6, cookie);
  // Whether a row arrived through the organic fairness budget is part of the
  // sponsorship evidence, not a detail: a boosted post holding a discovery slot
  // would mean the budget reserved for creators who cannot pay had become
  // something money can buy.
  const posOf = (id) => {
    const h = served2.find((r) => r.id === id);
    if (!h) return "not served";
    return `page ${h.page} pos ${h.pos}${h.discovery ? " [DISCOVERY SLOT]" : ""}`;
  };
  console.log(`  paid boost on For You                  boosted: ${posOf(boosted)}   |   identical organic: ${posOf(plain)}`);
  const trend = await fetch(`${BASE}/api/feed?tab=trending&limit=25`, { headers: { cookie } }).then((r) => r.json());
  const trendRows = trend.posts || [];
  const inTrend = trendRows.findIndex((r) => r.id === boosted);
  const boostedRow = inTrend >= 0 ? trendRows[inTrend] : null;
  // `boosted_until` has exactly one reader in the product — this scorer — so the
  // boost cannot simply be deleted without leaving people paying for nothing.
  // What has to be true instead is that the placement it buys is DISCLOSED: an
  // unlabelled paid post outranking organic ones is an ad posing as a
  // recommendation.
  const disclosure = !boostedRow
    ? "not in page"
    : Number(boostedRow.promoted || 0) === 1
      ? "labelled PROMOTED — disclosed paid placement"
      : "⚠ UNLABELLED — paid priority presented as organic";
  console.log(
    `  paid boost on Trending                 boosted post at index ${inTrend >= 0 ? inTrend : "not in page"} of 25 · ${disclosure}`
  );

  for (const id of [boosted, plain]) db.prepare("DELETE FROM posts WHERE id = ?").run(id);
  for (const id of [a, b, newbie]) {
    db.prepare("DELETE FROM posts WHERE author_id = ?").run(id);
    db.prepare("DELETE FROM users WHERE id = ?").run(id);
  }
}

// The number that explains the cost: how many rows the ranked path scores to
// produce one page of 25. Every one of them pays the full score expression.
const window = Number(
  db
    .prepare(
      `SELECT COUNT(*) AS c FROM posts p JOIN users u ON u.id = p.author_id
       WHERE u.is_suspended = 0 AND COALESCE(p.flagged_at, 0) = 0
         AND (p.created_at >= ? OR EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = ? AND f.following_id = p.author_id))`
    )
    .get(Date.now() - 30 * DAY, viewerId).c
);
console.log(`\nranked candidate window: ${window} rows scored to serve a 25-row page`);

const ranked = results.find((r) => r.label.startsWith("For You page 1"));
// `window`, not `after.posts - before.posts`: the seeded row counts are read back
// after the bench has already cleaned up behind itself, so that delta reports a
// pool of zero on any run that does not pass --keep. The window above is measured
// while the data is still there, which is the number the headline is claiming.
console.log(
  `\nheadline: ranked For You median ${ranked.median.toFixed(0)} ms over a ` +
    `${window}-post ranked candidate window`
);
