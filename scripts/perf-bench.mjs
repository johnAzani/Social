// Performance bench: measures the exact query shapes the 2026-12 perf pass
// changed, old vs new, on a scratch database seeded to phone-realistic scale.
//
// Run: node scripts/perf-bench.mjs
//
// It prints milliseconds per shape so a regression is a number, not a vibe:
//   1. the chat list's head-message fetch — five correlated
//      `ORDER BY created_at DESC LIMIT 1` descents per row plus a
//      string-concat media join (old) vs one LEFT JOIN descent and a
//      primary-key seek for the duration (new);
//   2. the list's member join on `conversation_members.user_id` with and
//      without idx_conv_members_user (that join runs on every 4s poll);
//   3. the feed's per-row like/repost counts with and without
//      idx_likes_post / idx_reposts_post (both PKs are keyed on the other
//      side of the lookup);
//   4. the tag feed's match on post_hashtags.hashtag_id, same story.
//
// The schema below mirrors the real tables' keys and the one index the real
// schema gives messages (idx_messages_conv), so the deltas are attributable
// to the shapes alone. Nothing touches the app or its database.
import { DatabaseSync } from "node:sqlite";

const db = new DatabaseSync(":memory:");
const all = (sql, ...p) => db.prepare(sql).all(...p);
const run = (sql, ...p) => db.prepare(sql).run(...p);

const USERS = 60;
const CONVS = 150;
const MSGS_PER_CONV = 40;
const POSTS = 3000;


function ms(fn) {
  fn(); // warm: statement prepare + page cache
  const t0 = process.hrtime.bigint();
  fn();
  return Number(process.hrtime.bigint() - t0) / 1e6;
}
const record = (name, value) => console.log(`  ${value.toFixed(1).padStart(8)} ms  ${name}`);

// ── schema: keys and the messages index exactly as shipped ─────────────────
db.exec(`
CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT, display_name TEXT, created_at INTEGER);
CREATE TABLE conversations (id TEXT PRIMARY KEY, created_at INTEGER, updated_at INTEGER);
CREATE TABLE conversation_members (
  conversation_id TEXT NOT NULL, user_id TEXT NOT NULL, last_read_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (conversation_id, user_id));
CREATE TABLE messages (
  id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, sender_id TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '', media_url TEXT DEFAULT '', media_mime TEXT DEFAULT '',
  created_at INTEGER NOT NULL);
CREATE INDEX idx_messages_conv ON messages(conversation_id, created_at ASC);
CREATE TABLE media_assets (id TEXT PRIMARY KEY, duration_ms INTEGER NOT NULL DEFAULT 0);
CREATE TABLE posts (id TEXT PRIMARY KEY, author_id TEXT NOT NULL, content TEXT, created_at INTEGER, updated_at INTEGER);
CREATE TABLE likes (user_id TEXT NOT NULL, post_id TEXT NOT NULL, created_at INTEGER, PRIMARY KEY (user_id, post_id));
CREATE TABLE reposts (user_id TEXT NOT NULL, post_id TEXT NOT NULL, created_at INTEGER, PRIMARY KEY (user_id, post_id));
CREATE TABLE hashtags (id TEXT PRIMARY KEY, tag TEXT NOT NULL, post_count INTEGER NOT NULL DEFAULT 0);
CREATE TABLE post_hashtags (post_id TEXT NOT NULL, hashtag_id TEXT NOT NULL, PRIMARY KEY (post_id, hashtag_id));
`);

// ── seed ────────────────────────────────────────────────────────────────────
console.log("seeding…");
run("BEGIN");
const insUser = db.prepare("INSERT INTO users (id, username, display_name, created_at) VALUES (?, ?, ?, ?)");
for (let i = 0; i < USERS; i++) insUser.run(`u${i}`, `user${i}`, `User ${i}`, Date.now());
const reader = "u0";
const insConv = db.prepare("INSERT INTO conversations (id, created_at, updated_at) VALUES (?, ?, ?)");
const insMember = db.prepare("INSERT INTO conversation_members (conversation_id, user_id, last_read_at) VALUES (?, ?, 0)");
const insMsg = db.prepare("INSERT INTO messages (id, conversation_id, sender_id, content, created_at) VALUES (?, ?, 'u1', ?, ?)");
for (let c = 0; c < CONVS; c++) {
  const cid = `c${c}`;
  insConv.run(cid, Date.now(), Date.now() + c);
  insMember.run(cid, reader);
  insMember.run(cid, `u${1 + (c % (USERS - 1))}`);
  for (let m = 0; m < MSGS_PER_CONV; m++) {
    insMsg.run(`${cid}m${m}`, cid, `message body number ${m} with some realistic length to it`, Date.now() - (MSGS_PER_CONV - m) * 60000);
  }
}
const insPost = db.prepare("INSERT INTO posts (id, author_id, content, created_at, updated_at) VALUES (?, ?, 'post content', ?, ?)");
const insTag = db.prepare("INSERT OR IGNORE INTO post_hashtags (post_id, hashtag_id) VALUES (?, ?)");
for (let h = 0; h < 3; h++) run("INSERT OR IGNORE INTO hashtags (id, tag, post_count) VALUES (?, ?, 100)", `tag${h}`, `tag${h}`);
// 10 distinct likers and 3 distinct reposters per post: the pair is the PRIMARY
// KEY, so a naive `l % USERS / l % POSTS` loop collapses to USERS distinct
// pairs and silently seeds a tenth of the intended table.
const insLike = db.prepare("INSERT INTO likes (user_id, post_id, created_at) VALUES (?, ?, ?)");
const insRepost = db.prepare("INSERT INTO reposts (user_id, post_id, created_at) VALUES (?, ?, ?)");
for (let p = 0; p < POSTS; p++) {
  insPost.run(`p${p}`, `u${p % USERS}`, Date.now() - p * 1000, Date.now() - p * 1000);
  for (let h = 0; h < 3; h++) insTag.run(`p${p}`, `tag${h}`);
  for (let k = 0; k < 10; k++) insLike.run(`u${(p + k * 61) % USERS}`, `p${p}`, Date.now());
  for (let k = 0; k < 3; k++) insRepost.run(`u${(p + 31 + k * 61) % USERS}`, `p${p}`, Date.now());
}
// Conversations the reader is NOT in: the member join filters on user_id, so
// only rows it must skip make the missing index cost anything. A members table
// with only the reader's own rows would "prove" nothing.
const OTHER_CONVS = 20000;
for (let c = 0; c < OTHER_CONVS; c++) {
  insConv.run(`x${c}`, Date.now(), Date.now());
  insMember.run(`x${c}`, `u${1 + (c % (USERS - 1))}`);
  insMember.run(`x${c}`, `u${1 + ((c + 7) % (USERS - 1))}`);
}
const insAsset = db.prepare("INSERT INTO media_assets (id, duration_ms) VALUES (?, 42000)");
const updMsg = db.prepare("UPDATE messages SET media_url = ?, media_mime = 'audio/mp4' WHERE id = ?");
for (let a = 0; a < CONVS; a++) {
  insAsset.run(`ma${a}`);
  updMsg.run(`/api/media/ma${a}`, `c${a}m${MSGS_PER_CONV - 1}`);
}
run("COMMIT");
const counts = db
  .prepare("SELECT (SELECT COUNT(*) FROM messages) m, (SELECT COUNT(*) FROM likes) l, (SELECT COUNT(*) FROM posts) p, (SELECT COUNT(*) FROM media_assets) ma")
  .get();
