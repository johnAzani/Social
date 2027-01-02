/**
 * Flood brakes on the two hottest chat writes.
 *
 * Before this tranche neither chat send nor typing heartbeat had any rate
 * limit: POST /api/conversations/:id/messages fanned out a notification
 * (and usually a push) per call at whatever speed a script could POST,
 * and POST .../typing wrote a row per call to a self-scoped upsert an
 * abusive client could hammer unboundedly. Money/upload/write paths
 * already had the durable D1 limiter (src/lib/rate-limit.ts); chat was
 * the unguarded remainder.
 *
 * The brakes, both invisible to honest clients by construction:
 *   - sends: 120/min/user fixed window through the shared limiter. A fast
 *     human (typing bursts, pastes, multi-chat forwards) lives well under
 *     a third of that; the offline outbox already classifies 429 as
 *     transient, so a queued drain that outruns the window retries with
 *     backoff instead of losing words; the live composer keeps the draft
 *     and toasts the server's reason. System messages write straight to
 *     the ledger and are unaffected.
 *   - typing: a minimum-interval guard on the row itself (no counter
 *     table): the honest client heartbeats at most every 2s per mode, so
 *     a same-mode refresh <1.5s after the last is refused. Mode switches
 *     (text -> recording) stay allowed.
 *
 * Layers: live API for the contracts; light source pins so a refactor
 * cannot quietly unplug either brake.
 *
 * Run: npm run test:send-limits   (needs the server on :3000)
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
    d.prepare("DELETE FROM rate_limits WHERE key LIKE 'chat-send:usr_sl_%'").run();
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
    /* empty/non-JSON body */
  }
  return { status: res.status, headers: res.headers, text, data };
}

function makeUser(prefix) {
  const d = db();
  const now = Date.now();
  const id = `usr_sl_${prefix}_${rand()}`;
  const username = `sl_${prefix}_${rand(6)}`;
  try {
    d.prepare(
      `INSERT INTO users (id, username, email, password_hash, display_name, role, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'user', ?, ?)`
    ).run(id, username, `${username}@example.test`, "x", `${prefix} Tester`, now, now);
    const raw = `tok_${rand(12)}${rand(12)}`;
    d.prepare("INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?)")
      .run(`ses_sl_${rand()}`, id, createHash("sha256").update(raw).digest("hex"), now, now + DAY);
    created.users.push(id);
    return { id, cookie: `kora_session=${raw}` };
  } finally {
    d.close();
  }
}

function makeConv(memberIds) {
  const d = db();
  const now = Date.now();
  const id = `cnv_sl_${rand()}`;
  try {
    d.prepare(
      "INSERT INTO conversations (id, is_group, title, created_by, created_at, updated_at) VALUES (?, 0, '', ?, ?, ?)"
    ).run(id, memberIds[0], now, now);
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

const flooder = makeUser("flood");
const peerA = makeUser("peera");
const calm = makeUser("calm");
const peerB = makeUser("peerb");
const dmFlood = makeConv([flooder.id, peerA.id]);
const dmCalm = makeConv([calm.id, peerB.id]);

console.log("\nChat sends: a flood meets the brake; a person never notices it");

await check("under the cap, sends are untouched", async () => {
  for (let i = 0; i < 3; i++) {
    const r = await apiRaw(`/api/conversations/${dmCalm}/messages`, { method: "POST", body: { content: `calm ${i}` } }, calm.cookie);
    assert.ok(r.status === 200 || r.status === 201, `send ${i} must succeed, got ${r.status}: ${r.text.slice(0, 160)}`);
  }
});

await check("a scripted flood is refused at the cap with a human reason and Retry-After", async () => {
  let successes = 0;
  let refused = null;
  for (let i = 0; i < 260 && !refused; i++) {
    const r = await apiRaw(
      `/api/conversations/${dmFlood}/messages`,
      { method: "POST", body: { content: `flood ${i}` } },
      flooder.cookie
    );
    if (r.status === 429) refused = r;
    else if (r.status === 200 || r.status === 201) successes += 1;
    else assert.fail(`unexpected status ${r.status}: ${r.text.slice(0, 200)}`);
  }
  assert.ok(refused, "260 sends without a single refusal — there is no brake");
  assert.ok(successes >= 100 && successes <= 135, `brake engaged after ${successes} sends; expected the ~120 cap`);
  assert.match(String(refused.data?.error || ""), /too quickly/i, "the refusal must explain itself");
  assert.ok(refused.headers.get("retry-after"), "429 must carry Retry-After");
});

await check("the calm user is unaffected by the flooder's window (per-user keys)", async () => {
  const r = await apiRaw(`/api/conversations/${dmCalm}/messages`, { method: "POST", body: { content: "still calm" } }, calm.cookie);
  assert.ok(r.status === 200 || r.status === 201, `got ${r.status}`);
});

console.log("\nTyping heartbeats: honest cadence passes, hammering is refused");

await check("same-mode heartbeats inside the client's own 2s throttle are refused; mode switches pass", async () => {
  const url = `/api/conversations/${dmCalm}/typing`;
  const first = await apiRaw(url, { method: "POST", body: { mode: "text" } }, calm.cookie);
  assert.equal(first.status, 200, first.text.slice(0, 160));
  const skipped = await apiRaw(url, { method: "POST", body: { mode: "text" } }, calm.cookie);
  assert.equal(skipped.status, 429, "a second same-mode heartbeat inside 1.5s is a script, not a typist");
  const switched = await apiRaw(url, { method: "POST", body: { mode: "recording" } }, calm.cookie);
  assert.equal(switched.status, 200, "text -> recording is a mode switch, always allowed");
  const skippedRec = await apiRaw(url, { method: "POST", body: { mode: "recording" } }, calm.cookie);
  assert.equal(skippedRec.status, 429, "the recording row is now the fresh one — same-mode hammering refuses");
});

await check("once the heartbeat lapses, typing flows again", async () => {
  const d = db();
  try {
    d.prepare("UPDATE typing_state SET expires_at = ? WHERE conversation_id = ?").run(Date.now() - 1000, dmCalm);
  } finally {
    d.close();
  }
  const r = await apiRaw(`/api/conversations/${dmCalm}/typing`, { method: "POST", body: { mode: "text" } }, calm.cookie);
  assert.equal(r.status, 200, r.text.slice(0, 160));
});

console.log("\nWiring pins");

await check("both brakes are plugged into the shared limiter / row guard", () => {
  const msgRoute = readFileSync(new URL("../src/app/api/conversations/[id]/messages/route.ts", import.meta.url), "utf8");
  assert.match(msgRoute, /rateLimit\(`chat-send:\$\{user\.id\}`,\s*120,\s*60_000\)/, "send brake must use the durable shared limiter at 120/min");
  assert.match(msgRoute, /status: 429/, "send brake must refuse with 429");
  const typingRoute = readFileSync(new URL("../src/app/api/conversations/[id]/typing/route.ts", import.meta.url), "utf8");
  assert.match(typingRoute, /TYPING_TTL_MS - 1500/, "typing guard must key on the live row's freshness");
});

console.log(`\n  ${passed} passed, ${failed} failed`);
if (failed > 0) {
  console.log("\nSEND LIMITS BROKEN");
  process.exit(1);
}
console.log("\nSEND LIMITS VERIFIED");
