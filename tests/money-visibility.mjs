// Money that needs a person, and money that came back out.
//
// Four failures this suite exists for, each one found by reading the code rather
// than by a crash:
//
//  1. A refund or chargeback was invisible. `verify` keeps reporting a refunded
//     charge as `successful`, and refund webhooks are off by default on Flutterwave,
//     so nothing in the app ever learned that money had gone back to a customer.
//     The wallet stayed credited forever.
//  2. A successful charge in the *wrong amount* was held `pending` with a review note
//     that only a database client could see. No endpoint, no panel, no way to act.
//  3. A withdrawal stuck in `pending_payout` could only be resolved by waiting for a
//     sweep, or by curl.
//  4. A store purchase moved money in three separate writes, so a crash between them
//     charged a buyer and paid nobody — and the "escrow" the dispute route branched on
//     was written as 0 on every order, so that branch could never run.
//
// Every assertion below is about the app's own database and the app's own HTTP
// surface. The provider is a stub reached over loopback, never a mocked module.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { openTestDb } from "./lib/testdb.mjs";

const STUB = `http://127.0.0.1:${process.env.FLW_STUB_PORT || 3997}`;
const BASE = process.env.KORA_BASE || "http://127.0.0.1:3000";
const CRON_SECRET = process.env.CRON_SECRET_FOR_TESTS || "kora-test-cron-secret";

