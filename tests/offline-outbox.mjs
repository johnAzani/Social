/**
 * The offline outbox is a distributed system wearing a localStorage costume.
 *
 * Elsku already shipped an outbox (src/lib/offlineCache.ts): queue text while
 * offline, replay it on the `online` event. Measured against the rules this
 * product now holds itself to — idempotency keys, retry with backoff and
 * jitter, acknowledgement, server-side deduplication, crash recovery, never
 * lose local content unknowingly — the old one failed in the dangerous places:
 *
 *   1. NO IDEMPOTENCY KEY. The flush POSTed content only. A retry whose
 *      response died in transit (the commonest failure on a flaky link) became
 *      a second, duplicate message in your friend's chat.
 *   2. 4xx DROPPED MESSAGES IN SILENCE. The flush kept an item only on 5xx or
 *      network error; a 401 (session expired while you were offline — the
 *      normal case after a day abroad) or a 403 (you were blocked, the group
 *      went admin-only) deleted your message without a word anywhere.
 *   3. NO BACKOFF, NO CAP, NO LOCK. Every `online` event replays everything at
 *      full speed; two tabs flush at once; nothing ever gives up or explains.
 *   4. QUEUED MESSAGES WERE INVISIBLE. No pending bubble, no tick state — a
 *      toast was the only proof your words existed, until the flush succeeded
 *      maybe minutes later. WhatsApp shows the bubble with a clock the moment
 *      you tap send; that immediate reflection is the offline-first contract.
 *   5. MEDIA OFFLINE VANISHED SILENTLY. The queue branch required text, so a
 *      photo tapped send while offline fell through every branch and died
 *      without a toast, keeping or clearing the composer by accident.
 *   6. STORAGE FAILURE LIED. A full phone made the outbox write throw, the
 *      catch swallowed it, and the toast still said "Saved offline".
 *
 * So the outbox became a queue with a state machine, and the server became the
 * deduplicating authority: every queued message carries a client-generated
 * idempotency key (`client_id`), the messages route answers a replay with the
 * row it already wrote, and nothing local is ever deleted except by an ack or
 * by the person who wrote it.
 *
 * Layers: live API for the dedup contract; node unit for the backoff maths;
 * source pins for the state machine and the bubbles a headless test cannot tap.
 *
 * Run: npm run test:offline-outbox   (needs the server on :3000)
 */

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { register } from "node:module";

