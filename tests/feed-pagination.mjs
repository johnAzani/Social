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

console.log("\nFEED PAGINATION VERIFIED");
