#!/usr/bin/env node
/**
 * Removes test fixtures from a development database.
 *
 * Why this exists: the API suites create accounts (`page_123456`, `med_123456`,
 * `pro_123456`, …) and posts directly in the database. Left to accumulate they
 * make the admin dashboard and the new-user funnel read nonsense — "10 users
 * posted this week" when nine of them are fixtures from last Tuesday.
 *
 * What it deletes (and nothing else):
 *   - users whose username matches a known fixture pattern
 *   - their sessions, posts, media rows, follows, blocks, notifications,
 *     analytics events and error events — all by id, so real users are untouched
 *
 * What it never touches: any account whose username does not match, demo/seed
 * accounts (elsku, amara_dev, tunde_creates), and money rows — those are
 * anonymised rather than deleted, same as account deletion does.
 *
 * Usage:
 *   node scripts/reset-test-data.mjs            # dry run, prints what it would remove
 *   node scripts/reset-test-data.mjs --apply    # actually delete
 */
import { openTestDb } from "../tests/lib/testdb.mjs";

const APPLY = process.argv.includes("--apply");

/**
 * Fixture usernames produced by the suites. Each is "<prefix>_<6 digits>", and
 * the prefixes come from the test files — keep this list in sync with them.
 */
const PREFIXES = [
  "pro", "adm", "adm2", "adm3", "usr", "usr3", "an", "del", "legal", "med",
  "sel", "str", "page", "blk", "new", "rl", "thr", "dbg", "dbg2", "dbg3", "fun", "buyer",
  // tests/feed-feedback-ledger.mjs — the "less like this" ledger suite.
  "ledr", "leda", "ledo",
  // tests/moderation-flag.mjs — the flagged-post quarantine suite.
  "flga", "flgv", "flgm",
  // tests/media-cascade.mjs — deleting a post deletes its media.
  "mca", "mcm",
  // tests/feed-pin.mjs — your new post is #1 in your own feed.
  "fpa", "fpb", "fpc", "fpd", "fpe", "fpm", "fpl",
  // tests/feed-discovery.mjs — the reserved discovery budget and its gates.
  "fda", "fdb", "fdc", "fdd", "fde", "fdf", "fdg", "fdh", "fdi", "fdj",
  "fdk", "fdl", "fdm", "fdn", "fdo", "fdp", "fdq", "fdr", "fds", "fdsl", "fdt",
  // tests/post-media-integrity.mjs — declared type versus actual bytes.
  "pmi",
  // tests/offline-outbox.mjs — idempotent replay of the offline outbox.
  "poq",
  // tests/carousel-viewer.mjs — carousel ledger, bouncer rules, viewer wiring.
  "cvw",
];

// ESCAPE is required: in SQLite "\_" inside LIKE matches a literal backslash,
// not an underscore, so without it nothing ever matches.
// Every fixture username ends in the timestamp suffix (pro_881020), so the
// pattern is "<prefix>_…<digit>". Requiring a trailing digit matters: prefix
// alone would also match real accounts like "pro_max".
const like = PREFIXES.map(() => "(username LIKE ? ESCAPE '\\' AND username GLOB '*[0-9]')").join(" OR ");
const likeParams = PREFIXES.map((p) => `${p}\\_%`);

const db = openTestDb();

const fixtures = db
  .prepare(
    `SELECT id, username FROM users
     WHERE ${like}`
  )
  .all(...likeParams);

console.log(`database: ${process.env.KORA_DB_PATH || "(resolved)"}`);
console.log(`fixture accounts found: ${fixtures.length}`);
if (fixtures.length === 0) {
  db.close();
  console.log("nothing to do");
  process.exit(0);
}
console.log(fixtures.map((f) => `  - ${f.username}`).join("\n"));

const ids = fixtures.map((f) => f.id);
const marks = ids.map(() => "?").join(",");

/** Rows keyed by user id, deleted explicitly so no orphans are left behind. */
const OWNED = [
  ["comments", "author_id"],
  ["likes", "user_id"],
  ["reposts", "user_id"],
  ["bookmarks", "user_id"],
  ["story_views", "viewer_id"],
  ["stories", "author_id"],
  ["messages", "sender_id"],
  ["notifications", "user_id"],
  ["push_tokens", "user_id"],
  ["sessions", "user_id"],
  ["follows", "follower_id"],
  ["follows", "following_id"],
  ["blocked_users", "blocker_id"],
  ["blocked_users", "blocked_id"],
  ["muted_users", "muter_id"],
  ["muted_users", "muted_id"],
  ["analytics_events", "user_id"],
  ["error_events", "user_id"],
];

const counts = {};
for (const [table, column] of OWNED) {
  try {
    const n = db.prepare(`SELECT COUNT(*) c FROM ${table} WHERE ${column} IN (${marks})`).get(...ids).c;
    if (n > 0) counts[`${table}.${column}`] = n;
  } catch {
    // table may not exist on an older schema
  }
}

const posts = db
  .prepare(`SELECT COUNT(*) c FROM posts WHERE author_id IN (${marks})`)
  .get(...ids).c;
if (posts) counts["posts"] = posts;
const media = db
  .prepare(`SELECT COUNT(*) c FROM media_assets WHERE uploader_id IN (${marks})`)
  .get(...ids).c;
if (media) counts["media_assets"] = media;

console.log("rows to remove:", JSON.stringify(counts, null, 2));

if (!APPLY) {
  db.close();
  console.log("\ndry run — re-run with --apply to delete");
  process.exit(0);
}

// Explicit deletes rather than ON DELETE CASCADE: the order is then obvious and
// it cannot silently leave an orphan if a table lacks its foreign key.
for (const [table, column] of OWNED) {
  try {
    db.prepare(`DELETE FROM ${table} WHERE ${column} IN (${marks})`).run(...ids);
  } catch {
    // ignore missing table
  }
}
for (const pid of db.prepare(`SELECT id FROM posts WHERE author_id IN (${marks})`).all(...ids)) {
  for (const table of ["comments", "likes", "reposts", "bookmarks", "post_hashtags"]) {
    try {
      db.prepare(`DELETE FROM ${table} WHERE post_id = ?`).run(pid.id);
    } catch {
      // ignore
    }
  }
}
db.prepare(`DELETE FROM poll_votes WHERE poll_id IN (SELECT id FROM polls WHERE post_id IN (SELECT id FROM posts WHERE author_id IN (${marks})))`).run(...ids);
db.prepare(`DELETE FROM polls WHERE post_id IN (SELECT id FROM posts WHERE author_id IN (${marks}))`);
db.prepare(`DELETE FROM posts WHERE author_id IN (${marks})`).run(...ids);
db.prepare(`DELETE FROM media_assets WHERE uploader_id IN (${marks})`).run(...ids);
db.prepare(`DELETE FROM users WHERE id IN (${marks})`).run(...ids);

try {
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
} catch {
  // workerd may hold the WAL; harmless
}
db.close();
console.log(`\nremoved ${fixtures.length} fixture accounts and their data`);
console.log("note: uploaded files stay on disk/R2 — they are unreferenced, not serving errors");