register("./lib/tsx-loader.mjs", import.meta.url);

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
    for (const id of created.conversations) d.prepare("DELETE FROM conversations WHERE id = ?").run(id);
    for (const id of created.users) {
      d.prepare("DELETE FROM sessions WHERE user_id = ?").run(id);
      d.prepare("DELETE FROM users WHERE id = ?").run(id);
    }
    d.close();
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
       VALUES (?, ?, ?, ?, ?, 'user', ?, ?)`
    ).run(id, username, `${username}@example.test`, "x", `${prefix} Tester`, now, now);
    const raw = `tok_${rand(12)}${rand(12)}`;
    d.prepare("INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?)").run(
      `ses_${prefix}_${rand()}`,
      id,
      createHash("sha256").update(raw).digest("hex"),
      now,
      now + DAY
    );
    created.users.push(id);
    return { id, cookie: `kora_session=${raw}` };
  } finally {
    d.close();
  }
}

/** A DM conversation between two members, written straight into the ledger. */
function makeConversation(a, b) {
  const d = db();
  const now = Date.now();
  const id = `cnv_poq_${rand()}`;
  try {
    d.prepare("INSERT INTO conversations (id, is_group, created_by, created_at, updated_at) VALUES (?, 0, ?, ?, ?)").run(
      id,
      a,
      now,
      now
    );
    for (const u of [a, b]) {
      d.prepare("INSERT INTO conversation_members (conversation_id, user_id, joined_at) VALUES (?, ?, ?)").run(id, u, now);
    }
    created.conversations.push(id);
    return id;
  } finally {
    d.close();
  }
}

function messageRows(convId) {
  const d = db();
  try {
    return d.prepare("SELECT id, sender_id, client_id, content FROM messages WHERE conversation_id = ?").all(convId);
  } finally {
    d.close();
  }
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

const alice = makeUser("poq");
const bob = makeUser("poq");
const conv = makeConversation(alice.id, bob.id);

// ─────────────────────────────────────────────────────────────────────────────
console.log("\nThe idempotency contract: a retry is not a second message");

await check("replaying the same client_id returns the row already written", async () => {
  const clientId = `poq_${rand(10)}`;
  const first = await api(
    `/api/conversations/${conv}/messages`,
    { method: "POST", body: { content: "queued once", client_id: clientId } },
    alice.cookie
  );
  assert.equal(first.status, 201, `first send must create, got ${first.status}`);
  const second = await api(
    `/api/conversations/${conv}/messages`,
    { method: "POST", body: { content: "queued once", client_id: clientId } },
    alice.cookie
  );
  assert.ok(second.status === 200 || second.status === 201, `replay must ack, got ${second.status}`);
  assert.equal(second.data.deduped, true, "a replay must say it was deduped");
  assert.equal(second.data.message?.id, first.data.message?.id, "a replay must return the SAME row");
  const rows = messageRows(conv).filter((r) => r.client_id === clientId);
  assert.equal(rows.length, 1, `one client_id must exist exactly once, found ${rows.length}`);
});

await check("distinct client_ids are distinct messages", async () => {
  const a = `poq_${rand(10)}`;
  const b = `poq_${rand(10)}`;
  await api(`/api/conversations/${conv}/messages`, { method: "POST", body: { content: "one", client_id: a } }, alice.cookie);
  await api(`/api/conversations/${conv}/messages`, { method: "POST", body: { content: "two", client_id: b } }, alice.cookie);
  const rows = messageRows(conv);
  assert.equal(rows.filter((r) => r.client_id === a).length, 1);
  assert.equal(rows.filter((r) => r.client_id === b).length, 1);
});

await check("legacy clients without a key are never deduped away", async () => {
  // Backward compatibility is a constraint: old apps and API callers send no
  // client_id, and sending the same words twice on purpose must still work.
  await api(`/api/conversations/${conv}/messages`, { method: "POST", body: { content: "same words" } }, alice.cookie);
  await api(`/api/conversations/${conv}/messages`, { method: "POST", body: { content: "same words" } }, alice.cookie);
  const rows = messageRows(conv).filter((r) => r.content === "same words");
  assert.equal(rows.length, 2, "no key means no dedup — two sends, two rows");
});

await check("a key dedups per sender, not per conversation", async () => {
  // Bob reusing Alice's key (a bug, a hostile client, a copied request) must
  // NOT swallow Bob's message into Alice's row.
  const clientId = `poq_${rand(10)}`;
  await api(`/api/conversations/${conv}/messages`, { method: "POST", body: { content: "alice", client_id: clientId } }, alice.cookie);
  const bobs = await api(
    `/api/conversations/${conv}/messages`,
    { method: "POST", body: { content: "bob", client_id: clientId } },
    bob.cookie
  );
  assert.equal(bobs.status, 201, "another sender's identical key is a new message");
  const rows = messageRows(conv).filter((r) => r.client_id === clientId);
  assert.equal(rows.length, 2, "the key is scoped to (conversation, sender)");
});

// ─────────────────────────────────────────────────────────────────────────────
console.log("\nThe retry maths: patient, bounded, jittered");

const offlineCache = await import("../src/lib/offlineCache.ts");

await check("backoff grows exponentially and never exceeds the cap", () => {
  const { backoffMs, MAX_OUTBOX_ATTEMPTS, BACKOFF_CAP_MS } = offlineCache;
  assert.equal(typeof backoffMs, "function", "backoffMs must be exported and pure");
  assert.ok(MAX_OUTBOX_ATTEMPTS >= 5, "there must be a bounded number of attempts");
  let prev = -1;
  for (let attempts = 0; attempts < 6; attempts++) {
    const ms = backoffMs(attempts, () => 0.5);
    assert.ok(ms > prev, `backoff must grow: attempt ${attempts} gave ${ms} after ${prev}`);
    assert.ok(ms <= BACKOFF_CAP_MS, `backoff must respect the cap, got ${ms}`);
    prev = ms;
  }
});

await check("backoff jitter spreads identical attempt counts apart", () => {
  const { backoffMs } = offlineCache;
  const a = backoffMs(3, () => 0);
  const b = backoffMs(3, () => 0.999);
  assert.ok(b > a, "jitter must make the same attempt count land at different times");
});

// ─────────────────────────────────────────────────────────────────────────────
console.log("\nThe state machine, pinned where a thumb would meet it");

const cacheSrc = readIf("../src/lib/offlineCache.ts");
const chatSrc = readIf("../src/components/WhatsAppChat.tsx");
const appSrc = readIf("../src/components/ElskuApp.tsx");

await check("the flush sends the idempotency key and reads the ack", () => {
  assert.match(cacheSrc, /client_id:\s*item\.clientId/, "the flush body must carry the key");
  assert.match(cacheSrc, /deduped/, "an ack that reports dedup must be accepted as success");
});

await check("an expired session stops the flush instead of eating the queue", () => {
  assert.match(cacheSrc, /authBlocked/, "a 401 mid-flush must be reported, not swallowed");
  assert.match(cacheSrc, /401/, "the flush must recognise session expiry");
});

await check("a permanent refusal is kept and explained, never deleted", () => {
  assert.match(cacheSrc, /status = "failed"/, "permanent 4xx must mark the item failed");
  assert.match(cacheSrc, /failedReason/, "a failed item must carry the reason it failed");
  assert.ok(
    !/remaining\.push\(item\);\s*\}\s*else\s*\{\s*\}/.test(cacheSrc),
    "no branch may drop an item without a state"
  );
});

await check("retries are scheduled, capped and locked across tabs", () => {
  assert.match(cacheSrc, /nextAttemptAt/, "a retry must wait its scheduled time");
  assert.match(cacheSrc, /MAX_OUTBOX_ATTEMPTS/, "retrying forever is a battery and a rate limit");
  assert.match(cacheSrc, /outbox_lock|OUTBOX_LOCK/, "two tabs must not flush at once");
});

await check("a full phone cannot be answered with a lie", () => {
  assert.match(
    cacheSrc,
    /return null|return false/,
    "queueing must report a storage failure to the caller"
  );
  assert.ok(
    !/catch\s*\{\s*\/\/ Ignore\s*\}\s*\n\s*\}/.test(cacheSrc.split("flushOfflineOutbox")[0].slice(-400)),
    "the outbox write must not swallow quota errors in silence"
  );
});

await check("queued messages appear in the thread as pending bubbles", () => {
  assert.match(chatSrc, /getOfflineOutbox/, "the chat must read its own outbox");
  assert.match(chatSrc, /Clock|clock/, "a pending bubble must wear the waiting state");
  assert.match(chatSrc, /status === "failed"|failedReason/, "a failed bubble must say so");
  assert.match(chatSrc, /Retry|retry/, "a failed bubble must offer the way forward");
});

// This check used to pin a refusal: media offline could not queue, and the
// honest thing was to say so. The blob store made that refusal obsolete, so the
// pin moved with the truth — media now queues, and what must never change is
// that every outcome is still said out loud. See tests/offline-media.mjs for
// the bytes themselves.
await check("media offline queues now, and still never fails in silence", () => {
  assert.match(chatSrc, /payload\.media_url/, "the offline branch must look at media at all");
  assert.ok(!/can't queue yet/.test(chatSrc), "the old refusal is gone, not softened into a synonym");
  assert.match(chatSrc, /queueOfflineMessage\(\{[\s\S]{0,500}media:/, "media joins the same queue as text");
  assert.match(chatSrc, /Saved offline|queued/i, "and the person is told in words");
  assert.match(chatSrc, /storage is full|couldn't be saved|can't keep/i, "a phone that cannot keep the bytes still says so");
});

await check("send is guarded against the double tap", () => {
  assert.match(chatSrc, /sendBusy|inFlight|sendingRef/, "a second tap mid-flight must not fire a second send");
});

await check("the flush also runs on foreground return and on a timer", () => {
  assert.match(appSrc, /visibilitychange/, "coming back to the tab must drain the queue");
  assert.match(appSrc, /setInterval|setTimeout[\s\S]{0,200}flushOfflineOutbox|flushOfflineOutbox[\s\S]{0,200}setInterval/, "pending items must retry without an event");
  assert.match(appSrc, /authBlocked/, "a queue blocked on sign-in must be said out loud");
});

// ─────────────────────────────────────────────────────────────────────────────
console.log("\nThe comment queue: the third surface gets the same contract");

const sheetSrc = readIf("../src/components/CommentsSheet.tsx");
const commentsQueueSrc = readIf("../src/lib/offlineComments.ts");

await check("the comment thread carries client_id back to the sheet", async () => {
  // The sheet renders its queued comments as pending bubbles. The moment the
  // server row lands, the bubble must know it is looking at its own comment —
  // and that takes the key coming back on the GET.
  const post = await api("/api/posts", { method: "POST", body: { content: "queue me", post_type: "text" } }, alice.cookie);
  assert.equal(post.status, 201, `post fixture must publish, got ${post.status}: ${JSON.stringify(post.data).slice(0, 160)}`);
  const postId = post.data.id || post.data.post?.id;
  assert.ok(postId, "the post fixture must return its id");
  try {
    const clientId = `poq_cmt_${rand(10)}`;
    const first = await api(
      `/api/posts/${postId}/comments`,
      { method: "POST", body: { content: "offline words", client_id: clientId } },
      alice.cookie
    );
    assert.equal(first.status, 201, `comment must create, got ${first.status}: ${JSON.stringify(first.data).slice(0, 160)}`);
    const thread = await api(`/api/posts/${postId}/comments`, {}, alice.cookie);
    const row = (thread.data.comments || []).find((c) => c.id === first.data.comment?.id);
    assert.ok(row, "the comment must be in its own thread");
    assert.equal(row.client_id, clientId, "the GET must carry the idempotency key back");
  } finally {
    const d = db();
    try {
      d.prepare("DELETE FROM comments WHERE post_id = ?").run(postId);
      d.prepare("DELETE FROM posts WHERE id = ?").run(postId);
    } finally {
      d.close();
    }
  }
});

await check("the comment queue lives beside the other two, with a ceiling", async () => {
  const comments = await import("../src/lib/offlineComments.ts");
  assert.equal(typeof comments.queueOfflineComment, "function", "queueOfflineComment must exist");
  assert.equal(typeof comments.flushOfflineComments, "function", "flushOfflineComments must exist");
  assert.equal(typeof comments.getOfflineComments, "function", "getOfflineComments must exist");
  assert.ok(comments.MAX_QUEUED_COMMENTS >= 5, "queued comments need a ceiling, not airmail");
});

await check("a legacy queued comment upgrades its key instead of losing its words", async () => {
  const { normalizeQueuedComment } = await import("../src/lib/offlineComments.ts");
  assert.equal(typeof normalizeQueuedComment, "function", "normalizeQueuedComment must be exported for the upgrade path");
  const upgraded = normalizeQueuedComment({ id: "oq1", postId: "p1", content: "from yesterday" });
  assert.equal(upgraded?.clientId, "cid_oq1", "the old row id becomes its key, so it can never double-post");
  assert.equal(upgraded?.status, "pending");
  assert.equal(normalizeQueuedComment({ content: "nowhere to post it" }), null, "a comment with no post is dropped, not queued forever");
  assert.equal(normalizeQueuedComment({ postId: "p1" }), null, "an empty comment is dropped, not queued forever");
});

await check("the comment flush carries the key and honours the same refusals", () => {
  assert.match(commentsQueueSrc, /client_id:\s*item\.clientId/, "the flush body must carry the key");
  assert.match(commentsQueueSrc, /authBlocked/, "a 401 must stop the drain and say so");
  assert.match(commentsQueueSrc, /status = "failed"/, "a permanent refusal is kept and explained, never deleted");
  assert.match(commentsQueueSrc, /failedReason/, "a failed comment must carry the server's sentence");
  assert.match(commentsQueueSrc, /OFFLINE_COMMENTS_LOCK|offline_comments_lock/, "two tabs must not flush comments at once");
  assert.match(commentsQueueSrc, /MAX_OUTBOX_ATTEMPTS/, "retries must be capped, like the other queues");
});

await check("the sheet queues offline instead of losing the words", () => {
  assert.match(sheetSrc, /queueOfflineComment/, "an offline comment must join the queue");
  assert.match(sheetSrc, /navigator\.onLine/, "the sheet must know when it is offline");
  assert.match(sheetSrc, /getOfflineComments/, "queued comments must render in the sheet");
  assert.match(sheetSrc, /Clock/, "a waiting comment must wear the waiting state");
  assert.match(sheetSrc, /retryOfflineComment|Retry/, "a failed comment must offer the way forward");
  assert.match(sheetSrc, /removeOfflineComment/, "a queued comment must be discardable by its author");
});

await check("the sheet cannot double-send on a double tap", () => {
  assert.match(sheetSrc, /sendBusy|inFlight/, "the send path needs an in-flight guard, not just a disabled button");
});

await check("the app drains the comment queue on the same triggers as the other two", () => {
  const hits = appSrc.match(/flushOfflineComments/g) || [];
  assert.ok(hits.length >= 3, `expected import + online + visible + interval wiring, found ${hits.length}`);
  assert.match(appSrc, /getOfflineComments\(\)\.some/, "the heartbeat must check for due comments");
});

await check("a direct chat send carries its key, and the queue fallbacks reuse the SAME key", () => {
  // The seam the reconnect-storm audit found: the live POST went out keyless,
  // so a response lost after the server wrote the row queued under a FRESH key
  // — and the drain faithfully delivered a second copy. One key per attempt,
  // minted before the POST, reused by every fallback.
  const sendSlice = chatSrc.slice(chatSrc.indexOf("const sendMessage"), chatSrc.indexOf("// Your own queued words"));
  assert.ok(sendSlice.length > 0, "the send path must be findable");
  assert.match(sendSlice, /client_id:\s*clientId/, "the live POST must carry the idempotency key");
  const passes = (sendSlice.match(/clientId,/g) || []).length + (sendSlice.match(/clientId:/g) || []).length;
  assert.ok(passes >= 3, `every queue fallback must reuse the attempted key (found ${passes} passes)`);
});

await check("a forward carries one key per target, stable across a re-tap", () => {
  const fwdSlice = chatSrc.slice(chatSrc.indexOf("const forwardToConversations"), chatSrc.indexOf("const reactOrDelete"));
  assert.ok(fwdSlice.length > 0, "the forward path must be findable");
  assert.match(fwdSlice, /client_id/, "forwards must be dedupable too — a lost response mid-loop must not re-deliver");
});

await check("the dead second send path in the app shell is gone", () => {
  // ElskuApp once grew its own sendMessage: no key, no catch, no queue. It was
  // wired to nothing — but dead code that looks alive is a duplicate waiting
  // for its next editor. One chat send path, in WhatsAppChat.
  assert.ok(!/const sendMessage/.test(appSrc), "ElskuApp must not keep a second, keyless send path");
});

// ─────────────────────────────────────────────────────────────────────────────
console.log("\nIncremental sync: the poll stops re-sending the whole thread");

// The poll used to re-download the newest 150 messages with full joins every
// 3.5 seconds (measured: ~96ms and ~121KB per poll on a 400-message thread).
// The contract now: the full load hands back watermarks (newest-row cursor,
// last-mutation cursor, per-reader tombstone cursor); a poll echoes them and
// gets back only what is new, what changed, and what was deleted for this
// reader — plus a compact receipt context so ticks recompute locally to the
// server's maths. Anything too big to say incrementally says `complete:
// false` and the client falls back to one full load, never a silent gap.
const syncOf = (data) => ({
  sinceTs: data?.cursor?.ts ?? 0,
  sinceRowid: data?.cursor?.rowid ?? 0,
  mutTs: data?.mut?.ts ?? 0,
  mutRowid: data?.mut?.rowid ?? 0,
  remTs: data?.removed_cursor?.ts ?? 0,
  remId: data?.removed_cursor?.id ?? "",
});
const advance = (w, data) => {
  const next = syncOf(data);
  return {
    sinceTs: next.sinceTs || w.sinceTs,
    sinceRowid: next.sinceRowid || w.sinceRowid,
    mutTs: next.mutTs || w.mutTs,
    mutRowid: next.mutRowid || w.mutRowid,
    remTs: Math.max(next.remTs || 0, w.remTs || 0),
    remId: next.remTs > (w.remTs || 0) ? next.remId : w.remId,
  };
};
const sinceQuery = (w) =>
  `?since_ts=${w.sinceTs}&since_rowid=${w.sinceRowid}&mut_ts=${w.mutTs}&mut_rowid=${w.mutRowid}&rem_ts=${w.remTs}&rem_id=${encodeURIComponent(w.remId)}`;
