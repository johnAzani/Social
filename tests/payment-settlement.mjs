// A paid charge must be credited even when the browser never comes back.
//
// The funding callback was the ONLY thing that ever settled a Flutterwave payment.
// It is the customer's browser landing on our URL — the one event that does not
// happen when the phone dies, the tab is closed, or the app is backgrounded at the
// wrong moment. In that case the money is with Flutterwave and our row sits
// `pending` forever: the user paid and has nothing, and no code path could ever
// find out. There was also no webhook at all, and nothing reconciling.
//
// Three sources now settle a payment and they all go through one function, so they
// cannot disagree or double-credit:
//
//   redirect  — the browser came back   (needs the customer to return)
//   webhook   — Flutterwave pushed us   (needs a dashboard setting + working DNS)
//   sweep     — we pull verify_by_reference (needs nothing but our own tx_ref)
//
// The sweep is the one that cannot fail, so most of this suite is about it.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { openTestDb } from "./lib/testdb.mjs";

// The provider stub runs in the harness process; this suite is a child process, so
// it is driven over HTTP. Reaching into a module object here would write to a
// second, private copy of the stub and every assertion would be about nothing.
const STUB = `http://127.0.0.1:${process.env.FLW_STUB_PORT || 3996}`;

async function stubPost(path, body = {}) {
  const res = await fetch(`${STUB}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return res.json();
}

/** Record a charge at the provider, exactly as a completed payment would. */
async function payCharge(txRef, { amount = 0, currency = "NGN", status = "successful", id } = {}) {
  const out = await stubPost("/__stub/pay", { tx_ref: txRef, amount, currency, status, id });
  return out.charge;
}

async function setProviderDown(down) {
  await stubPost("/__stub/down", { down });
}

async function stubState() {
  return (await fetch(`${STUB}/__stub/state`)).json();
}

const BASE = process.env.KORA_BASE || "http://127.0.0.1:3000";
const WEBHOOK_SECRET = process.env.FLW_WEBHOOK_SECRET_FOR_TESTS || "kora-test-webhook-hash";
const CRON_SECRET = process.env.CRON_SECRET_FOR_TESTS || "kora-test-cron-secret";

const created = { users: [] };

const db = () => openTestDb();

function cleanup() {
  const d = db();
  try {
    for (const id of created.users) {
      d.prepare("DELETE FROM transactions WHERE user_id = ?").run(id);
      d.prepare("DELETE FROM sessions WHERE user_id = ?").run(id);
      d.prepare("DELETE FROM notifications WHERE user_id = ?").run(id);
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
  const res = await fetch(`${BASE}${path}`, { ...opts, headers, redirect: opts.redirect ?? "manual" });
  const text = await res.text();
  let data = {};
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }
  return { status: res.status, data, location: res.headers.get("location") || "" };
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
  const rawToken = crypto.randomBytes(32).toString("hex");
  d.prepare(
    `INSERT INTO sessions (id, user_id, token_hash, user_agent, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    `ses_${crypto.randomBytes(9).toString("hex")}`,
    id,
    crypto.createHash("sha256").update(rawToken).digest("hex"),
    "payment-settlement-suite",
    now + 86_400_000,
    now
  );
  d.close();
  created.users.push(id);
  return { id, username, email: `${username}@example.test`, cookie: `kora_session=${rawToken}` };
}

/** Start a real funding checkout through the route, exactly as the client does. */
async function startFunding(user, localAmount = 7500, currency = "NGN") {
  const res = await api(
    "/api/payments/flutterwave/init",
    { method: "POST", body: { type: "wallet_fund", amount: localAmount, currency } },
    user.cookie
  );
  const d = db();
  const row = d
    .prepare("SELECT id, tx_ref, amount_cents, status FROM transactions WHERE user_id = ? ORDER BY created_at DESC LIMIT 1")
    .get(user.id);
  d.close();
  return { res, row };
}

function rowOf(userId) {
  const d = db();
  try {
    return d
      .prepare("SELECT id, tx_ref, status, amount_cents, flw_tx_id, metadata_json FROM transactions WHERE user_id = ? ORDER BY created_at DESC LIMIT 1")
      .get(userId);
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

function notifications(userId) {
  const d = db();
  try {
    return d.prepare("SELECT message FROM notifications WHERE user_id = ?").all(userId);
  } finally {
    d.close();
  }
}

/** Age a pending row so the sweep considers it (it ignores very new checkouts). */
function ageRow(userId, ms) {
  const d = db();
  d.prepare("UPDATE transactions SET created_at = created_at - ? WHERE user_id = ? AND status = 'pending'").run(ms, userId);
  d.close();
}

function webhook(body, hash = WEBHOOK_SECRET) {
  return api("/api/payments/flutterwave/webhook", {
    method: "POST",
    body,
    headers: hash ? { "verif-hash": hash } : {},
  });
}

function cron() {
  return api("/api/cron/settle-payments", {
    method: "POST",
    headers: { authorization: `Bearer ${CRON_SECRET}` },
  });
}

let failures = 0;
const check = async (label, fn) => {
  if (typeof fn !== "function") {
    failures += 1;
    console.log(`  FAIL  ${label}\n        check() needs an assertion function`);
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

try {
  await stubPost("/__stub/reset");

  console.log("A payment whose browser never came back");
  // The whole point. The customer paid, then closed the tab. Nothing else happens.
  const ghost = makeUser("ghost");
  const g = await startFunding(ghost);
  await check("checkout was created and is pending", () => {
    assert.equal(g.res.status, 200, JSON.stringify(g.res.data));
    assert.equal(g.row.status, "pending");
  });
  await check("no wallet credit yet (correct: they have not come back)", () => assert.equal(balanceOf(ghost.id), 0));

  const charge = await payCharge(g.row.tx_ref, { amount: 7500, currency: "NGN" });
  await check("Flutterwave now holds a successful charge", () => assert.equal(charge.status, "successful"));

  ageRow(ghost.id, 5 * 60_000);
  await check("the unattended sweep credits it", async () => {
    const res = await cron();
    assert.equal(res.status, 200, JSON.stringify(res.data));
    if (res.data.payments.credited !== 1) {
      throw new Error(`debug: row=${rowOf(ghost.id).metadata_json} calls=${JSON.stringify((await stubState()).verifyCalls)}`);
    }
    assert.equal(res.data.payments.credited, 1);
  });
  await check("the wallet is funded", () => assert.equal(balanceOf(ghost.id), 500));
  await check("the row is completed, and has Flutterwave's id", () => {
    const row = rowOf(ghost.id);
    assert.equal(row.status, "completed");
    assert.equal(String(row.flw_tx_id), String(charge.id));
  });
  await check("the user is told", () =>
    assert.ok(notifications(ghost.id).some((n) => /funded with \$5\.00/.test(n.message)), JSON.stringify(notifications(ghost.id)))
  );
  await check("a second sweep does not credit again", async () => {
    await cron();
    await cron();
    assert.equal(balanceOf(ghost.id), 500);
  });

  console.log("\nThe webhook settles it too — and races the sweep safely");
  const hooked = makeUser("hook");
  const h = await startFunding(hooked);
  await payCharge(h.row.tx_ref, { amount: 7500 });
  const badHash = await webhook({ event: "charge.completed", data: { tx_ref: h.row.tx_ref, status: "successful" } }, "wrong-hash");
  await check("a webhook with the wrong hash is refused", () => assert.equal(badHash.status, 401));
  await check("and credits nothing", () => assert.equal(balanceOf(hooked.id), 0));
  const noHash = await webhook({ event: "charge.completed", data: { tx_ref: h.row.tx_ref } }, null);
  await check("a webhook with no hash is refused", () => assert.equal(noHash.status, 401));

  // Webhook and sweep at the same time: exactly one credit.
  const [wh, cronRes] = await Promise.all([
    webhook({ event: "charge.completed", data: { id: 700999, tx_ref: h.row.tx_ref, status: "successful", amount: 7500, currency: "NGN" } }),
    cron(),
  ]);
  await check("both sources answered without an error", () =>
    assert.ok([wh.status, cronRes.status].every((s) => s === 200), `${wh.status}/${cronRes.status}`)
  );
  await check("the payment is credited exactly once", () => assert.equal(balanceOf(hooked.id), 500));
  await check("one notification, not two", () =>
    assert.equal(notifications(hooked.id).filter((n) => /funded/.test(n.message)).length, 1)
  );

  console.log("\nA webhook claiming success for a charge that does not exist");
  // `verif-hash` is a shared secret, not a body signature, so anyone who learns it
  // can post anything. The payload is only a set of identifiers: no charge at
  // Flutterwave, no credit.
  const forger = makeUser("forge");
  const f = await startFunding(forger);
  const forged = await webhook({ event: "charge.completed", data: { tx_ref: f.row.tx_ref, status: "successful", amount: 7500 } });
  await check("the webhook is accepted (the hash was valid)", () => assert.equal(forged.status, 200));
  await check("but nothing is credited for a charge Flutterwave does not have", () => assert.equal(balanceOf(forger.id), 0));
  await check("the row is left pending, not marked paid", () => assert.equal(rowOf(forger.id).status, "pending"));

  console.log("\nAmounts are checked against what we asked for");
  const cheapskate = makeUser("cheap");
  const c = await startFunding(cheapskate); // quoted ₦7,500
  await payCharge(c.row.tx_ref, { amount: 100 }); // paid ₦100
  ageRow(cheapskate.id, 5 * 60_000);
  await cron();
  await check("a short payment credits nothing", () => assert.equal(balanceOf(cheapskate.id), 0));
  await check("it is marked for review rather than silently credited or failed", () => {
    const meta = JSON.parse(rowOf(cheapskate.id).metadata_json || "{}");
    assert.equal(meta.review?.reason, "amount_or_currency_mismatch", JSON.stringify(meta));
  });
  await check("the row is not completed", () => assert.notEqual(rowOf(cheapskate.id).status, "completed"));

  // The redirect must not turn a short payment into a success either.
  const cheatRes = await api(
    `/api/payments/flutterwave/callback?status=successful&tx_ref=${encodeURIComponent(c.row.tx_ref)}&transaction_id=1`
  );
  await check("returning through the browser does not credit it either", () => assert.equal(balanceOf(cheapskate.id), 0));
  await check("and the browser is told to expect review, not success", () =>
    assert.match(cheatRes.location, /payment=review/)
  );

  console.log("\nA currency mismatch is not a payment");
  const wrongCur = makeUser("cur");
  const wc = await startFunding(wrongCur, 7500, "NGN");
  await payCharge(wc.row.tx_ref, { amount: 7500, currency: "GHS" });
  ageRow(wrongCur.id, 5 * 60_000);
  await cron();
  await check("nothing is credited across currencies", () => assert.equal(balanceOf(wrongCur.id), 0));

  console.log("\nWhen Flutterwave cannot be asked, nothing is decided");
  const unsure = makeUser("unsure");
  const u = await startFunding(unsure);
  await payCharge(u.row.tx_ref, { amount: 7500 });
  ageRow(unsure.id, 5 * 60_000);
  await setProviderDown(true);
  const downRes = await cron();
  await check("the sweep survives the outage", () => assert.equal(downRes.status, 200));
  await check("no credit is invented during an outage", () => assert.equal(balanceOf(unsure.id), 0));
  await check("the row is still pending, not failed", () => assert.equal(rowOf(unsure.id).status, "pending"));
  await check("and the browser redirect does not close it either", async () => {
    await api(`/api/payments/flutterwave/callback?status=cancelled&tx_ref=${encodeURIComponent(u.row.tx_ref)}`);
    assert.equal(rowOf(unsure.id).status, "pending");
  });
  await setProviderDown(false);
  await check("when the provider answers again, it credits", async () => {
    await cron();
    assert.equal(balanceOf(unsure.id), 500);
  });

  console.log("\nThe redirect still works on its own");
  const normal = makeUser("normal");
  const n = await startFunding(normal);
  await payCharge(n.row.tx_ref, { amount: 7500 });
  const paidCharge = (await stubState()).charges.find((x) => x.tx_ref === n.row.tx_ref);
  const normalRes = await api(
    `/api/payments/flutterwave/callback?status=successful&tx_ref=${encodeURIComponent(n.row.tx_ref)}&transaction_id=${paidCharge.id}`
  );
  await check("a normal return credits the wallet", () => assert.equal(balanceOf(normal.id), 500));
  await check("and redirects to success", () => assert.match(normalRes.location, /payment=success/));
  await check("a replay of the redirect credits nothing more", async () => {
    await api(`/api/payments/flutterwave/callback?status=successful&tx_ref=${encodeURIComponent(n.row.tx_ref)}`);
    assert.equal(balanceOf(normal.id), 500);
  });

  console.log("\nA cancelled checkout only closes when Flutterwave agrees");
  const cancel = makeUser("cancel");
  const cc = await startFunding(cancel);
  const cancelRes = await api(`/api/payments/flutterwave/callback?status=cancelled&tx_ref=${encodeURIComponent(cc.row.tx_ref)}`);
  await check("the browser is told it was cancelled", () => assert.match(cancelRes.location, /payment=cancelled/));
  await check("the row is closed as failed", () => assert.equal(rowOf(cancel.id).status, "failed"));

  // But if the money actually left (the customer paid, then hit back), the redirect
  // saying "cancelled" must not be believed over the charge itself.
  const backbutton = makeUser("backbtn");
  const bb = await startFunding(backbutton);
  await payCharge(bb.row.tx_ref, { amount: 7500 });
  const bbRes = await api(`/api/payments/flutterwave/callback?status=cancelled&tx_ref=${encodeURIComponent(bb.row.tx_ref)}`);
  await check("a 'cancelled' return still credits a charge that succeeded", () => assert.equal(balanceOf(backbutton.id), 500));
  await check("and the browser is told success, not cancellation", () => assert.match(bbRes.location, /payment=success/));

  console.log("\nThe cron endpoint is not a public button");
  const unauth = await api("/api/cron/settle-payments", { method: "POST" });
  await check("no token is refused", () => assert.equal(unauth.status, 401));
  const wrongToken = await api("/api/cron/settle-payments", { method: "POST", headers: { authorization: "Bearer nope" } });
  await check("a wrong token is refused", () => assert.equal(wrongToken.status, 401));

  console.log("\nNothing that is not a Flutterwave charge is touched");
  const spender = makeUser("spender", 10_000);
  {
    // A wallet spend row: status 'completed', type 'tip'. The sweep must not care.
    const d = db();
    d.prepare(
      `INSERT INTO transactions (id, tx_ref, user_id, type, amount_cents, platform_fee_cents,
         creator_earning_cents, currency, status, created_at)
       VALUES (?, ?, ?, 'tip', 500, 50, 450, 'USD', 'completed', ?)`
    ).run(`tx_${crypto.randomBytes(6).toString("hex")}`, `wallet_tip_test`, spender.id, Date.now());
    d.close();
  }
  const untouched = await cron();
  await check("a sweep leaves non-pending rows alone", () => assert.equal(untouched.data.payments.credited, 0));
  await check("and creates no notifications for them", () => assert.equal(notifications(spender.id).length, 0));

  if (failures > 0) throw new Error(`${failures} settlement check(s) failed`);
  console.log("\nPAYMENT SETTLEMENT VERIFIED");
} finally {
  cleanup();
}
