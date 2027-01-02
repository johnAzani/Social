/**
 * The two background polls must stop re-downloading unchanged payloads.
 *
 * Measured before this tranche (400-conversation-scale fixtures, local):
 * GET /api/conversations — 75.5ms median, 33.7KB — every 4s while the Chats
 * tab is watched; GET /api/notifications — 30.4ms, 20.6KB — every 30s for
 * the badge. In the overwhelmingly common case nothing changed since the
 * last poll, and the client JSON-diffs the body away. Both endpoints now
 * answer a poll that echoes its ETag with a 304 when — and only when — a
 * token built from a strict SUPERSET of the payload's inputs is unchanged:
 *
 *   conversations: my memberships+flags, every other member's read cursor
 *     and user row (name/avatar/last-seen), the live typing set, the newest
 *     message mutation stamp across my conversations, my newest
 *     delete-for-me stamp, and the unviewed-story ring counts. My OWN user
 *     row is deliberately excluded — my heartbeat would bust the token every
 *     20s while changing nothing in my list.
 *   notifications: count/read-sum/newest over the same type-filtered set the
 *     payload serves ('message' rows excluded, exactly as the route does),
 *     the actors' display rows for the newest 50, and my follows stamp
 *     (the payload's actor_is_followed flag). A chat-message notification
 *     therefore does NOT bust the etag — chat alerts ride the chat poll.
 *
 * A 304 is only ever answered on a token match, and the client refetches in
 * full on any mismatch, on first load, on user switch, and after its own
 * mutations (which move the token by construction). Staleness can therefore
 * only come from a token input somebody forgot — which is what the
 * bust-checks below pin, one per input class.
 *
 * Layers: live API for the conditional contract; source pins for the client
 * wiring a headless test cannot tap.
 *
 * Run: npm run test:conditional-polls   (needs the server on :3000)
 */

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { openTestDb } from "./lib/testdb.mjs";

const BASE = process.env.KORA_BASE || "http://127.0.0.1:3000";
const DAY = 24 * 60 * 60 * 1000;

const rand = (n = 6) => Math.random().toString(36).slice(2, 2 + n);
const created = { users: [], conversations: [] };

function db() {
  return openTestDb();
}