const syncPoll = (cookie, w) => api(`/api/conversations/${conv}/messages${sinceQuery(w)}`, {}, cookie);

await check("a full load hands back the sync watermarks", async () => {
  const full = await api(`/api/conversations/${conv}/messages`, {}, alice.cookie);
  assert.equal(full.status, 200);
  assert.equal(typeof full.data.cursor?.ts, "number", "the full load must name the head cursor");
  assert.equal(typeof full.data.cursor?.rowid, "number");
  assert.equal(typeof full.data.mut?.ts, "number", "the full load must name the mutation watermark");
  assert.equal(typeof full.data.mut?.rowid, "number");
  assert.ok("removed_cursor" in full.data, "the full load must name the tombstone cursor");
});

await check("a quiet incremental poll returns almost nothing", async () => {
  const full = await api(`/api/conversations/${conv}/messages`, {}, alice.cookie);
  const w = syncOf(full.data);
  const poll = await syncPoll(alice.cookie, w);
  assert.equal(poll.data.incremental, true, "echoing watermarks must switch the response shape");
  assert.equal(poll.data.complete, true, "a quiet poll is trivially complete");
  assert.equal(poll.data.messages.length, 0, "nothing new, nothing sent");
  assert.equal(poll.data.changed.length, 0, "nothing mutated, nothing resent");
  assert.equal(poll.data.removed_ids.length, 0);
  const bytes = JSON.stringify(poll.data).length;
  assert.ok(bytes < 4096, `a quiet poll must be small, was ${bytes} bytes (receipt context included)`);
});