async function stubPost(path, body = {}) {
  const res = await fetch(`${STUB}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return res.json();
}

const created = { users: [], stores: [], products: [], campaigns: [], posts: [] };
const db = () => openTestDb();

function cleanup() {
  const d = db();
  try {
    for (const id of created.users) {
      d.prepare("DELETE FROM store_orders WHERE buyer_id = ? OR seller_id = ?").run(id, id);
      d.prepare("DELETE FROM transactions WHERE user_id = ? OR recipient_id = ?").run(id, id);
      d.prepare("DELETE FROM notifications WHERE user_id = ?").run(id);
      d.prepare("DELETE FROM sessions WHERE user_id = ?").run(id);
      d.prepare("DELETE FROM audit_logs WHERE actor_id = ?").run(id);
    }
    for (const id of created.campaigns) {
      d.prepare("DELETE FROM ad_impressions WHERE campaign_id = ?").run(id);
      d.prepare("DELETE FROM ad_campaigns WHERE id = ?").run(id);
    }
    for (const id of created.posts) d.prepare("DELETE FROM posts WHERE id = ?").run(id);
    for (const id of created.products) d.prepare("DELETE FROM store_products WHERE id = ?").run(id);
    for (const id of created.stores) d.prepare("DELETE FROM stores WHERE id = ?").run(id);
    for (const id of created.users) d.prepare("DELETE FROM users WHERE id = ?").run(id);
  } finally {
    try {
      d.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    } catch {
      // workerd may be holding the WAL
    }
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
  return { status: res.status, data };
}

/** Create a user with a real session cookie, so routes see an authenticated caller. */
function makeUser({ prefix = "mv", balanceCents = 0, role = "user" } = {}) {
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
    "INSERT INTO sessions (id, user_id, token_hash, user_agent, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)"
  ).run(
    `ses_${crypto.randomBytes(9).toString("hex")}`,
    id,
    crypto.createHash("sha256").update(rawToken).digest("hex"),
    "money-visibility-suite",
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

function txOf(txRef) {
  const d = db();
  try {
    return d.prepare("SELECT * FROM transactions WHERE tx_ref = ?").get(txRef);
  } finally {
    d.close();
  }
}

function txById(id) {
  const d = db();
  try {
    return d.prepare("SELECT * FROM transactions WHERE id = ?").get(id);
  } finally {
    d.close();
  }
}

function notificationsOf(userId) {
  const d = db();
  try {
    return d.prepare("SELECT message FROM notifications WHERE user_id = ?").all(userId).map((r) => r.message);
  } finally {
    d.close();
  }
}

function ageRow(txRef, ms) {
  const d = db();
  d.prepare("UPDATE transactions SET created_at = created_at - ? WHERE tx_ref = ?").run(ms, txRef);
  d.close();
}

function cron() {
  return api("/api/cron/settle-payments", {
    method: "POST",
    headers: { authorization: `Bearer ${CRON_SECRET}` },
  });
}

/** Fund a wallet through the real checkout route, then pay it at the stub. */
async function fundedWallet(user, localAmount = 7500) {
  const init = await api(
    "/api/payments/flutterwave/init",
    { method: "POST", body: { type: "wallet_fund", amount: localAmount, currency: "NGN" } },
    user.cookie
  );
  if (init.status !== 200) throw new Error(`init failed: ${init.status} ${JSON.stringify(init.data)}`);
  const ref = init.data.tx_ref || init.data.txRef;
  const paid = await stubPost("/__stub/pay", { tx_ref: ref, amount: localAmount, currency: "NGN" });
  ageRow(ref, 5 * 60_000);
  await cron();
  return { txRef: ref, chargeId: paid.charge.id, tx: txOf(ref) };
}

/** A campaign owned by `owner` (or a house campaign when owner is null). */
function makeCampaign({ owner = null, budgetCents = 1000, cpvCents = 10, sharePct = 50, status = "active", format = "image_banner", paymentMode = "standard" } = {}) {
  const d = db();
  const id = `cmp_${crypto.randomBytes(9).toString("hex")}`;
  const now = Date.now();
  d.prepare(
    `INSERT INTO ad_campaigns (id, advertiser_name, format, status, creative_type, creative_url, headline,
       budget_cents, spent_cents, refunded_cents, cpv_cents, creator_share_pct, payment_mode, cta_url, starts_at, ends_at,
       created_at, updated_at, created_by_user_id)
     VALUES (?, ?, ?, ?, 'image', 'https://example.com/a.jpg', 'Test ad', ?, 0, 0, ?, ?, ?, 'https://example.com', 0, 0, ?, ?, ?)`
  ).run(id, "Test Advertiser", format, status, budgetCents, cpvCents, sharePct, paymentMode, now, now, owner);
  d.close();
  created.campaigns.push(id);
  return id;
}

function makePostOf(authorId, content = "A post to monetize") {
  const d = db();
  const id = `pst_${crypto.randomBytes(9).toString("hex")}`;
  const now = Date.now();
  d.prepare("INSERT INTO posts (id, author_id, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
    .run(id, authorId, content, now, now);
  d.close();
  created.posts.push(id);
  return id;
}

function campaignOf(id) {
  const d = db();
  try {
    return d.prepare("SELECT * FROM ad_campaigns WHERE id = ?").get(id);
  } finally {
    d.close();
  }
}

/** Charge one impression through the real public endpoint. */
let ipCounter = 0;
const ipBase = Math.floor(Math.random() * 240) + 8;
const nextIp = () => `10.${ipBase}.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;
async function impression(campaignId, postId) {
  return api(
    "/api/ads/impression",
    { method: "POST", body: { campaignId, postId }, headers: { "x-forwarded-for": nextIp() } }
  );
}

function addServe(campaignId, { userId = null, postId = null, format = "video_preroll", priceCents = 100, costCents = 0, createdAt = Date.now(), charged = 0 } = {}) {
  const d = db();
  const id = `adi_${crypto.randomBytes(9).toString("hex")}`;
  const viewerKey = userId || `ip_test_${crypto.randomBytes(6).toString("hex")}`;
  d.prepare(
    `INSERT INTO ad_impressions (id, campaign_id, user_id, post_id, format, cost_cents, creator_share_cents,
       viewer_key, created_at, charged, price_cents)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`
  ).run(id, campaignId, userId, postId, format, costCents, viewerKey, createdAt, charged, priceCents);
  d.close();
  return id;
}

async function verifiedView(serveId) {
  return api("/api/ads/view", {
    method: "POST",
    body: { serveId },
    headers: { "x-forwarded-for": nextIp() },
  });
}

/**
 * Pay an advertiser and give them a live campaign.
 *
 * Real path end to end: the wallet is funded through Flutterwave, the campaign is
 * created through `/api/ads/create` (which debits the full budget into escrow), and
 * an admin approves it. Sponsored polls are used because they are the format with a
 * public charge endpoint that targets one campaign deterministically.
 */
async function advertiserWithCampaign({ admin, walletCents, budgetCents, cpvCents = 10, sharePct = 50 }) {
  const advertiser = makeUser({ prefix: "adv" });
  const local = Math.round((walletCents / 100) * 1500);
  await fundedWallet(advertiser, local);
  const createRes = await api(
    "/api/ads/create",
    {
      method: "POST",
      body: {
        format: "sponsored_poll",
        advertiser_name: "Elsku Test Co",
        headline: "Which do you prefer?",
        question: "Which do you prefer?",
        options: ["This one", "That one"],
        budget_cents: budgetCents,
        cpv_cents: cpvCents,
        creator_share_pct: sharePct,
      },
    },
    advertiser.cookie
  );
  if (createRes.status !== 200) {
    throw new Error(`ad create failed: ${createRes.status} ${JSON.stringify(createRes.data)}`);
  }
  const campaignId = createRes.data.campaignId;
  created.campaigns.push(campaignId);
  const approve = await api(`/api/admin/ads/${campaignId}`, { method: "PATCH", body: { status: "active" } }, admin.cookie);
  if (approve.status !== 200) throw new Error(`approve failed: ${approve.status} ${JSON.stringify(approve.data)}`);
  const camp = campaignOf(campaignId);
  if (camp.post_id) created.posts.push(camp.post_id);
  return { advertiser, campaignId, postId: camp.post_id };
}

let failures = 0;
const check = async (label, fn) => {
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

  // ---------------------------------------------------------------------------
  console.log("A refunded charge is clawed back, exactly once");
  const earner = makeUser({ prefix: "earn" });
  const funded = await fundedWallet(earner);
  await check("the wallet was credited first, so there is something to reverse", () =>
    assert.equal(balanceOf(earner.id), 500)
  );
  await check("the charge is completed and has Flutterwave's numeric id", () => {
    const tx = txOf(funded.txRef);
    assert.equal(tx.status, "completed");
    assert.equal(String(tx.flw_tx_id), String(funded.chargeId));
    assert.equal(Number(tx.refund_cents || 0), 0);
  });

  // A full refund of the ₦7,500 charge. `verify` still says successful — that is the
  // whole reason this cannot be detected in settleCharge.
  await stubPost("/__stub/refund", { transaction_id: funded.chargeId, amount: 7500, partial: false });
  let res = await cron();
  await check("the sweep survives and reports the reversal", () => {
    assert.equal(res.status, 200, JSON.stringify(res.data));
    assert.equal(res.data.reversals.reversed, 1, JSON.stringify(res.data.reversals));
  });
  await check("the wallet gives the money back", () => assert.equal(balanceOf(earner.id), 0));
  await check("the row records what came back, and why", () => {
    const tx = txOf(funded.txRef);
    assert.equal(Number(tx.refund_cents), 500);
    assert.equal(tx.reversal_state, "full");
  });
  await check("the user is told, in words that match what happened", () =>
    assert.ok(
      notificationsOf(earner.id).some((m) => /refunded by your bank or card issuer/.test(m)),
      JSON.stringify(notificationsOf(earner.id))
    )
  );
  await check("a second sweep does not claw it back twice", async () => {
    await cron();
    await cron();
    assert.equal(balanceOf(earner.id), 0);
    assert.equal(Number(txOf(funded.txRef).refund_cents), 500);
  });
  await check("only one 'we took your money' notification was sent", () =>
    assert.equal(notificationsOf(earner.id).filter((m) => /refunded by your bank/.test(m)).length, 1)
  );

  // ---------------------------------------------------------------------------
  console.log("\nA partial refund is proportional, not all-or-nothing");
  const partialUser = makeUser({ prefix: "part" });
  const pfund = await fundedWallet(partialUser); // ₦7,500 → $5.00
  await stubPost("/__stub/refund", { transaction_id: pfund.chargeId, amount: 1500, partial: true }); // ₦1,500
  await cron();
  await check("a ₦1,500 refund of ₦7,500 takes back $1.00 of $5.00", () => assert.equal(balanceOf(partialUser.id), 400));
  await check("the row is 'partial', not 'full'", () => assert.equal(txOf(pfund.txRef).reversal_state, "partial"));
  await check("the notice says partial, and how much", () =>
    assert.ok(
      notificationsOf(partialUser.id).some((m) => /partial refund of \$1\.00/.test(m)),
      JSON.stringify(notificationsOf(partialUser.id))
    )
  );

  // A second, larger refund: the delta is applied, not the total again.
  await stubPost("/__stub/refund", { transaction_id: pfund.chargeId, amount: 7500 - 1500, partial: true });
  await cron();
  await check("a later top-up refund applies only the difference", () => assert.equal(balanceOf(partialUser.id), 0));
  await check("and the row becomes 'full'", () => {
    const tx = txOf(pfund.txRef);
    assert.equal(tx.reversal_state, "full");
    assert.equal(Number(tx.refund_cents), 500);
  });

  // ---------------------------------------------------------------------------
  console.log("\nA refund that has not landed is not money owed yet");
  const pendingRefundUser = makeUser({ prefix: "pref" });
  const prefund = await fundedWallet(pendingRefundUser);
  await stubPost("/__stub/refund", {
    transaction_id: prefund.chargeId,
    amount: 7500,
    status: "failed",
    partial: false,
  });
  await cron();
  await check("a failed refund claws nothing back", () => assert.equal(balanceOf(pendingRefundUser.id), 500));
  await check("and the row is not marked reversed", () => {
    const tx = txOf(prefund.txRef);
    assert.notEqual(tx.reversal_state, "full");
    assert.equal(Number(tx.refund_cents || 0), 0);
  });

  // ---------------------------------------------------------------------------
  console.log("\nWhen refund history cannot be read, that is recorded — not assumed empty");
  const blindUser = makeUser({ prefix: "blind" });
  const bfund = await fundedWallet(blindUser);
  await stubPost("/__stub/refunds-unavailable", { on: true });
  await cron();
  await check("nothing is debited on an unreadable refund list", () => assert.equal(balanceOf(blindUser.id), 500));
  await check("the row says the check could not run", () =>
    assert.equal(txOf(bfund.txRef).reversal_state, "unknown_refundability")
  );
  await stubPost("/__stub/refunds-unavailable", { on: false });

  // ---------------------------------------------------------------------------
  console.log("\nA tip refund debits the creator who was paid, not the sender");
  const sender = makeUser({ prefix: "snd" });
  const creator = makeUser({ prefix: "crt" });
  // The exact row settleCharge creates for a tip: $5.00 gross, $4.50 to the creator.
  const tipRef = `tip_${crypto.randomBytes(4).toString("hex")}`;
  const tipChargeId = 812_345;
  {
    const d = db();
    d.prepare(
      `INSERT INTO transactions (id, tx_ref, user_id, recipient_id, post_id, type, amount_cents,
         platform_fee_cents, creator_earning_cents, currency, status, flw_tx_id, metadata_json, created_at)
       VALUES (?, ?, ?, ?, NULL, 'tip', 500, 50, 450, 'USD', 'completed', ?, ?, ?)`
    ).run(
      `tx_${crypto.randomBytes(9).toString("hex")}`,
      tipRef,
      sender.id,
      creator.id,
      String(tipChargeId),
      JSON.stringify({ local_currency: "USD" }),
      Date.now()
    );
    d.prepare("UPDATE users SET wallet_balance_cents = wallet_balance_cents + 450 WHERE id = ?").run(creator.id);
    d.prepare("UPDATE users SET wallet_balance_cents = wallet_balance_cents + 0 WHERE id = ?").run(sender.id);
    d.close();
  }
  await stubPost("/__stub/refund", { transaction_id: tipChargeId, amount: 5, partial: false });
  await cron();
  await check("the creator's $4.50 is taken back", () => assert.equal(balanceOf(creator.id), 0));
  await check("the sender is not charged for money they never received", () => assert.equal(balanceOf(sender.id), 0));
  await check("the creator is told why their balance moved", () =>
    assert.ok(
      notificationsOf(creator.id).some((m) => /tip was refunded to the sender/.test(m)),
      JSON.stringify(notificationsOf(creator.id))
    )
  );

  // ---------------------------------------------------------------------------
  console.log("\nA partial tip refund takes back the same fraction of the creator's share");
  // $5.00 gross, 10% fee, $4.50 to the creator. Half the charge is refunded, so half the
  // creator's earning comes back — not the whole thing, and not a cent of the sender's.
  const halfSender = makeUser({ prefix: "hsnd" });
  const halfCreator = makeUser({ prefix: "hcrt" });
  const halfChargeId = 812_777;
  const halfRef = `tiph_${crypto.randomBytes(4).toString("hex")}`;
  {
    const d = db();
    d.prepare(
      `INSERT INTO transactions (id, tx_ref, user_id, recipient_id, post_id, type, amount_cents,
         platform_fee_cents, creator_earning_cents, currency, status, flw_tx_id, metadata_json, created_at)
       VALUES (?, ?, ?, ?, NULL, 'tip', 500, 50, 450, 'USD', 'completed', ?, ?, ?)`
    ).run(
      `tx_${crypto.randomBytes(9).toString("hex")}`,
      halfRef,
      halfSender.id,
      halfCreator.id,
      String(halfChargeId),
      JSON.stringify({ local_currency: "USD" }),
      Date.now()
    );
    d.prepare("UPDATE users SET wallet_balance_cents = wallet_balance_cents + 450 WHERE id = ?").run(halfCreator.id);
    d.close();
  }
  await stubPost("/__stub/refund", { transaction_id: halfChargeId, amount: 2.5, partial: true });
  await cron();
  await check("the creator keeps the half that was not refunded", () => assert.equal(balanceOf(halfCreator.id), 225));
  await check("the row records a partial reversal of $2.25", () => {
    const tx = txOf(halfRef);
    assert.equal(Number(tx.refund_cents), 225);
    assert.equal(tx.reversal_state, "partial");
  });
  await check("the sender still pays nothing", () => assert.equal(balanceOf(halfSender.id), 0));

  // ---------------------------------------------------------------------------
  console.log("\nA refund on a charge that bought access is recorded, never invented as a debit");
  const proUser = makeUser({ prefix: "pro" });
  const proRef = `pro_${crypto.randomBytes(4).toString("hex")}`;
  const proChargeId = 812_999;
  {
    const d = db();
    d.prepare(
      `INSERT INTO transactions (id, tx_ref, user_id, recipient_id, post_id, type, amount_cents,
         platform_fee_cents, creator_earning_cents, currency, status, flw_tx_id, metadata_json, created_at)
       VALUES (?, ?, ?, NULL, NULL, 'pro_subscription', 300, 0, 0, 'USD', 'completed', ?, ?, ?)`
    ).run(
      `tx_${crypto.randomBytes(9).toString("hex")}`,
      proRef,
      proUser.id,
      String(proChargeId),
      JSON.stringify({ local_currency: "USD" }),
      Date.now()
    );
    d.close();
  }
  await stubPost("/__stub/refund", { transaction_id: proChargeId, amount: 3, partial: false });
  await cron();
  await check("no wallet is debited for a badge", () => assert.equal(balanceOf(proUser.id), 0));
  await check("the reversal is still recorded and visible", () => {
    const tx = txOf(proRef);
    assert.equal(tx.reversal_state, "full");
    assert.equal(Number(tx.refund_cents || 0), 0);
    const meta = JSON.parse(tx.metadata_json || "{}");
    assert.match(String(meta.reversal_note || ""), /granted access, not wallet money/);
  });

  // ---------------------------------------------------------------------------
  console.log("\nThe sweep reaches every charge, not just the newest five");
  // The first version ordered by created_at and took five, which re-read the same newest
  // rows on every pass: a charge old enough to fall outside that window was never asked
  // about, so a refund on it could never be seen. Twenty charges with a refund on the
  // OLDEST one is the shape of that bug.
  await stubPost("/__stub/refunds-unavailable", { on: false });
  const tailUser = makeUser({ prefix: "tail" });
  const sweepChargeIds = [];
  {
    const d = db();
    const base = Date.now();
    for (let i = 0; i < 20; i += 1) {
      const id = `tx_${crypto.randomBytes(9).toString("hex")}`;
      const chargeId = 830_000 + i;
      sweepChargeIds.push(chargeId);
      d.prepare(
        `INSERT INTO transactions (id, tx_ref, user_id, type, amount_cents, platform_fee_cents,
           creator_earning_cents, currency, status, flw_tx_id, metadata_json, created_at)
         VALUES (?, ?, ?, 'wallet_fund', 500, 0, 0, 'USD', 'completed', ?, ?, ?)`
      ).run(
        id,
        `sweep_${i}_${crypto.randomBytes(4).toString("hex")}`,
        tailUser.id,
        String(chargeId),
        JSON.stringify({ local_currency: "USD" }),
        // Two hours apart, oldest last: the oldest is ~38h back, well inside the window.
        base - i * 2 * 60 * 60_000
      );
    }
    d.close();
  }
  // The refund is on the OLDEST charge (i = 19).
  await stubPost("/__stub/refund", { transaction_id: sweepChargeIds[19], amount: 5, partial: false });
  let passesToFindIt = 0;
  let found = false;
  for (let pass = 0; pass < 6 && !found; pass += 1) {
    passesToFindIt += 1;
    await cron();
    const d = db();
    const row = d
      .prepare("SELECT reversal_state, refund_cents FROM transactions WHERE flw_tx_id = ?")
      .get(String(sweepChargeIds[19]));
    d.close();
    found = row && Number(row.refund_cents) > 0;
  }
  await check("a refund on the oldest of twenty charges is found within a few sweeps", () =>
    assert.ok(found, `the sweep looked at the newest rows every pass and never reached it (${passesToFindIt} passes)`)
  );
  await check("and it took more than one sweep, which is what makes the ordering matter", () =>
    assert.ok(passesToFindIt > 1, `found on pass ${passesToFindIt}`)
  );

  // ---------------------------------------------------------------------------
  console.log("\nA charge with no provider id is re-identified, not abandoned");
  // A wallet credit whose provider id was never stored used to be marked
  // `unknown_refundability` and never asked about again — a permanent dead end on a charge
  // a customer may well have had refunded. First choice is to *re-learn the id*:
  // `tx_ref` is the reference we minted ourselves, and verifying by it returns the same
  // charge including its numeric id.
  const noIdUser = makeUser({ prefix: "noid" });
  const noIdRef = `noid_${crypto.randomBytes(4).toString("hex")}`;
  const paid = await stubPost("/__stub/pay", { tx_ref: noIdRef, amount: 7500, currency: "NGN" });
  const noIdCharge = paid.charge;
  {
    const d = db();
    d.prepare(
      `INSERT INTO transactions (id, tx_ref, user_id, type, amount_cents, platform_fee_cents,
         creator_earning_cents, currency, status, flw_tx_id, metadata_json, created_at)
       VALUES (?, ?, ?, 'wallet_fund', 500, 0, 0, 'USD', 'completed', NULL, ?, ?)`
    ).run(
      `tx_${crypto.randomBytes(9).toString("hex")}`,
      noIdRef,
      noIdUser.id,
      JSON.stringify({ local_currency: "NGN", local_amount: 7500 }),
      Date.now() - 3 * 60 * 60_000
    );
    d.prepare("UPDATE users SET wallet_balance_cents = wallet_balance_cents + 500 WHERE id = ?").run(noIdUser.id);
    d.close();
  }
  await stubPost("/__stub/refund", { transaction_id: noIdCharge.id, amount: 7500, partial: false });
  await cron();
  await check("the missing provider id is recovered from our own tx_ref", () => {
    assert.equal(String(txOf(noIdRef).flw_tx_id), String(noIdCharge.id));
  });
  await check("and the refund is then found and clawed back, like any other charge", () => {
    const tx = txOf(noIdRef);
    assert.equal(Number(tx.refund_cents), 500, JSON.stringify({ state: tx.reversal_state, refund: tx.refund_cents }));
    assert.equal(tx.reversal_state, "full");
    assert.equal(balanceOf(noIdUser.id), 0);
  });
  // And when re-learning fails — Flutterwave has never heard of the reference — it stays
  // flagged and is retried, instead of being called clean or claimed as refunded.
  const lostUser = makeUser({ prefix: "lost" });
  const lostRef = `lost_${crypto.randomBytes(4).toString("hex")}`;
  {
    const d = db();
    d.prepare(
      `INSERT INTO transactions (id, tx_ref, user_id, type, amount_cents, platform_fee_cents,
         creator_earning_cents, currency, status, flw_tx_id, metadata_json, created_at)
       VALUES (?, ?, ?, 'wallet_fund', 500, 0, 0, 'USD', 'completed', NULL, ?, ?)`
    ).run(`tx_${crypto.randomBytes(9).toString("hex")}`, lostRef, lostUser.id, JSON.stringify({ local_currency: "USD" }), Date.now() - 60 * 60_000);
    d.prepare("UPDATE users SET wallet_balance_cents = wallet_balance_cents + 500 WHERE id = ?").run(lostUser.id);
    d.close();
  }
  await cron();
  await check("an id that cannot be re-learned stays flagged, never 'clean'", () => {
    const tx = txOf(lostRef);
    assert.equal(tx.reversal_state, "unknown_refundability");
    assert.equal(Number(tx.refund_cents || 0), 0);
    assert.equal(balanceOf(lostUser.id), 500, "no invented debit");
  });

  // ---------------------------------------------------------------------------
  console.log("\nAdmin visibility: the money that needs a person is visible to an admin only");
  const admin = makeUser({ prefix: "adm", role: "admin" });
  const nobody = makeUser({ prefix: "nil" });

  const anon = await api("/api/admin/money");
  await check("signed out, the money endpoint is closed", () => assert.equal(anon.status, 401));
  const asUser = await api("/api/admin/money", {}, nobody.cookie);
  await check("a normal user cannot read the money panel", () => assert.equal(asUser.status, 403));

  // A payment that was paid in the wrong amount: pending, with a review note.
  const mismatchUser = makeUser({ prefix: "mism" });
  const initMismatch = await api(
    "/api/payments/flutterwave/init",
    { method: "POST", body: { type: "wallet_fund", amount: 7500, currency: "NGN" } },
    mismatchUser.cookie
  );
  const mismatchRef = initMismatch.data.tx_ref || initMismatch.data.txRef;
  await stubPost("/__stub/pay", { tx_ref: mismatchRef, amount: 100, currency: "NGN" });
  ageRow(mismatchRef, 5 * 60_000);
  await cron();

  // Staging for the panel below. The sweep now checks the *least recently checked* rows
  // first (that is the fix), so a row that was already answered long ago is not in the
  // next pass at all. Give the two rows the panel must show — one blind, one stuck —
  // the oldest check timestamps so this pass is guaranteed to pick them up.
  const blindRow = txOf(bfund.txRef);
  {
    const d = db();
    d.prepare("UPDATE transactions SET reversal_checked_at = 1 WHERE id = ?").run(blindRow.id);
    d.close();
  }
  await stubPost("/__stub/refunds-unavailable", { on: true });
  await cron();
  await stubPost("/__stub/refunds-unavailable", { on: false });
  await check("re-checking blind does not un-reverse a known reversal", () =>
    assert.equal(txOf(tipRef).reversal_state, "full")
  );
  await check("a check that could not run is not read as a clean result", () =>
    assert.equal(txOf(bfund.txRef).reversal_state, "unknown_refundability")
  );

  // A withdrawal nobody has resolved. Inserted here, after the forced sweeps above: a
  // pending payout is exactly what those sweeps are for, so it must not exist while they
  // run or it would be resolved before the panel is read.
  const stuckUser = makeUser({ prefix: "stuck", balanceCents: 2500 });
  const stuckId = `wd_${crypto.randomBytes(9).toString("hex")}`;
  const stuckRef = `wd_test_${crypto.randomBytes(4).toString("hex")}`;
  {
    const d = db();
    d.prepare(
      `INSERT INTO transactions (id, tx_ref, user_id, type, amount_cents, platform_fee_cents,
         creator_earning_cents, currency, status, flw_tx_id, metadata_json, created_at)
       VALUES (?, ?, ?, 'withdrawal', 2500, 0, 0, 'USD', 'pending_payout', 'wallet', '{}', ?)`
    ).run(stuckId, stuckRef, stuckUser.id, Date.now() - 3 * 60 * 60_000);
    d.prepare("UPDATE users SET wallet_balance_cents = 0 WHERE id = ?").run(stuckUser.id);
    d.close();
  }

  const money = await api("/api/admin/money", {}, admin.cookie);
  await check("an admin gets the money panel", () => assert.equal(money.status, 200, JSON.stringify(money.data)));
  await check("the stuck payout is listed, with its age", () => {
    const row = money.data.withdrawals.pending.find((w) => w.id === stuckId);
    assert.ok(row, JSON.stringify(money.data.withdrawals.pending));
    assert.equal(row.amount_cents, 2500);
    assert.ok(row.age_minutes >= 170, `age ${row.age_minutes}`);
  });
  await check("the mismatch is listed with both numbers, so the decision is a comparison", () => {
    const row = money.data.payments.held_for_review.find((p) => p.tx_ref === mismatchRef);
    assert.ok(row, JSON.stringify(money.data.payments.held_for_review));
    assert.equal(row.expected_cents, 500);
    assert.equal(row.paid_amount, 100);
  });
  await check("the reversal we could not check is surfaced as a book gap, not a clean row", () => {
    const ids = money.data.reversals.unknown_refundability.map((r) => r.tx_ref);
    assert.ok(ids.includes(bfund.txRef), JSON.stringify(ids));
    assert.ok(money.data.reversals.unknown_refundability_count >= 1);
  });
  await check("the totals add up to what is stuck", () => {
    assert.ok(money.data.totals.pending_withdrawal_cents >= 2500);
    assert.ok(money.data.totals.held_for_review_cents >= 500);
  });

  // ---------------------------------------------------------------------------
  console.log("\nAdmin action: ask the provider now, without paying twice");
  const notAdmin = await api("/api/admin/payments/settle", { method: "POST", body: { id: stuckId } }, nobody.cookie);
  await check("a normal user cannot trigger a settlement", () => assert.equal(notAdmin.status, 403));
  const badId = await api("/api/admin/payments/settle", { method: "POST", body: { id: "hi" } }, admin.cookie);
  await check("an unparseable id is refused before anything is looked up", () => assert.equal(badId.status, 400));

  await stubPost("/__stub/transfer", { reference: stuckRef, status: "successful", amount: 2500, currency: "USD" });
  const settled = await api("/api/admin/payments/settle", { method: "POST", body: { id: stuckId } }, admin.cookie);
  await check("the withdrawal is resolved against the provider's answer", () => {
    assert.equal(settled.status, 200, JSON.stringify(settled.data));
    assert.equal(settled.data.status, "completed");
    assert.equal(txById(stuckId).status, "completed");
  });
  await check("and it is not paid a second time by the same button", async () => {
    const again = await api("/api/admin/payments/settle", { method: "POST", body: { id: stuckId } }, admin.cookie);
    assert.equal(again.status, 200);
    assert.equal(again.data.status, "completed");
    assert.equal(txById(stuckId).status, "completed");
  });

  const mismatchSettle = await api(
    "/api/admin/payments/settle",
    { method: "POST", body: { id: txOf(mismatchRef).id } },
    admin.cookie
  );
  await check("re-checking a mismatch keeps it held and says so in words", () => {
    assert.equal(mismatchSettle.status, 200, JSON.stringify(mismatchSettle.data));
    assert.equal(mismatchSettle.data.outcome, "mismatch");
    assert.match(mismatchSettle.data.message, /held for review/);
    assert.equal(balanceOf(mismatchUser.id), 0);
  });

  // ---------------------------------------------------------------------------
  console.log("\nA refunded top-up that funded an ad campaign also un-funds it");
  // End to end: $20 funded through Flutterwave, $10 committed to a campaign, one view
  // charged. The remaining $9.90 is campaign escrow — not in any wallet, and not ours.
  const adAdmin = makeUser({ prefix: "adm2", role: "admin" });
  const adFund = await advertiserWithCampaign({ admin: adAdmin, walletCents: 2000, budgetCents: 1000, cpvCents: 10 });
  const adCreator = makeUser({ prefix: "adcre" });
  await impression(adFund.campaignId, adFund.postId);
  await check("the advertiser funded $10 into escrow and has $10 left in the wallet", () =>
    assert.equal(balanceOf(adFund.advertiser.id), 1000)
  );
  await check("the view was charged to the campaign budget", () =>
    assert.equal(Number(campaignOf(adFund.campaignId).spent_cents), 10)
  );

  // One impression on a *creator's* post, recorded exactly as recordImpression leaves
  // it: the cost comes out of escrow, half to the creator, half platform fee.
  {
    const d = db();
    const creatorPost = makePostOf(adCreator.id, "A post with an ad on it");
    d.prepare(
      `INSERT INTO ad_impressions (id, campaign_id, user_id, post_id, format, cost_cents, creator_share_cents, viewer_key, created_at)
       VALUES (?, ?, NULL, ?, 'image_banner', 100, 50, 'ip_test', ?)`
    ).run(`adi_${crypto.randomBytes(9).toString("hex")}`, adFund.campaignId, creatorPost, Date.now());
    d.prepare(
      `INSERT INTO transactions (id, tx_ref, user_id, recipient_id, post_id, type, amount_cents,
         platform_fee_cents, creator_earning_cents, currency, status, created_at)
       VALUES (?, ?, ?, ?, ?, 'ad_revenue', 100, 50, 50, 'USD', 'completed', ?)`
    ).run(
      `tx_${crypto.randomBytes(9).toString("hex")}`,
      `adv_${crypto.randomBytes(12).toString("hex")}`,
      adFund.advertiser.id,
      adCreator.id,
      creatorPost,
      Date.now()
    );
    d.prepare("UPDATE users SET wallet_balance_cents = wallet_balance_cents + 50 WHERE id = ?").run(adCreator.id);
    d.prepare("UPDATE ad_campaigns SET spent_cents = spent_cents + 100 WHERE id = ?").run(adFund.campaignId);
    d.close();
  }
  await check("the creator was paid their share of a delivered view", () => assert.equal(balanceOf(adCreator.id), 50));

  // Now the *funding charge* is refunded in full by the bank. Returning the cash is
  // only half the job: the $9.90 of escrow sitting at Elsku was funded by money that no
  // longer exists, and would otherwise be spent on views nobody paid for.
  {
    const d = db();
    const charge = d
      .prepare("SELECT flw_tx_id FROM transactions WHERE user_id = ? AND type = 'wallet_fund' AND status = 'completed'")
      .get(adFund.advertiser.id);
    d.close();
    await stubPost("/__stub/refund", { transaction_id: charge.flw_tx_id, amount: 30000, partial: false });
  }
  await cron();
  await check("the wallet gives back the $10 that was still in it", () => assert.equal(balanceOf(adFund.advertiser.id), 0));
  await check("the campaign is ended and its budget is returned, leaving the advertiser whole", () => {
    const camp = campaignOf(adFund.campaignId);
    assert.equal(camp.status, "ended", JSON.stringify({ status: camp.status, refunded: camp.refunded_cents }));
    // Full budget, not "unspent budget": the wallet was debited the whole $10 at
    // creation and then debited $20 more by the reversal, so returning only the $8.90
    // left would leave the advertiser $1.10 short against a ledger that says they were
    // refunded in full. Elsku absorbs the delivered views (below).
    assert.equal(Number(camp.refunded_cents), 1000, JSON.stringify(camp));
    assert.equal(Number(camp.spent_cents), 110, "spent stays as the campaign's real cost");
    assert.equal(balanceOf(adFund.advertiser.id), 0);
  });
  await check("the creator keeps what a delivered view earned — it is not clawed back by the un-fund", () =>
    assert.equal(balanceOf(adCreator.id), 50)
  );
  await check("and a second sweep does not refund the campaign twice", async () => {
    await cron();
    assert.equal(Number(campaignOf(adFund.campaignId).refunded_cents), 1000);
    assert.equal(balanceOf(adFund.advertiser.id), 0);
  });
  await check("the un-funded campaign is visible to an admin, with what it had spent", async () => {
    const panel = await api("/api/admin/money", {}, adAdmin.cookie);
    assert.equal(panel.status, 200, JSON.stringify(panel.data));
    const row = (panel.data.ad_campaigns?.unfunded || []).find((c) => c.id === adFund.campaignId);
    assert.ok(row, JSON.stringify(panel.data.ad_campaigns));
    assert.equal(row.refunded_cents, 1000);
    assert.equal(row.spent_cents, 110);
  });

  // ---------------------------------------------------------------------------
  console.log("\nContract change: ending a campaign refunds what it actually spent, not its unspent escrow");
  // `spent_cents` is money that already bought a view, and the creator was paid their
  // share of it. Refunding `budget − spent` gave an advertiser their unspent escrow
  // back but left the wallet short by everything they had actually spent, against a
  // ledger that said "Ad campaign spend −$1.00". Ending a campaign now refunds the
  // full budget minus what was already refunded; the money spent on delivered views
  // stays spent, and the campaign shows `spent` as its real cost.
  const ended = makeUser({ prefix: "end", balanceCents: 0 });
  const endedCamp = makeCampaign({ owner: ended.id, budgetCents: 1000, cpvCents: 10 });
  {
    const d = db();
    d.prepare(
      `INSERT INTO transactions (id, tx_ref, user_id, recipient_id, post_id, type, amount_cents,
         platform_fee_cents, creator_earning_cents, currency, status, created_at)
       VALUES (?, ?, ?, ?, NULL, 'ad_spend', 1000, 0, 0, 'USD', 'completed', ?)`
    ).run(`tx_${crypto.randomBytes(9).toString("hex")}`, `ads_${crypto.randomBytes(8).toString("hex")}`, ended.id, ended.id, Date.now());
    // $1.00 of the $10 budget bought ten views before the advertiser gave up on it.
    d.prepare("UPDATE ad_campaigns SET spent_cents = 100 WHERE id = ?").run(endedCamp);
    d.close();
  }
  const endRes = await api(`/api/ads/${endedCamp}`, { method: "PATCH", body: { action: "end" } }, ended.cookie);
  await check("ending the campaign refunds", () => assert.equal(endRes.status, 200, JSON.stringify(endRes.data)));
  await check("the advertiser gets back the full $10 they funded", () => {
    assert.equal(endRes.data.refunded_cents, 1000);
    assert.equal(balanceOf(ended.id), 1000);
  });
  await check("the campaign keeps its $1.00 of spend and reports it as its cost", () => {
    const camp = campaignOf(endedCamp);
    assert.equal(Number(camp.refunded_cents), 1000);
    assert.equal(Number(camp.spent_cents), 100);
    assert.equal(camp.status, "ended");
  });
  await check("a house campaign is closed to its owner, refunds nothing to anyone", async () => {
    const house = makeCampaign({ owner: null, budgetCents: 500 });
    const res = await api(`/api/ads/${house}`, { method: "PATCH", body: { action: "end" } }, ended.cookie);
    assert.equal(res.status, 403);
    assert.equal(Number(campaignOf(house).refunded_cents), 0);
  });
  await check("ending someone else's campaign is refused", async () => {
    const mine = makeCampaign({ owner: ended.id, budgetCents: 500 });
    const other = makeUser({ prefix: "oth" });
    const res = await api(`/api/ads/${mine}`, { method: "PATCH", body: { action: "end" } }, other.cookie);
    assert.equal(res.status, 403);
    assert.equal(Number(campaignOf(mine).refunded_cents), 0);
  });

  // ---------------------------------------------------------------------------
  console.log("\nAdmin-created campaigns separate Free delivery from Paid wallet escrow");
  const houseAdmin = makeUser({ prefix: "house", role: "admin", balanceCents: 2500 });
  const freeCreate = await api(
    "/api/admin/ads",
    {
      method: "POST",
      body: {
        advertiser_name: "Free house poll",
        payment_mode: "free",
        format: "sponsored_poll",
        question: "What should we build next?",
        options: ["A", "B"],
        budget_cents: 500,
        cpv_cents: 10,
        creator_share_pct: 50,
      },
    },
    houseAdmin.cookie
  );
  if (freeCreate.data.campaignId) created.campaigns.push(freeCreate.data.campaignId);
  if (freeCreate.data.postId) created.posts.push(freeCreate.data.postId);
  await check("Free admin campaigns are created without taking wallet funds", () => {
    assert.equal(freeCreate.status, 200, JSON.stringify(freeCreate.data));
    assert.equal(balanceOf(houseAdmin.id), 2500);
    assert.equal(campaignOf(freeCreate.data.campaignId).payment_mode, "free");
    assert.equal(campaignOf(freeCreate.data.campaignId).created_by_user_id, null);
  });
  await check("Free creation writes no ad-spend ledger transaction", () => {
    const d = db();
    try {
      assert.equal(d.prepare("SELECT COUNT(*) n FROM transactions WHERE user_id = ? AND type = 'ad_spend'").get(houseAdmin.id).n, 0);
    } finally {
      d.close();
    }
  });

  const paidCreate = await api(
    "/api/admin/ads",
    {
      method: "POST",
      body: {
        advertiser_name: "Paid house poll",
        payment_mode: "paid",
        format: "sponsored_poll",
        question: "Which launch do you prefer?",
        options: ["One", "Two"],
        budget_cents: 1000,
        cpv_cents: 100,
        creator_share_pct: 30,
      },
    },
    houseAdmin.cookie
  );
  if (paidCreate.data.campaignId) created.campaigns.push(paidCreate.data.campaignId);
  if (paidCreate.data.postId) created.posts.push(paidCreate.data.postId);
  await check("Paid creation escrows the full budget from the logged-in admin", () => {
    assert.equal(paidCreate.status, 200, JSON.stringify(paidCreate.data));
    assert.equal(balanceOf(houseAdmin.id), 1500);
    const camp = campaignOf(paidCreate.data.campaignId);
    assert.equal(camp.payment_mode, "paid");
    assert.equal(camp.created_by_user_id, houseAdmin.id);
    assert.equal(Number(camp.budget_cents), 1000);
    const d = db();
    try {
      const tx = d.prepare("SELECT type, amount_cents, recipient_id FROM transactions WHERE user_id = ? AND type = 'ad_spend'").get(houseAdmin.id);
      assert.equal(tx.type, "ad_spend");
      assert.equal(Number(tx.amount_cents), 1000);
      assert.equal(tx.recipient_id, houseAdmin.id);
    } finally {
      d.close();
    }
  });

  const tooPoorAdmin = makeUser({ prefix: "poorad", role: "admin", balanceCents: 50 });
  const tooPoor = await api(
    "/api/admin/ads",
    {
      method: "POST",
      body: {
        advertiser_name: "Cannot fund this",
        payment_mode: "paid",
        format: "sponsored_poll",
        question: "Is there enough budget?",
        options: ["Yes", "No"],
        budget_cents: 500,
        cpv_cents: 10,
        creator_share_pct: 30,
      },
    },
    tooPoorAdmin.cookie
  );
  await check("an underfunded admin gets a clear 402 and no debit", () => {
    assert.equal(tooPoor.status, 402, JSON.stringify(tooPoor.data));
    assert.equal(tooPoor.data.code, "insufficient_wallet");
    assert.equal(balanceOf(tooPoorAdmin.id), 50);
  });
  await check("the console list reports each new campaign's payment mode", async () => {
    const list = await api("/api/admin/ads", {}, houseAdmin.cookie);
    assert.equal(list.status, 200, JSON.stringify(list.data));
    assert.equal(list.data.campaigns.find((c) => c.id === freeCreate.data.campaignId).payment_mode, "free");
    assert.equal(list.data.campaigns.find((c) => c.id === paidCreate.data.campaignId).payment_mode, "paid");
  });

  const paidCreator = makeUser({ prefix: "paidcr" });
  const paidPost = makePostOf(paidCreator.id);
  const paidContextCampaign = makeCampaign({
    owner: houseAdmin.id,
    budgetCents: 1000,
    cpvCents: 100,
    sharePct: 30,
    format: "video_preroll",
    paymentMode: "paid",
  });
  const paidServeId = addServe(paidContextCampaign, { postId: paidPost, format: "video_preroll", priceCents: 100 });
  const paidView = await verifiedView(paidServeId);
  await check("a Paid verified view pays the content creator the configured share", () => {
    assert.equal(paidView.status, 200, JSON.stringify(paidView.data));
    assert.equal(paidView.data.charged, true);
    assert.equal(balanceOf(paidCreator.id), 30);
    const d = db();
    try {
      const row = d.prepare("SELECT cost_cents, creator_share_cents, charged FROM ad_impressions WHERE id = ?").get(paidServeId);
      assert.equal(Number(row.cost_cents), 100);
      assert.equal(Number(row.creator_share_cents), 30);
      assert.equal(Number(row.charged), 1);
      const tx = d.prepare("SELECT user_id, recipient_id, creator_earning_cents FROM transactions WHERE type = 'ad_revenue' AND post_id = ?").get(paidPost);
      assert.equal(tx.user_id, houseAdmin.id);
      assert.equal(tx.recipient_id, paidCreator.id);
      assert.equal(Number(tx.creator_earning_cents), 30);
    } finally {
      d.close();
    }
  });

  const freeCreator = makeUser({ prefix: "freecr" });
  const freePost = makePostOf(freeCreator.id);
  const freeDeliveryCampaign = makeCampaign({ paymentMode: "free", format: "image_banner", budgetCents: 1000, cpvCents: 100 });
  const freeServeId = addServe(freeDeliveryCampaign, { postId: freePost, format: "image_banner", priceCents: 100 });
  const freeView = await verifiedView(freeServeId);
  await check("a Free verified view charges no creator wallet share", () => {
    assert.equal(freeView.status, 200, JSON.stringify(freeView.data));
    assert.equal(freeView.data.charged, true);
    assert.equal(balanceOf(freeCreator.id), 0);
    const d = db();
    try {
      const row = d.prepare("SELECT creator_share_cents FROM ad_impressions WHERE id = ?").get(freeServeId);
      assert.equal(Number(row.creator_share_cents), 0);
    } finally {
      d.close();
    }
  });

  const blockedViewer = makeUser({ prefix: "noviewpay" });
  for (const mode of ["free", "paid"]) {
    const modeCampaign = makeCampaign({
      owner: mode === "paid" ? houseAdmin.id : null,
      paymentMode: mode,
      format: "rewarded_video",
      budgetCents: 1000,
      cpvCents: 100,
      sharePct: 30,
    });
    const serveId = addServe(modeCampaign, {
      userId: blockedViewer.id,
      format: "rewarded_video",
      priceCents: 100,
      costCents: 100,
      createdAt: Date.now() - 20_000,
      charged: 1,
    });
    const denied = await api("/api/ads/reward", { method: "POST", body: { serveId } }, blockedViewer.cookie);
    await check(`${mode} admin ads cannot pay the viewer`, () => {
      assert.equal(denied.status, 400, JSON.stringify(denied.data));
      assert.equal(balanceOf(blockedViewer.id), 0);
      const d = db();
      try {
        assert.equal(Number(d.prepare("SELECT rewarded FROM ad_impressions WHERE id = ?").get(serveId).rewarded), 0);
      } finally {
        d.close();
      }
    });
  }

  const ordinaryViewer = makeUser({ prefix: "normalreward" });
  const ordinaryRewardCampaign = makeCampaign({ format: "rewarded_video", paymentMode: "standard", budgetCents: 1000, cpvCents: 100 });
  const ordinaryServeId = addServe(ordinaryRewardCampaign, {
    userId: ordinaryViewer.id,
    format: "rewarded_video",
    priceCents: 100,
    costCents: 100,
    createdAt: Date.now() - 20_000,
    charged: 1,
  });
  const ordinaryReward = await api("/api/ads/reward", { method: "POST", body: { serveId: ordinaryServeId } }, ordinaryViewer.cookie);
  await check("the existing advertiser-funded viewer reward flow remains intact", () => {
    assert.equal(ordinaryReward.status, 200, JSON.stringify(ordinaryReward.data));
    assert.equal(Number(ordinaryReward.data.reward_cents), 50);
    assert.equal(balanceOf(ordinaryViewer.id), 50);
  });

  if (paidCreate.data.campaignId) {
    const d = db();
    d.prepare("UPDATE ad_campaigns SET spent_cents = 300 WHERE id = ?").run(paidCreate.data.campaignId);
    d.close();
  }
  const paidEnd = await api(`/api/admin/ads/${paidCreate.data.campaignId}`, { method: "PATCH", body: { status: "ended" } }, houseAdmin.cookie);
  await check("ending a Paid admin campaign returns only its unused escrow", () => {
    assert.equal(paidEnd.status, 200, JSON.stringify(paidEnd.data));
    assert.equal(Number(paidEnd.data.refunded_cents), 700);
    assert.equal(balanceOf(houseAdmin.id), 2200);
    const camp = campaignOf(paidCreate.data.campaignId);
    assert.equal(Number(camp.spent_cents), 300);
    assert.equal(Number(camp.refunded_cents), 700);
    assert.equal(camp.status, "ended");
    const d = db();
    try {
      const tx = d.prepare("SELECT amount_cents FROM transactions WHERE user_id = ? AND type = 'ad_refund' ORDER BY created_at DESC LIMIT 1").get(houseAdmin.id);
      assert.equal(Number(tx.amount_cents), 700);
    } finally {
      d.close();
    }
  });

  const freeEnd = await api(`/api/admin/ads/${freeCreate.data.campaignId}`, { method: "PATCH", body: { status: "ended" } }, houseAdmin.cookie);
  await check("ending an unfunded Free campaign creates no wallet refund", () => {
    assert.equal(freeEnd.status, 200, JSON.stringify(freeEnd.data));
    assert.equal(Number(freeEnd.data.refunded_cents), 0);
    assert.equal(Number(campaignOf(freeCreate.data.campaignId).refunded_cents), 0);
    assert.equal(balanceOf(houseAdmin.id), 2200);
  });

  // ---------------------------------------------------------------------------
  console.log("\nA store purchase moves buyer, order and seller in one write");
  const seller = makeUser({ prefix: "sell" });
  const buyer = makeUser({ prefix: "buy", balanceCents: 10_000 });
  const storeId = `str_${crypto.randomBytes(9).toString("hex")}`;
  const productId = `prd_${crypto.randomBytes(9).toString("hex")}`;
  {
    const d = db();
    const now = Date.now();
    d.prepare(
      "INSERT INTO stores (id, owner_id, handle, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, '', ?, ?)"
    ).run(storeId, seller.id, `shop_${crypto.randomBytes(2).toString("hex")}`, "Test shop", now, now);
    d.prepare(
      `INSERT INTO store_products (id, store_id, seller_id, title, description, price_cents, delivery_type,
         file_media_id, delivery_link, active, created_at, updated_at)
       VALUES (?, ?, ?, 'A link', '', 2000, 'link', NULL, 'https://example.com/download', 1, ?, ?)`
    ).run(productId, storeId, seller.id, now, now);
    d.close();
  }
  created.stores.push(storeId);
  created.products.push(productId);

  const buy1 = await api(`/api/stores/products/${productId}/purchase`, { method: "POST" }, buyer.cookie);
  await check("the purchase succeeds", () => assert.equal(buy1.status, 201, JSON.stringify(buy1.data)));
  await check("the buyer is charged $20.00 once", () => assert.equal(balanceOf(buyer.id), 8000));
  await check("the seller is paid $18.00 (10% fee) immediately", () => assert.equal(balanceOf(seller.id), 1800));
  await check("the order exists, delivered, with no pretend escrow", () => {
    const d = db();
    const o = d.prepare("SELECT * FROM store_orders WHERE id = ?").get(buy1.data.orderId);
    d.close();
    assert.ok(o, "no order row");
    assert.equal(o.amount_cents, 2000);
    assert.equal(o.seller_earning_cents, 1800);
    assert.equal(Number(o.escrow_cents || 0), 0);
    assert.equal(o.released_at, null);
  });
  await check("the ledger row is completed, not left in 'processing'", () => {
    const d = db();
    const tx = d.prepare("SELECT status FROM transactions WHERE type = 'store_purchase' AND user_id = ?").get(buyer.id);
    d.close();
    assert.equal(tx.status, "completed");
  });
  await check("two simultaneous purchases charge once and pay the seller once", async () => {
    const buyer2 = makeUser({ prefix: "buy2", balanceCents: 10_000 });
    const [a, b] = await Promise.all([
      api(`/api/stores/products/${productId}/purchase`, { method: "POST" }, buyer2.cookie),
      api(`/api/stores/products/${productId}/purchase`, { method: "POST" }, buyer2.cookie),
    ]);
    // Both may report an order; what matters is the money and the row count.
    assert.ok([a.status, b.status].every((s) => s === 201 || s === 200), `${a.status}/${b.status}`);
    assert.equal(balanceOf(buyer2.id), 8000, "buyer2 must be charged exactly once");
    const d = db();
    const orders = d.prepare("SELECT id FROM store_orders WHERE buyer_id = ?").all(buyer2.id);
    d.close();
    assert.equal(orders.length, 1, "one order, not two");
    assert.equal(balanceOf(seller.id), 3600, "the seller is paid once");
  });
  await check("buying again is idempotent and charges nothing", async () => {
    const again = await api(`/api/stores/products/${productId}/purchase`, { method: "POST" }, buyer.cookie);
    assert.equal(again.status, 200);
    assert.equal(again.data.alreadyOwned, true);
    assert.equal(balanceOf(buyer.id), 8000);
  });

  // ---------------------------------------------------------------------------
  console.log("\nA disputed sale refunds the buyer from live balances — including from the seller");
  const dispute = await api(
    `/api/admin/store-orders/${buy1.data.orderId}/dispute`,
    { method: "POST", body: { reason: "file was empty" } },
    admin.cookie
  );
  await check("the dispute resolves", () => assert.equal(dispute.status, 200, JSON.stringify(dispute.data)));
  await check("the buyer gets back exactly what they paid", () => {
    assert.equal(dispute.data.refunded_to_buyer_cents, 2000);
    assert.equal(balanceOf(buyer.id), 10_000);
  });
  await check("the seller's share is clawed back, and Elsku absorbs the fee", () => {
    // seller had 3600 (two sales); this one's earning is 1800 → 1800 left.
    assert.equal(dispute.data.from_seller, 1800);
    assert.equal(dispute.data.from_elsku, 200);
    assert.equal(balanceOf(seller.id), 1800);
  });
  await check("the product is paused so it cannot keep selling", () => {
    const d = db();
    const p = d.prepare("SELECT active, file_locked FROM store_products WHERE id = ?").get(productId);
    d.close();
    assert.equal(Number(p.active), 0);
    assert.equal(Number(p.file_locked), 1);
  });
  await check("a second dispute cannot refund twice", async () => {
    const again = await api(
      `/api/admin/store-orders/${buy1.data.orderId}/dispute`,
      { method: "POST", body: { reason: "again" } },
      admin.cookie
    );
    assert.equal(again.status, 409);
    assert.equal(balanceOf(buyer.id), 10_000);
  });
  await check("when the seller has spent the money, their balance goes negative rather than short-changing the buyer", async () => {
    const buyer3 = makeUser({ prefix: "buy3", balanceCents: 10_000 });
    const d = db();
    // Restore the product so a third purchase can happen.
    d.prepare("UPDATE store_products SET active = 1, file_locked = 0 WHERE id = ?").run(productId);
    d.prepare("UPDATE users SET wallet_balance_cents = 0 WHERE id = ?").run(seller.id);
    d.close();
    const purchase = await api(`/api/stores/products/${productId}/purchase`, { method: "POST" }, buyer3.cookie);
    assert.equal(purchase.status, 201, JSON.stringify(purchase.data));
    // The seller spent it.
    {
      const d2 = db();
      d2.prepare("UPDATE users SET wallet_balance_cents = 0 WHERE id = ?").run(seller.id);
      d2.close();
    }
    const res = await api(
      `/api/admin/store-orders/${purchase.data.orderId}/dispute`,
      { method: "POST", body: { reason: "broken link" } },
      admin.cookie
    );
    assert.equal(res.status, 200, JSON.stringify(res.data));
    assert.equal(balanceOf(buyer3.id), 10_000);
    assert.equal(balanceOf(seller.id), -1800);
  });

  if (failures > 0) throw new Error(`${failures} money-visibility check(s) failed`);
  console.log("\nMONEY VISIBILITY VERIFIED");
} finally {
  cleanup();
}