process.on("exit", () => {
  try {
    const d = db();
    for (const id of created.conversations) {
      d.prepare("DELETE FROM typing_state WHERE conversation_id = ?").run(id);
      d.prepare("DELETE FROM messages WHERE conversation_id = ?").run(id);
      d.prepare("DELETE FROM conversation_members WHERE conversation_id = ?").run(id);
      d.prepare("DELETE FROM conversations WHERE id = ?").run(id);
    }
    d.prepare("DELETE FROM notifications WHERE user_id IN (SELECT id FROM users WHERE id LIKE 'usr_cp_%')").run();
    d.prepare("DELETE FROM stories WHERE author_id LIKE 'usr_cp_%'").run();
    for (const id of created.users) {
      d.prepare("DELETE FROM sessions WHERE user_id = ?").run(id);
      d.prepare("DELETE FROM users WHERE id = ?").run(id);
    }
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
    /* 304s have no body to parse */
  }
  return { status: res.status, etag: res.headers.get("etag"), text, data };
}

function makeUser(prefix) {
  const d = db();
  const now = Date.now();
  const id = `usr_cp_${prefix}_${rand()}`;
  const username = `cp_${prefix}_${rand(6)}`;
  try {
    d.prepare(
      `INSERT INTO users (id, username, email, password_hash, display_name, avatar_url, role, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'user', ?, ?)`
    ).run(id, username, `${username}@example.test`, "x", `${prefix} Tester`, `https://img.test/${id}.png`, now, now);
    const raw = `tok_${rand(12)}${rand(12)}`;
    d.prepare("INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?)")
      .run(`ses_cp_${rand()}`, id, createHash("sha256").update(raw).digest("hex"), now, now + DAY);
    created.users.push(id);
    return { id, cookie: `kora_session=${raw}` };
  } finally {
    d.close();
  }
}

/** A conversation written straight into the ledger, members attached. */
function makeConv(memberIds, { isGroup = false, title = "" } = {}) {
  const d = db();
  const now = Date.now();
  const id = `cnv_cp_${rand()}`;
  try {
    d.prepare(
      "INSERT INTO conversations (id, is_group, title, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)"
    ).run(id, isGroup ? 1 : 0, title, memberIds[0], now, now);
    for (const u of memberIds) {
      d.prepare("INSERT INTO conversation_members (conversation_id, user_id, joined_at) VALUES (?, ?, ?)").run(id, u, now);
    }
    created.conversations.push(id);
    return id;
  } finally {
    d.close();
  }
}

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

const me = makeUser("me");
const peer = makeUser("peer");
const third = makeUser("third");
const dmId = makeConv([me.id, peer.id]);
const grpId = makeConv([me.id, peer.id, third.id], { isGroup: true, title: "CP Group" });

console.log("\nConversations: the 4s list poll answers 304 when nothing moved");
let convEtag = "";
await check("a full list load hands back an ETag", async () => {
  const r = await apiRaw("/api/conversations", {}, me.cookie);
  assert.equal(r.status, 200);
  assert.ok(r.etag, "ETag header must be present on the 200");
  assert.ok(Array.isArray(r.data.conversations));
  convEtag = r.etag;
});

await check("an unchanged list answers 304 with an empty body", async () => {
  const r = await apiRaw("/api/conversations", { headers: { "if-none-match": convEtag } }, me.cookie);
  assert.equal(r.status, 304);
  assert.equal(r.text, "");
});

await check("a new message from the peer busts the etag (and hands back a fresh one)", async () => {
  const sent = await apiRaw(`/api/conversations/${dmId}/messages`, { method: "POST", body: { content: "ping for etag" } }, peer.cookie);
  assert.ok(sent.status === 200 || sent.status === 201, sent.text.slice(0, 200));
  const r = await apiRaw("/api/conversations", { headers: { "if-none-match": convEtag } }, me.cookie);
  assert.equal(r.status, 200);
  assert.ok(r.etag && r.etag !== convEtag, "the 200 must carry the new validator");
  convEtag = r.etag;
});

await check("the re-based etag 304s again", async () => {
  const r = await apiRaw("/api/conversations", { headers: { "if-none-match": convEtag } }, me.cookie);
  assert.equal(r.status, 304);
});

await check("a live typing heartbeat busts the etag", async () => {
  const t = await apiRaw(`/api/conversations/${dmId}/typing`, { method: "POST", body: { mode: "text" } }, peer.cookie);
  assert.equal(t.status, 200, t.text.slice(0, 200));
  // Pin the row alive irrespective of TTL/scheduling luck: expiry itself is
  // proven by the next check's DB delete.
  const d = db();
  try {
    d.prepare("UPDATE typing_state SET expires_at = ? WHERE conversation_id = ? AND user_id = ?").run(Date.now() + 60_000, dmId, peer.id);
  } finally {
    d.close();
  }
  const r = await apiRaw("/api/conversations", { headers: { "if-none-match": convEtag } }, me.cookie);
  assert.equal(r.status, 200);
  convEtag = r.etag;
});

await check("the typing indicator lapsing (row gone) busts the etag", async () => {
  const d = db();
  try {
    d.prepare("DELETE FROM typing_state WHERE conversation_id = ? AND user_id = ?").run(dmId, peer.id);
  } finally {
    d.close();
  }
  const r = await apiRaw("/api/conversations", { headers: { "if-none-match": convEtag } }, me.cookie);
  assert.equal(r.status, 200, "the list must stop saying 'typing…' within one poll of the lapse");
  convEtag = r.etag;
});

await check("the peer reading my message (their cursor moves) busts the etag", async () => {
  const read = await apiRaw(`/api/conversations/${dmId}/messages`, {}, peer.cookie);
  assert.equal(read.status, 200);
  const r = await apiRaw("/api/conversations", { headers: { "if-none-match": convEtag } }, me.cookie);
  assert.equal(r.status, 200, "others_read_at feeds the row's read tick — a moved cursor must revalidate");
  convEtag = r.etag;
});

await check("my own pin flag flipping busts the etag", async () => {
  const d = db();
  try {
    d.prepare("UPDATE conversation_members SET is_pinned = 1 WHERE conversation_id = ? AND user_id = ?").run(dmId, me.id);
  } finally {
    d.close();
  }
  const r = await apiRaw("/api/conversations", { headers: { "if-none-match": convEtag } }, me.cookie);
  assert.equal(r.status, 200);
  convEtag = r.etag;
});

await check("the peer changing their avatar busts the etag", async () => {
  const d = db();
  try {
    d.prepare("UPDATE users SET avatar_url = ? WHERE id = ?").run(`https://img.test/${peer.id}-v2.png`, peer.id);
  } finally {
    d.close();
  }
  const r = await apiRaw("/api/conversations", { headers: { "if-none-match": convEtag } }, me.cookie);
  assert.equal(r.status, 200, "peer_name/peer_avatar are payload — their source rows belong in the token");
  convEtag = r.etag;
});

await check("a peer's unviewed story (the list ring) busts the etag", async () => {
  const d = db();
  const now = Date.now();
  try {
    d.prepare("INSERT INTO stories (id, author_id, expires_at, created_at) VALUES (?, ?, ?, ?)").run(
      `sty_cp_${rand()}`,
      peer.id,
      now + DAY,
      now
    );
  } finally {
    d.close();
  }
  const r = await apiRaw("/api/conversations", { headers: { "if-none-match": convEtag } }, me.cookie);
  assert.equal(r.status, 200, "peer_status_unviewed is payload — the rings belong in the token");
  convEtag = r.etag;
});

await check("and the re-based etag 304s once more", async () => {
  const r = await apiRaw("/api/conversations", { headers: { "if-none-match": convEtag } }, me.cookie);
  assert.equal(r.status, 304);
});

console.log("\nConversations presence: heartbeats must not churn the token");

await check("a peer heartbeat INSIDE the online window does not bust the etag", async () => {
  // Presence churn, measured: with the raw last_seen_at in the token, ONE
  // peer refreshing between polls dropped the 304 hit-rate to 0/40 — every
  // active contact heartbeats, so the token must carry the DERIVED flags
  // the payload renders (online now / delivered), never the raw stamp.
  const d = db();
  try {
    d.prepare("UPDATE users SET last_seen_at = ? WHERE id = ?").run(Date.now() - 10_000, peer.id);
  } finally {
    d.close();
  }
  const base = await apiRaw("/api/conversations", {}, me.cookie);
  assert.equal(base.status, 200);
  convEtag = base.etag;
  const d2 = db();
  try {
    d2.prepare("UPDATE users SET last_seen_at = ? WHERE id = ?").run(Date.now(), peer.id);
  } finally {
    d2.close();
  }
  const r = await apiRaw("/api/conversations", { headers: { "if-none-match": convEtag } }, me.cookie);
  assert.equal(r.status, 304, "still online, same flags — a fresher heartbeat changes nothing the list renders");
});

await check("the peer crossing OUT of the online window busts the etag", async () => {
  const d = db();
  try {
    d.prepare("UPDATE users SET last_seen_at = ? WHERE id = ?").run(Date.now() - 180_000, peer.id);
  } finally {
    d.close();
  }
  const r = await apiRaw("/api/conversations", { headers: { "if-none-match": convEtag } }, me.cookie);
  assert.equal(r.status, 200, "peer_online flips to false — the row's presence must refresh");
  convEtag = r.etag;
});

await check("the peer coming back ONLINE busts the etag", async () => {
  const d = db();
  try {
    d.prepare("UPDATE users SET last_seen_at = ? WHERE id = ?").run(Date.now(), peer.id);
  } finally {
    d.close();
  }
  const r = await apiRaw("/api/conversations", { headers: { "if-none-match": convEtag } }, me.cookie);
  assert.equal(r.status, 200);
  convEtag = r.etag;
});

await check("presence short of my message's moment does not bust; crossing it (delivered) does", async () => {
  const sent = await apiRaw(`/api/conversations/${dmId}/messages`, { method: "POST", body: { content: "delivered-flip probe" } }, me.cookie);
  assert.ok(sent.status === 200 || sent.status === 201, sent.text.slice(0, 200));
  const headAt = Number(sent.data?.message?.created_at || 0);
  assert.ok(headAt > 0, "the send response must carry the head timestamp");
  const base = await apiRaw("/api/conversations", {}, me.cookie);
  assert.equal(base.status, 200);
  convEtag = base.etag;
  const d = db();
  try {
    // Still online, still seen-before-my-message: delivered stays false.
    d.prepare("UPDATE users SET last_seen_at = ? WHERE id = ?").run(headAt - 5_000, peer.id);
  } finally {
    d.close();
  }
  const still = await apiRaw("/api/conversations", { headers: { "if-none-match": convEtag } }, me.cookie);
  assert.equal(still.status, 304, "online and not-yet-delivered before and after — nothing rendered changed");
  const d2 = db();
  try {
    d2.prepare("UPDATE users SET last_seen_at = ? WHERE id = ?").run(headAt, peer.id);
  } finally {
    d2.close();
  }
  const flipped = await apiRaw("/api/conversations", { headers: { "if-none-match": convEtag } }, me.cookie);
  assert.equal(flipped.status, 200, "others_seen_at crosses my head message — the grey tick must flip");
  convEtag = flipped.etag;
});

await check("and the presence-refined etag 304s once more", async () => {
  const r = await apiRaw("/api/conversations", { headers: { "if-none-match": convEtag } }, me.cookie);
  assert.equal(r.status, 304);
});

console.log("\nNotifications: the 30s badge poll answers 304 when nothing moved");
// Seed two social notifications for me (actor = peer).
const seededIds = [];
{
  const d = db();
  const now = Date.now();
  try {
    for (let i = 0; i < 2; i++) {
      const nid = `ntf_cp_${rand(10)}`;
      seededIds.push(nid);
      d.prepare(
        "INSERT INTO notifications (id, user_id, actor_id, type, entity_id, message, is_read, created_at) VALUES (?, ?, ?, 'like', '', ?, 0, ?)"
      ).run(nid, me.id, peer.id, `seeded ${i}`, now - (2 - i) * 1000);
    }
  } finally {
    d.close();
  }
}

let notifEtag = "";
await check("a full notifications load hands back an ETag", async () => {
  const r = await apiRaw("/api/notifications", {}, me.cookie);
  assert.equal(r.status, 200);
  assert.ok(r.etag, "ETag header must be present on the 200");
  assert.ok(Array.isArray(r.data.notifications));
  notifEtag = r.etag;
});

await check("an unchanged inbox answers 304 with an empty body", async () => {
  const r = await apiRaw("/api/notifications", { headers: { "if-none-match": notifEtag } }, me.cookie);
  assert.equal(r.status, 304);
  assert.equal(r.text, "");
});

await check("a new social notification busts the etag", async () => {
  const d = db();
  try {
    d.prepare(
      "INSERT INTO notifications (id, user_id, actor_id, type, entity_id, message, is_read, created_at) VALUES (?, ?, ?, 'like', '', 'fresh like', 0, ?)"
    ).run(`ntf_cp_${rand(10)}`, me.id, peer.id, Date.now());
  } finally {
    d.close();
  }
  const r = await apiRaw("/api/notifications", { headers: { "if-none-match": notifEtag } }, me.cookie);
  assert.equal(r.status, 200);
  assert.ok(r.etag && r.etag !== notifEtag);
  notifEtag = r.etag;
});

await check("a chat-message notification does NOT bust the etag", async () => {
  const d = db();
  try {
    d.prepare(
      "INSERT INTO notifications (id, user_id, actor_id, type, entity_id, message, is_read, created_at) VALUES (?, ?, ?, 'message', ?, 'chat ping', 0, ?)"
    ).run(`ntf_cp_${rand(10)}`, me.id, peer.id, dmId, Date.now());
  } finally {
    d.close();
  }
  const r = await apiRaw("/api/notifications", { headers: { "if-none-match": notifEtag } }, me.cookie);
  assert.equal(r.status, 304, "message-type rows are excluded from this payload and its token alike");
});

await check("marking one read (API) busts the etag", async () => {
  const m = await apiRaw("/api/notifications", { method: "PATCH", body: { id: seededIds[0] } }, me.cookie);
  assert.equal(m.status, 200, m.text.slice(0, 200));
  const r = await apiRaw("/api/notifications", { headers: { "if-none-match": notifEtag } }, me.cookie);
  assert.equal(r.status, 200, "read state is payload — the panel must re-render");
  notifEtag = r.etag;
});

await check("the actor changing their avatar busts the etag", async () => {
  const d = db();
  try {
    d.prepare("UPDATE users SET avatar_url = ? WHERE id = ?").run(`https://img.test/${peer.id}-v3.png`, peer.id);
  } finally {
    d.close();
  }
  const r = await apiRaw("/api/notifications", { headers: { "if-none-match": notifEtag } }, me.cookie);
  assert.equal(r.status, 200, "actor_avatar is payload — actor rows belong in the token");
  notifEtag = r.etag;
});

await check("and the re-based notifications etag 304s once more", async () => {
  const r = await apiRaw("/api/notifications", { headers: { "if-none-match": notifEtag } }, me.cookie);
  assert.equal(r.status, 304);
});

console.log("\nClient wiring: both pollers speak conditional GET");
const appSrc = readFileSync(new URL("../src/components/ElskuApp.tsx", import.meta.url), "utf8");

await check("the app shell stores a validator per poller and sends If-None-Match", () => {
  const hits = appSrc.match(/if-none-match/gi) || [];
  assert.ok(hits.length >= 2, `expected If-None-Match in BOTH loaders, found ${hits.length}`);
  assert.match(appSrc, /convsEtagRef/, "conversations validator ref must exist");
  assert.match(appSrc, /notifEtagRef/, "notifications validator ref must exist");
});

await check("the app shell treats 304 as 'no change', not as failure, in both loaders", () => {
  const hits = appSrc.match(/status === 304/g) || [];
  assert.ok(hits.length >= 2, `expected an explicit 304 branch in BOTH loaders, found ${hits.length}`);
});

await check("message_deletions is indexed by user for the conversations token", () => {
  const dbSrc = readFileSync(new URL("../src/lib/db.ts", import.meta.url), "utf8");
  assert.match(dbSrc, /idx_message_deletions_user/, "the token's per-user MAX(deleted_at) needs a user-leading index");
});

console.log(`\n  ${passed} passed, ${failed} failed`);
if (failed > 0) {
  console.log("\nCONDITIONAL POLLS BROKEN");
  process.exit(1);
}
console.log("\nCONDITIONAL POLLS VERIFIED");