await check("a new message arrives alone, without the thread", async () => {
  const full = await api(`/api/conversations/${conv}/messages`, {}, alice.cookie);
  let w = syncOf(full.data);
  const sent = await api(`/api/conversations/${conv}/messages`, { method: "POST", body: { content: "sync probe one", client_id: `poq_${rand(10)}` } }, bob.cookie);
  assert.equal(sent.status, 201, `fixture send must land, got ${sent.status}`);
  const poll = await syncPoll(alice.cookie, w);
  assert.equal(poll.data.incremental, true);
  assert.equal(poll.data.messages.length, 1, "exactly the new row travels");
  assert.equal(poll.data.messages[0].id, sent.data.message.id);
  assert.equal(poll.data.changed.length, 0, "the new row is not double-reported as changed");
  w = advance(w, poll.data);
  const again = await syncPoll(alice.cookie, w);
  assert.equal(again.data.messages.length, 0, "watermarks advanced: the same row is not resent");
});

await check("an edit arrives as a changed row, and the watermark follows it", async () => {
  const full = await api(`/api/conversations/${conv}/messages`, {}, alice.cookie);
  let w = syncOf(full.data);
  const sent = await api(`/api/conversations/${conv}/messages`, { method: "POST", body: { content: "before the edit", client_id: `poq_${rand(10)}` } }, alice.cookie);
  assert.equal(sent.status, 201);
  const mid = sent.data.message.id;
  // Stored NOW, before any poll assertion: downstream checks (react, delete)
  // key off this row, and a failure here must not cascade into nonsense there.
  globalThis.__syncEditId = mid;
  w = advance(w, (await syncPoll(alice.cookie, w)).data);
  const edited = await api(`/api/conversations/${conv}/messages/${mid}`, { method: "PATCH", body: { content: "after the edit" } }, alice.cookie);
  assert.equal(edited.status, 200, `edit must land, got ${edited.status}: ${JSON.stringify(edited.data).slice(0, 160)}`);
  const poll = await syncPoll(alice.cookie, w);
  assert.equal(poll.data.incremental, true);
  assert.equal(poll.data.messages.length, 0, "an edit is not a new message");
  const changed = poll.data.changed.find((m) => m.id === mid);
  assert.ok(changed, "the edited row must come back as changed");
  assert.equal(changed.content, "after the edit");
  w = advance(w, poll.data);
  const again = await syncPoll(alice.cookie, w);
  assert.equal(again.data.changed.length, 0, "the mutation watermark advanced past the edit");
});

