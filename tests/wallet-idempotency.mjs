// Money must move once per intent, not once per request.
//
// The wallet routes were built carefully around concurrent *balance* races: every
// deduction is a single guarded UPDATE (`... WHERE wallet_balance_cents >= ?`), so
// two simultaneous spends cannot overdraw. None of that helps with the other kind
// of double charge, which is not concurrent at all:
//
//   tap "Send tip" → request charges the wallet → response lost (flaky network,
//   app backgrounded, user closed the tab) → the user taps again → charged twice.
//
// POST /api/wallet/spend had no idempotency key, so every retry was a fresh
// charge. It now accepts one, keyed per account by a UNIQUE index — the index, not
// the pre-check, is what makes the guarantee hold under concurrency.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { openTestDb } from "./lib/testdb.mjs";

const BASE = process.env.KORA_BASE || "http://127.0.0.1:3000";

const created = { users: [], tx: [] };

function db() {
  return openTestDb();
}

function cleanup() {
  const d = db();
  try {
    for (const id of created.users) {
      for (const table of ["transactions", "sessions", "notifications"]) {
        try {
          d.prepare(`DELETE FROM ${table} WHERE user_id = ?`).run(id);
        } catch {
          // table may not exist
        }
      }
      d.prepare("DELETE FROM users WHERE id = ?").run(id);
    }
  } finally {
    d.close();
  }
}

async function api(path, opts = {}, cookie = "") {
  const headers = { ...(opts.headers || {}) };
  if (cookie) headers["cookie"] = cookie;
  if (opts.body && typeof opts.body !== "string") {
    headers["content-type"] = "application/json";
    opts = { ...opts, body: JSON.stringify(opts.body) };
  }
  const res = await fetch(`${BASE}${path}`, { ...opts, headers });
  const text = await res.text();
  let data = {};
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }
  const setCookie = res.headers.get("set-cookie");
  return { status: res.status, data, cookie: setCookie ? setCookie.split(";")[0] : "" };
}

