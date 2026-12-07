// Money out to a bank account must leave exactly once, and must never vanish.
//
// The spend path (#159) and the funding callback (#160) both got this treatment.
// Withdrawals are the third and the worst, because the money leaves the building
// and the provider's answer can be lost on the way back. The handler used to:
//
//   1. debit the wallet                       ← separate statement
//   2. POST /v3/transfers                     ← money leaves here
//   3. write the ledger row                   ← separate statement
//   4. on failure of (2): refund              ← assumes no transfer happened
//
// Three ways to lose money, all reachable by a crash, a timeout or a retry:
//
//   crash between 1 and 2  → debited, no record, no payout, no way to find it
//   timeout at 2, payout actually sent → 4 refunds a payout that happened: paid twice
//   no idempotency key at all          → a double tap is two real payouts
//
// and a fourth that is not a crash at all: `pending_payout` was a dead end. The
// user was told "we'll process it shortly" and nothing in the codebase ever
// looked at those rows again.
//
// This suite drives the route against a stateful provider stub. Needs
// FLUTTERWAVE_SECRET_KEY and FLUTTERWAVE_API_BASE (loopback), which is why it runs
// from tests/run-withdrawals.mjs.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { openTestDb } from "./lib/testdb.mjs";

// The stub lives in the harness process, so it is driven over HTTP: the suite and
// the app are two different processes and a module object cannot be shared.
// (`stub.mode` in particular has to change between requests.)
const STUB = `http://127.0.0.1:${process.env.FLW_STUB_PORT || 3997}`;

async function stubMode(mode) {
  await fetch(`${STUB}/__stub/mode`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ mode }),
  });
}

async function stubState() {
  return (await fetch(`${STUB}/__stub/state`)).json();
}

async function transfers() {
  return (await stubState()).transfers || [];
}

const BASE = process.env.KORA_BASE || "http://127.0.0.1:3000";

const created = { users: [], tx: [] };

function db() {
  return openTestDb();
}

