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

console.log(`\n  ${passed} passed, ${failed} failed\n`);
if (failed > 0) {
  console.error("OFFLINE OUTBOX BROKEN");
  process.exit(1);
}
console.log("OFFLINE OUTBOX VERIFIED");
