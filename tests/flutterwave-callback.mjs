// Money in: the Flutterwave callback must apply a payment exactly once, atomically.
//
// This handler is where money paid outside Elsku becomes money in a wallet, and it
// used to do it in the wrong order: mark the transaction 'completed', then credit.
// Two failures followed from that, and the second one is permanent:
//
//   1. The browser redirect and Flutterwave's own retry could both read 'pending'
//      and both credit — paid twice for one payment.
//   2. A crash between the two statements left the row 'completed', so every
//      later retry took the "already done" path and returned success. The user
//      had paid and had nothing, with no record that anything failed.
//
// The fix applies the claim, the credit and the notification in one atomic batch,
// with each effect conditional on the claim. This suite drives the handler with a
// stubbed Flutterwave verify endpoint and asserts all of it.
//
// Needs FLUTTERWAVE_SECRET_KEY plus FLUTTERWAVE_API_BASE pointed at this stub
// (loopback only), which is why it runs from tests/run-payments.mjs.
import assert from "node:assert/strict";
import http from "node:http";
import crypto from "node:crypto";
import { openTestDb } from "./lib/testdb.mjs";

const BASE = process.env.KORA_BASE || "http://127.0.0.1:3000";
const VERIFY_PORT = Number(process.env.FLW_STUB_PORT || 3998);

/** Flutterwave's verify reply for the next call — flipped per test case. */
let verifyReply = { ok: true, body: {}, httpStatus: 200 };
const verifyCalls = [];

const stub = http.createServer((req, res) => {
  if (req.url?.includes("/transactions/") && req.url.endsWith("/verify")) {
    verifyCalls.push(req.url);
    res.writeHead(verifyReply.httpStatus, { "content-type": "application/json" });
    res.end(JSON.stringify(verifyReply.body));
    return;
  }
  res.writeHead(404, { "content-type": "application/json" });
  res.end(JSON.stringify({ status: "error", message: "not found" }));
});
await new Promise((r, reject) => {
  stub.once("error", reject);
  stub.listen(VERIFY_PORT, "127.0.0.1", r);
});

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