await check("a reaction arrives as a changed row", async () => {
  const mid = globalThis.__syncEditId;
  assert.ok(mid, "the edit check must have left a message id");
  const full = await api(`/api/conversations/${conv}/messages`, {}, alice.cookie);
  const w = syncOf(full.data);
  const res = await api(`/api/conversations/${conv}/messages`, { method: "PATCH", body: { message_id: mid, action: "react", emoji: "❤️" } }, bob.cookie);
  assert.ok(res.status === 200, `reaction must land, got ${res.status}: ${JSON.stringify(res.data).slice(0, 160)}`);
  const poll = await syncPoll(alice.cookie, w);
  assert.equal(poll.data.incremental, true);
  const changed = poll.data.changed.find((m) => m.id === mid);
  assert.ok(changed, "the reacted row must come back as changed");
  assert.ok(String(changed.reactions || "").includes(bob.id), "the reaction map must carry Bob's toggle");
});

await check("delete-for-everyone arrives as a masked tombstone row", async () => {
  const mid = globalThis.__syncEditId;
  assert.ok(mid, "the edit check must have left a message id");
  const full = await api(`/api/conversations/${conv}/messages`, {}, alice.cookie);
  const w = syncOf(full.data);
  const del = await api(`/api/conversations/${conv}/messages`, { method: "DELETE", body: { message_id: mid, scope: "everyone" } }, alice.cookie);
  assert.equal(del.status, 200, `delete-everyone must land, got ${del.status}: ${JSON.stringify(del.data).slice(0, 160)}`);
  const poll = await syncPoll(alice.cookie, w);
  assert.equal(poll.data.incremental, true);
  const changed = poll.data.changed.find((m) => m.id === mid);
  assert.ok(changed, "the deleted row must come back as a tombstone, not vanish silently");
  assert.equal(changed.content, "", "the tombstone content stays masked server-side");
});