console.log(`seeded: ${counts.m} messages, ${counts.l} likes, ${counts.p} posts, ${counts.ma} media assets\n`);

// ── 1. head message: five descents + concat join vs one join + PK seek ─────
const OLD_HEAD = `SELECT c.id,
  (SELECT m.content FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) a,
  (SELECT m.media_mime FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) b,
  (SELECT m.created_at FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) d,
  (SELECT m.sender_id FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) e,
  (SELECT ma.duration_ms FROM messages m JOIN media_assets ma ON m.media_url = '/api/media/' || ma.id
    WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) f
  FROM conversations c JOIN conversation_members cm ON cm.conversation_id = c.id AND cm.user_id = ?`;
const NEW_HEAD = `SELECT c.id, lm.content a, lm.media_mime b, lm.created_at d, lm.sender_id e,
  (SELECT ma.duration_ms FROM media_assets ma WHERE lm.media_url LIKE '/api/media/%' AND ma.id = substr(lm.media_url, 12)) f
  FROM conversations c JOIN conversation_members cm ON cm.conversation_id = c.id AND cm.user_id = ?
  LEFT JOIN messages lm ON lm.id = (SELECT m2.id FROM messages m2 WHERE m2.conversation_id = c.id ORDER BY m2.created_at DESC LIMIT 1)`;

console.log("1. chat-list head message (150 conversations × 40 messages):");
record("old: 5 correlated descents + concat join per row", ms(() => all(OLD_HEAD, reader)));
record("new: one LEFT JOIN descent, PK-seek duration", ms(() => all(NEW_HEAD, reader)));

// ── 2. member join on user_id, with and without its index ──────────────────
const MEMBER_JOIN = `SELECT COUNT(*) n FROM conversations c JOIN conversation_members cm ON cm.conversation_id = c.id AND cm.user_id = ?`;
console.log("\n2. 'my conversations' join on conversation_members.user_id:");
run("CREATE INDEX idx_conv_members_user ON conversation_members(user_id, conversation_id)");
record("with    idx_conv_members_user", ms(() => all(MEMBER_JOIN, reader)));
run("DROP INDEX idx_conv_members_user");
record("without (full scan, as shipped before)", ms(() => all(MEMBER_JOIN, reader)));
run("CREATE INDEX idx_conv_members_user ON conversation_members(user_id, conversation_id)");

// ── 3. feed per-row like / repost counts ───────────────────────────────────
const FEED_COUNTS = `SELECT p.id,
   (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id) lc,
   (SELECT COUNT(*) FROM reposts r WHERE r.post_id = p.id) rc
   FROM posts p ORDER BY p.created_at DESC LIMIT 20`;
console.log("\n3. feed page: per-row like+repost counts (20 rows, 30k likes):");
run("CREATE INDEX idx_likes_post ON likes(post_id, user_id)");
run("CREATE INDEX idx_reposts_post ON reposts(post_id, user_id)");
record("with    idx_likes_post / idx_reposts_post", ms(() => all(FEED_COUNTS)));
run("DROP INDEX idx_likes_post");
run("DROP INDEX idx_reposts_post");
record("without (full scan per row, as before)", ms(() => all(FEED_COUNTS)));

// ── 4. tag feed lookup by hashtag_id ───────────────────────────────────────
const TAG_FEED = `SELECT COUNT(*) n FROM post_hashtags ph WHERE ph.hashtag_id = 'tag1'`;
console.log("\n4. tag feed match on post_hashtags.hashtag_id (9k rows):");
run("CREATE INDEX idx_post_hashtags_tag ON post_hashtags(hashtag_id, post_id)");
record("with    idx_post_hashtags_tag", ms(() => all(TAG_FEED)));
run("DROP INDEX idx_post_hashtags_tag");
record("without (full scan)", ms(() => all(TAG_FEED)));

console.log("\nbench complete.");