function makeUser(prefix, balanceCents, tipsEnabled = 0) {
  const d = db();
  const now = Date.now();
  const id = `usr_${crypto.randomBytes(9).toString("hex")}`;
  const username = `${prefix}_${crypto.randomBytes(3).toString("hex")}`;
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = `${salt}:${crypto.scryptSync(crypto.randomBytes(24).toString("hex"), salt, 64).toString("hex")}`;
  d.prepare(
    `INSERT INTO users (id, username, email, password_hash, display_name, wallet_balance_cents, tips_enabled, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, username, `${username}@example.test`, hash, username, balanceCents, tipsEnabled, now, now);
  const rawToken = crypto.randomBytes(32).toString("hex");
  d.prepare(
    `INSERT INTO sessions (id, user_id, token_hash, user_agent, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    `ses_${crypto.randomBytes(9).toString("hex")}`,
    id,
    crypto.createHash("sha256").update(rawToken).digest("hex"),
    "wallet-idem",
    now + 86_400_000,
    now
  );
  d.close();
  created.users.push(id);
  return { id, username, cookie: `kora_session=${rawToken}` };
}

function balanceOf(userId) {
  const d = db();
  try {
    return Number(d.prepare("SELECT wallet_balance_cents b FROM users WHERE id = ?").get(userId).b);
  } finally {
    d.close();
  }
}

function transactionsFor(userId) {
  const d = db();
  try {
    return d.prepare("SELECT id, type, amount_cents, idempotency_key FROM transactions WHERE user_id = ?").all(userId);
  } finally {
    d.close();
  }
}

let failures = 0;
const check = (label, fn) => {
  if (typeof fn !== "function") {
    failures += 1;
    console.log(`  FAIL  ${label}\n        check() needs an assertion function`);
    return;
  }
  try {
    fn();
    console.log(`  ok  ${label}`);
  } catch (err) {
    failures += 1;
    console.log(`  FAIL  ${label}\n        ${err.message}`);
  }
};

const sender = makeUser("pay", 10_000); // $100.00
// Tips are opt-in (users.tips_enabled defaults to 0): a tip recipient must have
// switched tips on, exactly as a real creator does via PATCH /api/users/me.
const creator = makeUser("crt", 0, 1);

try {
  const key = crypto.randomUUID();
  const tip = { type: "tip", amount: 500, recipientId: creator.id, idempotency_key: key };

  console.log("Tip charged once per intent");

  const first = await api("/api/wallet/spend", { method: "POST", body: tip }, sender.cookie);
  assert.equal(first.status, 200, `tip failed: ${JSON.stringify(first.data)}`);
  const afterFirst = balanceOf(sender.id);
  const creatorAfterFirst = balanceOf(creator.id);
  check("the sender is charged exactly once", () => assert.equal(afterFirst, 10_000 - 500));
  check("the creator receives their share once", () =>
    assert.equal(creatorAfterFirst, 500 - Math.round(500 * 0.1))
  );
  check("one transaction row exists", () => assert.equal(transactionsFor(sender.id).length, 1));

  // The retry: identical body, same key. This is what a double tap or a dropped
  // response looks like, and it must cost nothing.
  const retry = await api("/api/wallet/spend", { method: "POST", body: tip }, sender.cookie);
  check("the retry succeeds rather than erroring", () => assert.equal(retry.status, 200));
  check("the retry is reported as a replay", () => assert.equal(retry.data.replayed, true));
  check("the sender's balance is unchanged by the retry", () => assert.equal(balanceOf(sender.id), afterFirst));
  check("the creator is not paid twice", () => assert.equal(balanceOf(creator.id), creatorAfterFirst));
  check("no second transaction row", () => assert.equal(transactionsFor(sender.id).length, 1));
  check("the replay returns the original transaction id", () => {
    assert.equal(retry.data.transaction_id, transactionsFor(sender.id)[0].id);
  });

  console.log("\nConcurrency: the unique index, not the read, is the guard");

  // Fire the same key in parallel. A read-then-write check alone would let two
  // requests through; the UNIQUE(user_id, idempotency_key) index cannot.
  const raceKey = crypto.randomUUID();
  const raceBody = { type: "tip", amount: 300, recipientId: creator.id, idempotency_key: raceKey };
  const before = balanceOf(sender.id);
  const results = await Promise.all(
    Array.from({ length: 5 }, () => api("/api/wallet/spend", { method: "POST", body: raceBody }, sender.cookie))
  );
  const ok = results.filter((r) => r.status === 200);
  const charged = before - balanceOf(sender.id);
  check("every racing request returned 200", () => assert.equal(ok.length, 5, results.map((r) => r.status).join(",")));
  check("the racing requests charged the wallet exactly once", () =>
    assert.equal(charged, 300, `charged ${charged} for a 300-cent tip`)
  );
  check("exactly one transaction row for the raced key", () => {
    const rows = transactionsFor(sender.id).filter((t) => t.idempotency_key === raceKey);
    assert.equal(rows.length, 1);
  });

  console.log("\nIndependent spends stay independent");

  // A different key is a different intent — two genuine tips must both charge.
  const before2 = balanceOf(sender.id);
  const a = await api(
    "/api/wallet/spend",
    { method: "POST", body: { type: "tip", amount: 200, recipientId: creator.id, idempotency_key: crypto.randomUUID() } },
    sender.cookie
  );
  const b = await api(
    "/api/wallet/spend",
    { method: "POST", body: { type: "tip", amount: 200, recipientId: creator.id, idempotency_key: crypto.randomUUID() } },
    sender.cookie
  );
  check("two distinct keys both charge", () => {
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    assert.equal(before2 - balanceOf(sender.id), 400);
  });

  // Callers that send no key (older clients) are still allowed through.
  const noKey = await api(
    "/api/wallet/spend",
    { method: "POST", body: { type: "tip", amount: 100, recipientId: creator.id } },
    sender.cookie
  );
  check("a request without a key still works", () => assert.equal(noKey.status, 200));

  console.log("\nTips are opt-in: the recipient's switch gates the charge");

  // The column default is 0, so a fixture (or a future migration) that forgets
  // the opt-in must fail loudly here instead of silently charging a creator who
  // never asked to be tipped.
  const lurker = makeUser("lurk", 0);
  const lurkBefore = balanceOf(sender.id);
  const declined = await api(
    "/api/wallet/spend",
    { method: "POST", body: { type: "tip", amount: 400, recipientId: lurker.id, idempotency_key: crypto.randomUUID() } },
    sender.cookie
  );
  check("a tip to a creator who never opted in is declined", () => assert.equal(declined.status, 403));
  check("the decline names the reason", () => assert.equal(declined.data.error, "This user has tips disabled."));
  check("the sender is not charged by a declined tip", () => assert.equal(balanceOf(sender.id), lurkBefore));

  console.log("\nKeys are scoped per account");

  // The same key used by a different account is a different intent, and must not
  // be treated as a replay of the first account's charge.
  const other = makeUser("oth", 5_000);
  const sharedKey = crypto.randomUUID();
  await api(
    "/api/wallet/spend",
    { method: "POST", body: { type: "tip", amount: 250, recipientId: creator.id, idempotency_key: sharedKey } },
    sender.cookie
  );
  const otherSpend = await api(
    "/api/wallet/spend",
    { method: "POST", body: { type: "tip", amount: 250, recipientId: creator.id, idempotency_key: sharedKey } },
    other.cookie
  );
  check("another account with the same key is charged, not replayed", () => {
    assert.equal(otherSpend.status, 200);
    assert.notEqual(otherSpend.data.replayed, true);
    assert.equal(balanceOf(other.id), 5_000 - 250);
  });

  if (failures > 0) throw new Error(`${failures} wallet idempotency check(s) failed`);
  console.log("\nWALLET IDEMPOTENCY VERIFIED");
} finally {
  cleanup();
}