await check("delete-for-me arrives as a tombstone id — for that reader only", async () => {
  const sent = await api(`/api/conversations/${conv}/messages`, { method: "POST", body: { content: "bob hides this", client_id: `poq_${rand(10)}` } }, bob.cookie);
  assert.equal(sent.status, 201);
  const mid = sent.data.message.id;
  const bobFull = await api(`/api/conversations/${conv}/messages`, {}, bob.cookie);
  const bobW = syncOf(bobFull.data);
  const aliceFull = await api(`/api/conversations/${conv}/messages`, {}, alice.cookie);
  const aliceW = syncOf(aliceFull.data);
  const del = await api(`/api/conversations/${conv}/messages`, { method: "DELETE", body: { message_id: mid, scope: "me" } }, bob.cookie);
  assert.equal(del.status, 200, `delete-for-me must land, got ${del.status}`);
  const bobPoll = await syncPoll(bob.cookie, bobW);
  assert.ok((bobPoll.data.removed_ids || []).includes(mid), "Bob's poll must learn his own deletion");
  const alicePoll = await syncPoll(alice.cookie, aliceW);
  assert.ok(!(alicePoll.data.removed_ids || []).includes(mid), "Alice's poll must not learn Bob's private deletion");
});

await check("a burst bigger than the batch says incomplete instead of skipping rows", async () => {
  const full = await api(`/api/conversations/${conv}/messages`, {}, alice.cookie);
  const w = syncOf(full.data);
  const d = db();
  try {
    const ins = d.prepare(
      `INSERT INTO messages (id, conversation_id, sender_id, content, reactions, is_deleted, is_forwarded, view_once, client_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, '{}', 0, 0, 0, '', ?, ?)`
    );
    const base = Date.now();
    for (let i = 0; i < 205; i++) ins.run(`msg_burst_${i}_${rand(6)}`, conv, bob.id, `burst ${i}`, base + i * 1000, base + i * 1000);
  } finally {
    d.close();
  }
  try {
    const poll = await syncPoll(alice.cookie, w);
    assert.equal(poll.data.incremental, true, "the shape must still be incremental");
    assert.equal(poll.data.complete, false, "205 waiting rows overflow one batch: say so, fall back to a full load");
  } finally {
    const d2 = db();
    try {
      d2.prepare("DELETE FROM messages WHERE conversation_id = ? AND content LIKE 'burst %'").run(conv);
    } finally {
      d2.close();
    }
  }
});