function makeUser(prefix, balanceCents = 0) {
  const d = db();
  const now = Date.now();
  const id = `usr_${crypto.randomBytes(9).toString("hex")}`;
  const username = `${prefix}_${crypto.randomBytes(3).toString("hex")}`;
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = `${salt}:${crypto.scryptSync(crypto.randomBytes(24).toString("hex"), salt, 64).toString("hex")}`;
  d.prepare(
    `INSERT INTO users (id, username, email, password_hash, display_name, wallet_balance_cents, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, username, `${username}@example.test`, hash, username, balanceCents, now, now);
  d.close();
  created.users.push(id);
  return { id, username };
}

/** A pending wallet_fund row, exactly as /api/payments/flutterwave/init writes it. */
function makePendingFund(userId, { usdCents = 5_000, localAmount = 7_500, currency = "NGN" } = {}) {
  const d = db();
  const id = `tx_${crypto.randomBytes(9).toString("hex")}`;
  const txRef = `elsku_wallet_fund_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
  d.prepare(
    `INSERT INTO transactions (id, tx_ref, user_id, type, amount_cents, platform_fee_cents,
       creator_earning_cents, currency, status, metadata_json, created_at)
     VALUES (?, ?, ?, 'wallet_fund', ?, 0, 0, ?, 'pending', ?, ?)`
  ).run(
    id,
    txRef,
    userId,
    usdCents,
    currency,
    JSON.stringify({ local_amount: localAmount, local_currency: currency, usd_cents: usdCents }),
    Date.now()
  );
  d.close();
  created.tx.push(id);
  return { id, txRef };
}

function txStatus(id) {
  const d = db();
  try {
    return d.prepare("SELECT status FROM transactions WHERE id = ?").get(id)?.status;
  } finally {
    d.close();
  }
}

function balanceOf(userId) {
  const d = db();
  try {
    return Number(d.prepare("SELECT wallet_balance_cents b FROM users WHERE id = ?").get(userId)?.b || 0);
  } finally {
    d.close();
  }
}

/** Notifications are keyed to the transaction, so count those for one payment. */
function notificationCount(txId) {
  const d = db();
  try {
    return d.prepare("SELECT COUNT(*) c FROM notifications WHERE entity_id = ?").get(txId).c;
  } finally {
    d.close();
  }
}

/** Hit the callback the way Flutterwave's redirect does, without following it. */
async function callback({ txRef, transactionId = `flw_${crypto.randomBytes(6).toString("hex")}`, status = "successful" }) {
  const res = await fetch(
    `${BASE}/api/payments/flutterwave/callback?status=${status}&tx_ref=${encodeURIComponent(txRef)}&transaction_id=${transactionId}`,
    { redirect: "manual" }
  );
  const location = res.headers.get("location") || "";
  return { status: res.status, location, outcome: new URL(location, BASE).searchParams.get("payment") };
}

function expectVerified({ usdCents = 5_000, localAmount = 7_500, currency = "NGN", txRef }) {
  verifyReply = {
    ok: true,
    httpStatus: 200,
    body: {
      status: "success",
      data: { status: "successful", tx_ref: txRef, amount: localAmount, currency },
    },
  };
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

const funder = makeUser("fund", 0);

try {
  console.log("Happy path");
  const fund1 = makePendingFund(funder.id);
  expectVerified({ txRef: fund1.txRef });
  const first = await callback({ txRef: fund1.txRef });
  check("the callback reports success", () => assert.equal(first.outcome, "success"));
  check("the wallet is credited", () => assert.equal(balanceOf(funder.id), 5_000));
  check("the transaction is completed", () => assert.equal(txStatus(fund1.id), "completed"));
  check("one notification is written", () => assert.equal(notificationCount(fund1.id), 1));

  console.log("\nA replayed callback must not credit again");
  const replay = await callback({ txRef: fund1.txRef });
  check("the replay still reports success (idempotent from the client's view)", () =>
    assert.equal(replay.outcome, "success")
  );
  check("the balance is unchanged by the replay", () => assert.equal(balanceOf(funder.id), 5_000));
  check("no second notification", () => assert.equal(notificationCount(fund1.id), 1));

  console.log("\nConcurrent callbacks (browser redirect + Flutterwave retry)");
  const fund2 = makePendingFund(funder.id);
  expectVerified({ txRef: fund2.txRef });
  const before = balanceOf(funder.id);
  const racing = await Promise.all([
    callback({ txRef: fund2.txRef }),
    callback({ txRef: fund2.txRef }),
    callback({ txRef: fund2.txRef }),
  ]);
  check("all concurrent callbacks report success or processing", () =>
    assert.ok(racing.every((r) => r.outcome === "success" || r.outcome === "processing"), racing.map((r) => r.outcome).join(","))
  );
  check("the racing callbacks credit exactly once", () => assert.equal(balanceOf(funder.id) - before, 5_000));
  check("no duplicate notification from the race", () => assert.equal(notificationCount(fund2.id), 1));

  console.log("\nA rejected verification changes nothing");
  const fund3 = makePendingFund(funder.id);
  verifyReply = {
    ok: true,
    httpStatus: 200,
    body: {
      status: "success",
      // Underpaid: the quoted local amount was 7,500, this says 100.
      data: { status: "successful", tx_ref: fund3.txRef, amount: 100, currency: "NGN" },
    },
  };
  const before3 = balanceOf(funder.id);
  const underpaid = await callback({ txRef: fund3.txRef });
  // Changed on purpose when settlement was unified: a charge that is paid but for
  // the wrong amount is NOT "failed" — the money is real and someone has to look at
  // it. Reporting failure would invite a refund that may already have been sent, and
  // would hide the customer's money from support. The row stays pending with the
  // numbers recorded for review.
  check("an underpaid charge is held for review, not credited", () => assert.equal(underpaid.outcome, "review"));
  check("nothing is credited for a refused charge", () => assert.equal(balanceOf(funder.id), before3));
  check("the row is not completed and stays pending for a human", () => assert.equal(txStatus(fund3.id), "pending"));
  check("and the discrepancy is recorded for review", () => {
    const d = db();
    const meta = JSON.parse(d.prepare("SELECT metadata_json FROM transactions WHERE id = ?").get(fund3.id).metadata_json || "{}");
    d.close();
    assert.equal(meta.review?.reason, "amount_or_currency_mismatch");
  });

  // A mismatched tx_ref is the classic forged-callback attempt.
  const fund4 = makePendingFund(funder.id);
  verifyReply = {
    ok: true,
    httpStatus: 200,
    body: { status: "success", data: { status: "successful", tx_ref: "someone_elses_ref", amount: 7_500, currency: "NGN" } },
  };
  const before4 = balanceOf(funder.id);
  const forged = await callback({ txRef: fund4.txRef });
  check("a verification reply for a different tx_ref is refused", () =>
    assert.ok(["failed", "review"].includes(forged.outcome), forged.outcome)
  );
  check("nothing is credited for a forged callback", () => assert.equal(balanceOf(funder.id), before4));

  console.log("\nA payment that fails to apply is not lost");
  // Simulate the crash the old code could not survive: the claim lands but the
  // effect does not. Under the old order this left 'completed' with no credit,
  // which every retry then treated as done.
  const fund5 = makePendingFund(funder.id);
  expectVerified({ txRef: fund5.txRef });
  const before5 = balanceOf(funder.id);
  {
    const d = db();
    // A stale 'processing' claim, as if a previous process died mid-apply.
    d.prepare("UPDATE transactions SET status = 'processing' WHERE id = ?").run(fund5.id);
    d.close();
  }
  const stuck = await callback({ txRef: fund5.txRef });
  check("a stuck claim is reported as processing, not success", () => assert.equal(stuck.outcome, "processing"));
  check("the stuck payment did not silently credit", () => assert.equal(balanceOf(funder.id), before5));

  // Releasing the claim (what a retry after a failed batch would see) lets the
  // payment land normally — the money is recoverable, which it was not before.
  {
    const d = db();
    d.prepare("UPDATE transactions SET status = 'pending' WHERE id = ?").run(fund5.id);
    d.close();
  }
  const recovered = await callback({ txRef: fund5.txRef });
  check("a retried payment is applied after the claim is released", () => assert.equal(recovered.outcome, "success"));
  check("the recovered payment credits exactly once", () => assert.equal(balanceOf(funder.id) - before5, 5_000));

  console.log("\nMissing configuration and unknown refs");
  const unknown = await callback({ txRef: "elsku_wallet_fund_nonexistent" });
  check("an unknown tx_ref is not found", () => assert.equal(unknown.outcome, "not_found"));
  const cancelled = await callback({ txRef: fund1.txRef, status: "cancelled" });
  check("a non-success status on an already-settled payment still reports success", () =>
    assert.equal(cancelled.outcome, "success")
  );

  // And when nothing was settled, "cancelled" is only believed if Flutterwave agrees
  // the charge did not succeed — the query string is attacker-controlled.
  const fund6 = makePendingFund(funder.id);
  const cancelledReal = await callback({ txRef: fund6.txRef, status: "cancelled" });
  check("a cancelled checkout is reported as cancelled when the provider agrees", () =>
    assert.equal(cancelledReal.outcome, "cancelled")
  );
  check("and the row is closed as failed, not left dangling", () => assert.equal(txStatus(fund6.id), "failed"));

  if (failures > 0) throw new Error(`${failures} payment check(s) failed`);
  console.log("\nFLUTTERWAVE CALLBACK VERIFIED");
} finally {
  cleanup();
  stub.close();
}