function cleanup() {
  const d = db();
  try {
    for (const id of created.users) {
      // Notifications and sessions first: they reference the user.
      d.prepare("DELETE FROM transactions WHERE user_id = ?").run(id);
      d.prepare("DELETE FROM sessions WHERE user_id = ?").run(id);
      d.prepare("DELETE FROM notifications WHERE user_id = ?").run(id);
      d.prepare("DELETE FROM users WHERE id = ?").run(id);
    }
    d.prepare("DELETE FROM rate_limits WHERE key LIKE ?").run("%withdraw:%");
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
  return { status: res.status, data };
}

function makeUser(prefix, balanceCents, role = "user") {
  const d = db();
  const now = Date.now();
  const id = `usr_${crypto.randomBytes(9).toString("hex")}`;
  const username = `${prefix}_${crypto.randomBytes(3).toString("hex")}`;
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = `${salt}:${crypto.scryptSync(crypto.randomBytes(24).toString("hex"), salt, 64).toString("hex")}`;
  d.prepare(
    `INSERT INTO users (id, username, email, password_hash, display_name, wallet_balance_cents, role, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, username, `${username}@example.test`, hash, username, balanceCents, role, now, now);
  const rawToken = crypto.randomBytes(32).toString("hex");
  d.prepare(
    `INSERT INTO sessions (id, user_id, token_hash, user_agent, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    `ses_${crypto.randomBytes(9).toString("hex")}`,
    id,
    crypto.createHash("sha256").update(rawToken).digest("hex"),
    "withdrawals-suite",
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
    return Number(d.prepare("SELECT wallet_balance_cents b FROM users WHERE id = ?").get(userId)?.b || 0);
  } finally {
    d.close();
  }
}

function withdrawalsFor(userId) {
  const d = db();
  try {
    return d
      .prepare("SELECT id, tx_ref, amount_cents, status, metadata_json FROM transactions WHERE user_id = ? AND type = 'withdrawal'")
      .all(userId);
  } finally {
    d.close();
  }
}

function notificationsFor(userId) {
  const d = db();
  try {
    return d.prepare("SELECT entity_id, message FROM notifications WHERE user_id = ?").all(userId);
  } finally {
    d.close();
  }
}

/** A valid ng_bank withdrawal body; $25.00 out of NGN to account 0123456789. */
function payout(amountCents = 2_500, extra = {}) {
  return {
    payout_method: "ng_bank",
    amount_cents: amountCents,
    bank_code: "058",
    bank_name: "GTBank",
    account_number: "0123456789",
    account_name: "Ada Obi",
    ...extra,
  };
}

/** Sweep pending withdrawals through the admin endpoint (the same logic the sweep uses). */
function settle(adminCookie, id) {
  return api("/api/admin/withdrawals/settle", { method: "POST", body: id ? { id } : {} }, adminCookie);
}

let failures = 0;
const check = async (label, fn) => {
  if (typeof fn !== "function") {
    failures += 1;
    console.log(`  FAIL  ${label}\n        await check() needs an assertion function`);
    return;
  }
  try {
    await fn();
    console.log(`  ok  ${label}`);
  } catch (err) {
    failures += 1;
    console.log(`  FAIL  ${label}\n        ${err.message}`);
  }
};

const admin = makeUser("adm", 0, "admin");

try {
  console.log("A withdrawal pays out once and is recorded as paid");
  const alice = makeUser("wd", 100_000); // $1,000
  await stubMode("ok");
  const first = await api("/api/wallet/withdraw", { method: "POST", body: payout() }, alice.cookie);
  await check("the withdrawal succeeds", () => assert.equal(first.status, 200, JSON.stringify(first.data)));
  await check("the wallet is debited once", () => assert.equal(balanceOf(alice.id), 100_000 - 2_500));
  await check("exactly one withdrawal row exists", () => assert.equal(withdrawalsFor(alice.id).length, 1));
  await check("the row is completed, not left pending", () => assert.equal(withdrawalsFor(alice.id)[0]?.status, "completed"));
  await check("the provider saw exactly one transfer", async () => assert.equal((await transfers()).length, 1));
  await check("the user is told it was paid", () => assert.equal(first.data.status, "completed"));
  await check("the ledger stores the transfer details for reconciliation", () => {
    const meta = JSON.parse(withdrawalsFor(alice.id)[0].metadata_json || "{}");
    assert.ok(meta.transfer && meta.transfer.account_number === "0123456789");
  });

  console.log("\nA retry of an unknown outcome must not pay twice");
  // The case that matters: the user taps, the response is lost, they tap again.
  // The client keeps the key while the outcome is unknown, so both requests carry
  // it and the server pays out once — no matter how they interleave.
  const intentKey = crypto.randomUUID();
  const rowsBefore = withdrawalsFor(alice.id).length;
  const transfersBefore = (await transfers()).length;
  const before = balanceOf(alice.id);
  const [retryA, retryB] = await Promise.all([
    api("/api/wallet/withdraw", { method: "POST", body: payout(2_500, { idempotency_key: intentKey }) }, alice.cookie),
    api("/api/wallet/withdraw", { method: "POST", body: payout(2_500, { idempotency_key: intentKey }) }, alice.cookie),
  ]);
  await check("both retries answer without an error", () =>
    assert.ok([retryA.status, retryB.status].every((s) => s === 200), `${retryA.status}/${retryB.status}`)
  );
  await check("one of them is reported as a replay", () =>
    assert.ok(retryA.data.replayed === true || retryB.data.replayed === true, "neither was a replay")
  );
  await check("both name the same transaction", () =>
    assert.equal(
      retryA.data.transaction_id || retryB.data.transaction_id,
      retryA.data.replayed ? retryA.data.transaction_id : retryB.data.transaction_id
    )
  );
  await check("the wallet is debited once for the pair", () => assert.equal(balanceOf(alice.id), before - 2_500));
  await check("only one new withdrawal row", () => assert.equal(withdrawalsFor(alice.id).length, rowsBefore + 1));
  await check("only one new transfer at the provider", async () =>
    assert.equal((await transfers()).length, transfersBefore + 1)
  );

  console.log("\nA named intent replays for as long as it is retried");
  const replayKey = crypto.randomUUID();
  const keyed = await api(
    "/api/wallet/withdraw",
    { method: "POST", body: payout(3_000, { idempotency_key: replayKey }) },
    alice.cookie
  );
  await check("the first keyed withdrawal succeeds", () => assert.equal(keyed.status, 200));
  const keyedAgain = await api(
    "/api/wallet/withdraw",
    { method: "POST", body: payout(3_000, { idempotency_key: replayKey }) },
    alice.cookie
  );
  await check("a repeat of the same key is a replay", () => assert.equal(keyedAgain.data.replayed, true));
  await check("the replay names the original transaction", () =>
    assert.equal(keyedAgain.data.transaction_id, keyed.data.transaction_id)
  );
  await check("the replay moves no money", () => assert.equal(balanceOf(alice.id), before - 2_500 - 3_000));
  const otherKey = await api(
    "/api/wallet/withdraw",
    { method: "POST", body: payout(3_000, { idempotency_key: crypto.randomUUID() }) },
    alice.cookie
  );
  await check("a different key is a different withdrawal, not a replay", () => {
    assert.equal(otherKey.data.replayed, undefined);
    assert.notEqual(otherKey.data.transaction_id, keyed.data.transaction_id);
  });

  console.log("\nA lost reply: the payout happened, so it must not be refunded or resent");
  // The provider creates the transfer but the reply never arrives. The old code
  // refunded here — paying the creator and the bank — and left no record of either.
  const bob = makeUser("lost", 50_000);
  const lostBaseline = (await transfers()).length;
  await stubMode("lose_reply");
  const lost = await api("/api/wallet/withdraw", { method: "POST", body: payout(2_000) }, bob.cookie);
  await check("the request does not claim success", () => assert.equal(lost.data.status, "pending_payout"));
  await check("the money is held, not refunded", () => assert.equal(balanceOf(bob.id), 50_000 - 2_000));
  await check("a row records that a transfer exists", () => assert.equal(withdrawalsFor(bob.id)[0]?.status, "pending_payout"));
  const heldId = withdrawalsFor(bob.id)[0].id;
  await check("the provider did create the transfer", async () => assert.equal((await transfers()).length, lostBaseline + 1));

  await stubMode("ok");
  const resolved = await settle(admin.cookie, heldId);
  await check("the sweep resolves it", () => assert.equal(resolved.data.settled, 1, JSON.stringify(resolved.data)));
  await check("it is completed, not refunded", () => assert.equal(withdrawalsFor(bob.id)[0].status, "completed"));
  await check("the wallet was not refunded", () => assert.equal(balanceOf(bob.id), 48_000));
  await check("the provider still has exactly one transfer for it", async () => assert.equal((await transfers()).length, lostBaseline + 1));
  await check("the user is told it went out", () =>
    assert.ok(notificationsFor(bob.id).some((n) => /paid out/i.test(n.message)), "no settlement notice")
  );

  console.log("\nA payout that failed at the provider is refunded — once");
  const cara = makeUser("fail", 20_000);
  await stubMode("fail_sync");
  const failed = await api("/api/wallet/withdraw", { method: "POST", body: payout(2_000) }, cara.cookie);
  await check("the failure is reported as a failure", () => assert.equal(failed.status, 502));
  await check("the wallet is refunded", () => assert.equal(balanceOf(cara.id), 20_000));
  await check("the row says refunded, never pending", () => assert.equal(withdrawalsFor(cara.id)[0]?.status, "refunded"));
  await check("the user is told the money is back", () =>
    assert.ok(notificationsFor(cara.id).some((n) => /back in your wallet/i.test(n.message)))
  );

  // Crashing the sweep half-way must not refund twice: run it repeatedly.
  for (let i = 0; i < 3; i += 1) await settle(admin.cookie);
  await check("repeated sweeps do not refund again", () => assert.equal(balanceOf(cara.id), 20_000));

  console.log("\nA withdrawal the provider never saw is safe to retry");
  const dave = makeUser("unsent", 20_000);
  await stubMode("never"); // no reply at all: the app cannot know anything
  const unsent = await api("/api/wallet/withdraw", { method: "POST", body: payout(2_000) }, dave.cookie);
  await check("the request leaves it pending", () => assert.equal(unsent.data.status, "pending_payout"));
  await check("the money is held", () => assert.equal(balanceOf(dave.id), 18_000));
  const unsentId = withdrawalsFor(dave.id)[0].id;
  await stubMode("ok");
  const sent = await settle(admin.cookie, unsentId);
  await check("the sweep sends it once it can reach the provider", () =>
    assert.equal(sent.data.settled, 1, JSON.stringify(sent.data))
  );
  await check("it completes", () => assert.equal(withdrawalsFor(dave.id)[0].status, "completed"));
  await check("the wallet stays debited exactly once", () => assert.equal(balanceOf(dave.id), 18_000));

  console.log("\nAbandoned payouts give the money back instead of holding it forever");
  // A row older than the grace period that the provider has no record of: holding
  // it forever is its own failure. Refund it, once.
  const eve = makeUser("stale", 20_000);
  {
    const d = db();
    const now = Date.now();
    const id = `wd_${crypto.randomBytes(9).toString("hex")}`;
    d.prepare(
      `INSERT INTO transactions (id, tx_ref, user_id, type, amount_cents, platform_fee_cents,
         creator_earning_cents, currency, status, metadata_json, idempotency_key, created_at)
       VALUES (?, ?, ?, 'withdrawal', 2000, 0, 0, 'USD', 'pending_payout', ?, ?, ?)`
    ).run(
      id,
      id,
      eve.id,
      JSON.stringify({ rail: "ng_ngn", transfer: { account_bank: "058", account_number: "0123456789", amount: 3000, currency: "NGN" } }),
      `stale-${id}`,
      now - 3 * 60 * 60 * 1000 // three hours ago, well past the grace period
    );
    // The money must already be out of the wallet, the way a real pending row
    // leaves it: holding the row is what the refund is against.
    d.prepare("UPDATE users SET wallet_balance_cents = wallet_balance_cents - 2000 WHERE id = ?").run(eve.id);
    d.close();
  }
  await stubMode("ok"); // provider has never seen that reference → "unknown" → past grace → refund
  const stale = await settle(admin.cookie);
  await check("the stale payout is refunded", () => assert.equal(stale.data.refunded, 1, JSON.stringify(stale.data)));
  await check("the money is back in the wallet", () => assert.equal(balanceOf(eve.id), 20_000));
  await check("the row is closed as refunded", () => assert.equal(withdrawalsFor(eve.id)[0].status, "refunded"));
  await settle(admin.cookie);
  await check("a second sweep does not refund it again", () => assert.equal(balanceOf(eve.id), 20_000));

  console.log("\nWhen the provider cannot be asked, nothing is decided");
  // The dangerous temptation here is to "help" — refund or resend. Both would be
  // guesses about someone else's money.
  const gina = makeUser("unknown", 20_000);
  await stubMode("lookup_error");
  const unsure = await api("/api/wallet/withdraw", { method: "POST", body: payout(2_000) }, gina.cookie);
  await check("the request stays pending rather than guessing", () => assert.equal(unsure.data.status, "pending_payout"));
  await check("the money is held, not refunded", () => assert.equal(balanceOf(gina.id), 18_000));
  const unsureId = withdrawalsFor(gina.id)[0].id;
  const unsureSweep = await settle(admin.cookie, unsureId);
  await check("a sweep that cannot reach the provider changes nothing", () =>
    assert.deepEqual(
      { settled: unsureSweep.data.settled, refunded: unsureSweep.data.refunded },
      { settled: 0, refunded: 0 }
    )
  );
  await check("still pending, still held", () => {
    assert.equal(withdrawalsFor(gina.id)[0].status, "pending_payout");
    assert.equal(balanceOf(gina.id), 18_000);
  });
  await stubMode("ok");
  await settle(admin.cookie, unsureId);
  await check("once the provider answers, it settles normally", () =>
    assert.equal(withdrawalsFor(gina.id)[0].status, "completed")
  );

  console.log("\nThe same withdrawal, deliberately, a second time");
  // The guard against retries must not become a guard against intent: a creator
  // may legitimately send the same amount to the same account twice. Two taps are
  // two intents (the client mints a key per tap), and both must go through.
  const hana = makeUser("repeat", 20_000);
  const once = await api("/api/wallet/withdraw", { method: "POST", body: payout(2_000) }, hana.cookie);
  await check("the first one pays out", () => assert.equal(once.status, 200));
  const twice = await api("/api/wallet/withdraw", { method: "POST", body: payout(2_000) }, hana.cookie);
  await check("the second one is a new payout, not a replay", () => assert.equal(twice.data.replayed, undefined));
  await check("both are recorded", () => assert.equal(withdrawalsFor(hana.id).length, 2));
  await check("the wallet paid for both", () => assert.equal(balanceOf(hana.id), 16_000));

  console.log("\nRefusals and limits");
  const poor = makeUser("poor", 100);
  const insufficient = await api("/api/wallet/withdraw", { method: "POST", body: payout(2_000) }, poor.cookie);
  await check("insufficient balance is a 400", () => assert.equal(insufficient.status, 400));
  await check("nothing is recorded for a refused withdrawal", () => assert.equal(withdrawalsFor(poor.id).length, 0));
  await check("the balance is untouched", () => assert.equal(balanceOf(poor.id), 100));

  const anonymous = await api("/api/wallet/withdraw", { method: "POST", body: payout() });
  await check("signed-out callers are refused", () => assert.equal(anonymous.status, 401));

  // A payout is real money at the provider, so the route allows a handful per
  // minute. Each attempt names its own intent, so the limiter — not idempotency —
  // is what has to stop the later ones.
  const frank = makeUser("flood", 100_000);
  let allowed = 0;
  let refused = 0;
  for (let i = 0; i < 8; i += 1) {
    const r = await api(
      "/api/wallet/withdraw",
      { method: "POST", body: payout(1_000, { idempotency_key: `flood-${i}-${crypto.randomUUID()}` }) },
      frank.cookie
    );
    if (r.status === 429) refused += 1;
    else if (r.status === 200) allowed += 1;
  }
  await check("a burst of withdrawals is rate limited", () => assert.equal(refused, 3));
  await check("only the allowed attempts reached the bank", () => assert.equal(allowed, 5));
  await check("only the allowed attempts are recorded", () => assert.equal(withdrawalsFor(frank.id).length, 5));
  await check("only the allowed attempts were debited", () => assert.equal(balanceOf(frank.id), 100_000 - 5_000));

  if (failures > 0) throw new Error(`${failures} withdrawal await check(s) failed`);
  console.log("\nWITHDRAWALS VERIFIED");
} finally {
  cleanup();
}