await check("peek ignores sync params and keeps its old shape", async () => {
  const full = await api(`/api/conversations/${conv}/messages`, {}, alice.cookie);
  const w = syncOf(full.data);
  const peek = await api(`/api/conversations/${conv}/messages?peek=1&${sinceQuery(w).slice(1)}`, {}, alice.cookie);
  assert.equal(peek.status, 200);
  assert.ok(!("incremental" in peek.data), "peek is a notifier shape, not a sync shape");
  assert.ok("prev_last_read_at" in peek.data, "peek keeps the read boundary");
});

await check("the merge appends new, replaces changed in place, drops tombstones, trims to the window", async () => {
  const { mergeIncremental } = await import("../src/lib/messageSync.ts");
  assert.equal(typeof mergeIncremental, "function", "mergeIncremental must be a pure exported helper");
  const cur = Array.from({ length: 150 }, (_, i) => ({ id: `m${i}`, created_at: 1000 + i }));
  const merged = mergeIncremental(cur, {
    messages: [
      { id: "m150", created_at: 1150 },
      { id: "m151", created_at: 1151 },
    ],
    changed: [
      { id: "m3", created_at: 1003, content: "edited" },
      { id: "m_unknown", created_at: 999, content: "outside the window" },
    ],
    removed_ids: ["m1"],
  });
  assert.equal(merged.length, 150, "the window stays 150");
  assert.equal(merged[0].id, "m2", "the tombstone dropped and the oldest trimmed away");
  assert.equal(merged.find((m) => m.id === "m3").content, "edited", "changed replaces in place");
  assert.ok(!merged.some((m) => m.id === "m_unknown"), "a changed row outside the window is not adopted");
  assert.equal(merged[merged.length - 1].id, "m151", "new rows land at the head");
});

await check("receipts recompute locally to the server's maths", async () => {
  const { applyReceipts } = await import("../src/lib/messageSync.ts");
  assert.equal(typeof applyReceipts, "function", "applyReceipts must be a pure exported helper");
  const ctx = {
    max_read_at: 2000,
    max_seen_at: 3000,
    members: [
      { user_id: "me", last_read_at: 9999, joined_at: 0 },
      { user_id: "bob", last_read_at: 2000, joined_at: 0 },
      { user_id: "late", last_read_at: 9999, joined_at: 5000 },
    ],
  };
  const out = applyReceipts(
    [
      { id: "a", sender_id: "me", created_at: 1000 },
      { id: "b", sender_id: "bob", created_at: 2500 },
      { id: "c", sender_id: "bob", created_at: 6000 },
    ],
    ctx
  );
  const byId = Object.fromEntries(out.map((m) => [m.id, m]));
  assert.equal(byId.a.status, "read", "least-advanced reader past it → read");
  assert.equal(byId.a.seen_by, 1, "the late joiner owes no read on a message from before they joined");
  assert.equal(byId.a.seen_of, 1);
  assert.equal(byId.b.status, "delivered", "seen online but not read → delivered");
  assert.equal(byId.b.seen_by, 1, "only the reader (not the sender, not the late joiner) counts");
  assert.equal(byId.b.seen_of, 1);
  assert.equal(byId.c.status, "sent", "nobody has seen it → sent");
  assert.equal(byId.c.seen_by, 2, "by now the late joiner is in the audience — and has read");
  assert.equal(byId.c.seen_of, 2);
});

await check("every message mutation bumps updated_at, and the column is migrated + healed", () => {
  const routeSrc = readIf("../src/app/api/conversations/[id]/messages/route.ts");
  const editSrc = readIf("../src/app/api/conversations/[id]/messages/[messageId]/route.ts");
  const viewSrc = readIf("../src/app/api/conversations/[id]/messages/[messageId]/view/route.ts");
  const sysSrc = readIf("../src/lib/system-messages.ts");
  const dbSrc = readIf("../src/lib/db.ts");
  const sendInsert = routeSrc.slice(routeSrc.indexOf("INSERT INTO messages"), routeSrc.indexOf("INSERT INTO messages") + 400);
  assert.match(sendInsert, /updated_at/, "the send insert must stamp updated_at");
  const bumps = routeSrc.match(/updated_at = \?/g) || [];
  assert.ok(bumps.length >= 5, `pin/react/unpin/delete mutations must all bump (found ${bumps.length})`);
  assert.match(editSrc, /updated_at = \?/, "an edit must bump");
  assert.match(viewSrc, /updated_at = \?/, "a view-once open must bump");
  assert.match(sysSrc, /updated_at/, "a system insert must stamp");
  assert.match(dbSrc, /ALTER TABLE messages ADD COLUMN updated_at/, "the column migration must exist");
  assert.match(dbSrc, /idx_messages_conv_updated/, "the changed-rows index must exist");
  assert.match(dbSrc, /2027_01_messages_updated_at/, "the one-time backfill must be guarded");
});

await check("the poll uses incremental sync and falls back honestly when incomplete", () => {
  assert.match(appSrc, /mergeIncremental|messageSync/, "the app must merge through the shared helper");
  assert.match(appSrc, /incremental:\s*true/, "the poll must ask for incremental rows");
  assert.match(appSrc, /complete/, "an incomplete batch must be handled, not merged blind");
});

console.log(`\n  ${passed} passed, ${failed} failed\n`);
if (failed > 0) {
  console.error("OFFLINE OUTBOX BROKEN");
  process.exit(1);
}
console.log("OFFLINE OUTBOX VERIFIED");
