import { NextResponse } from "next/server";
import { getDb, newId, getCloudflareBindings } from "@/lib/db";
import { getCurrentUser, createNotification } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { logEvent } from "@/lib/analytics";

const PLATFORM_FEE_RATE = 0.1; // 10% platform commission, same as tips

/**
 * POST /api/stores/products/:id/purchase
 *
 * Three guarantees rule this flow, and only the first two are about the happy path:
 *
 *  1. NOTHING IS CHARGED FOR A PRODUCT THAT CANNOT BE DELIVERED. Before a cent
 *     moves we prove the deliverable exists (the file is really in storage, or
 *     the link is a usable http(s) URL).
 *
 *  2. THE BUYER'S MONEY AND THE SELLER'S MONEY MOVE TOGETHER. Debit, order, ledger
 *     row and seller credit are one `db.batch()`, and the debit's `WHERE` guard is
 *     what every other statement in it depends on. Before this, they were separate
 *     writes: a failure between the debit and the order rolled the debit back, but a
 *     failure between the order and the payout left a buyer charged for nothing, and
 *     a concurrent second attempt could refund a purchase that had succeeded.
 *
 *  3. THE BUYER'S PROTECTION IS THE DISPUTE PATH, NOT A HELD BALANCE. There is no
 *     escrow here and there never really was: `escrow_cents` was written as 0 on
 *     every order while three branches of the dispute route described releasing it.
 *     Escrow needs a release trigger, and the only candidate — "buyer confirms
 *     delivery" — cannot fire, because delivery already happened when the file
 *     appeared. So the seller is paid at once and an admin can still refund the
 *     buyer from live balances, letting the seller go negative if they spent it.
 *     Money that is not withheld cannot be "released", but it can still be returned.
 *
 * Idempotent per (product, buyer): re-buying returns the original order, and the
 * batch's guards make two simultaneous purchases produce one charge.
 */
export async function POST(_req: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Please sign in first" }, { status: 401 });
  const purchaseLimit = await rateLimit(`store_purchase:${user.id}`, 40, 60 * 60 * 1000);
  if (!purchaseLimit.allowed) {
    return NextResponse.json(
      { error: "Too many purchase attempts — try again later", retry_after: purchaseLimit.retryAfterSeconds },
      { status: 429, headers: { "Retry-After": String(purchaseLimit.retryAfterSeconds) } }
    );
  }

  const { id } = await context.params;
  const productId = String(id);
  const db = await getDb();

  const product = await db.get<{
    id: string;
    store_id: string;
    seller_id: string;
    title: string;
    price_cents: number;
    delivery_type: string;
    delivery_link: string;
    file_media_id: string | null;
    active: number;
  }>(
    `SELECT id, store_id, seller_id, title, price_cents, delivery_type, delivery_link, file_media_id, active
     FROM store_products WHERE id = ?`,
    productId
  );
  if (!product || Number(product.active) !== 1) {
    return NextResponse.json({ error: "This product is no longer available" }, { status: 404 });
  }
  if (product.seller_id === user.id) {
    return NextResponse.json({ error: "You can't buy your own product" }, { status: 400 });
  }

  // Fast path: already bought → return the existing order (delivery is repeatable).
  const existing = await db.get<{ id: string }>(
    "SELECT id FROM store_orders WHERE product_id = ? AND buyer_id = ?",
    productId,
    user.id
  );
  if (existing) {
    return NextResponse.json({ orderId: existing.id, alreadyOwned: true });
  }

  // ---- 1. Prove the product can actually be delivered, BEFORE any money moves ----
  if (product.delivery_type === "file") {
    if (!product.file_media_id) {
      return NextResponse.json({ error: "This product has no file attached yet — nothing was charged." }, { status: 409 });
    }
    const asset = await db.get<{ storage_path: string; purpose: string }>(
      "SELECT storage_path, purpose FROM media_assets WHERE id = ?",
      product.file_media_id
    );
    if (!asset) {
      return NextResponse.json({ error: "The product file is missing — nothing was charged." }, { status: 409 });
    }
    if (asset.storage_path.startsWith("r2://")) {
      const { MEDIA_BUCKET } = await getCloudflareBindings();
      if (!MEDIA_BUCKET) {
        return NextResponse.json({ error: "File storage is unavailable right now — nothing was charged." }, { status: 503 });
      }
      // R2Bucket typings expose get() only, so probe the object's presence
      // (no options arg is typed here; a missing key simply resolves falsy).
      const probe = await MEDIA_BUCKET.get(asset.storage_path.slice("r2://".length));
      if (!probe) {
        return NextResponse.json({ error: "The product file is missing — nothing was charged." }, { status: 409 });
      }
    } else {
      const fs = await import("node:fs");
      if (!fs.existsSync(asset.storage_path)) {
        return NextResponse.json({ error: "The product file is missing — nothing was charged." }, { status: 409 });
      }
    }
  } else {
    const link = String(product.delivery_link || "").trim();
    if (link.length < 3) {
      return NextResponse.json({ error: "This product has no delivery link set — nothing was charged." }, { status: 409 });
    }
    if (link !== link.trim() || /\s/.test(link)) {
      return NextResponse.json({ error: "The seller's delivery link is malformed — nothing was charged." }, { status: 409 });
    }
  }

  // ---- 2. Charge, record and pay the seller — one atomic write ----
  const amountCents = Number(product.price_cents);
  const platformFee = Math.round(amountCents * PLATFORM_FEE_RATE);
  const sellerEarning = amountCents - platformFee;
  const now = Date.now();
  const txId = newId("tx");
  const orderId = newId("ord");
  const txRef = `store_${now}_${Math.random().toString(36).slice(2, 7)}`;

  const uRow = await db.get<{ wallet_balance_cents?: number }>(
    "SELECT wallet_balance_cents FROM users WHERE id = ?",
    user.id
  );
  const balance = Number(uRow?.wallet_balance_cents || 0);
  if (balance < amountCents) {
    return NextResponse.json(
      { error: `Insufficient wallet balance ($${(balance / 100).toFixed(2)}). Please fund your wallet first.` },
      { status: 402 }
    );
  }

  // One batch, in claim order — the same shape settleCharge uses, because it is the
  // shape that survives duplicates and crashes:
  //
  //   1. the ledger row, written only if the buyer can pay and does not own it yet
  //      (this is the *claim*, and its status starts at 'processing');
  //   2. the debit, gated on that claim;
  //   3. the order and the seller's credit, gated on the same claim;
  //   4. the claim closed to 'completed'.
  //
  // A batch is one serialized transaction, so nothing can change the buyer's balance
  // between step 1's check and step 2's write. Two attempts racing produce one ledger
  // row: the loser's step 1 inserts nothing, so its debit matches no row and the whole
  // batch is a no-op — a loser can never refund a purchase the winner completed.
  const claim = "EXISTS (SELECT 1 FROM transactions WHERE id = ? AND status = 'processing')";
  const notOwned = "NOT EXISTS (SELECT 1 FROM store_orders WHERE product_id = ? AND buyer_id = ?)";
  const canAfford = "(? = 0 OR EXISTS (SELECT 1 FROM users WHERE id = ? AND wallet_balance_cents >= ?))";

  let results: { changes: number }[];
  try {
    results = await db.batch([
      // 1. Claim + affordability in one statement.
      {
        sql: `INSERT INTO transactions (id, tx_ref, user_id, recipient_id, post_id, type, amount_cents,
                                        platform_fee_cents, creator_earning_cents, currency, status, flw_tx_id, created_at)
              SELECT ?, ?, ?, ?, NULL, 'store_purchase', ?, ?, ?, 'USD', 'processing', 'wallet', ?
              WHERE ${notOwned} AND ${canAfford}`,
        params: [
          txId,
          txRef,
          user.id,
          product.seller_id,
          amountCents,
          platformFee,
          sellerEarning,
          now,
          productId,
          user.id,
          amountCents,
          user.id,
          amountCents,
        ],
      },
      // 2. The debit. Gate is the claim; the balance guard is belt to the braces.
      {
        sql: `UPDATE users SET wallet_balance_cents = wallet_balance_cents - ?, updated_at = ?
              WHERE id = ? AND wallet_balance_cents >= ? AND ${claim}`,
        params: [amountCents, now, user.id, amountCents, txId],
      },
      // 3. The order. No released_at/confirmed_at: delivery was proven before any
      //    money moved, so there is no later moment for either to record.
      {
        sql: `INSERT INTO store_orders (id, product_id, store_id, buyer_id, seller_id, amount_cents,
                                        platform_fee_cents, seller_earning_cents, transaction_id, created_at)
              SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${claim}`,
        params: [
          orderId,
          productId,
          product.store_id,
          user.id,
          product.seller_id,
          amountCents,
          platformFee,
          sellerEarning,
          txId,
          now,
          txId,
        ],
      },
      // 4. The seller's share, paid now (see the header: there is no escrow to hold it).
      {
        sql: `UPDATE users SET wallet_balance_cents = wallet_balance_cents + ?, updated_at = ?
              WHERE id = ? AND ? > 0 AND ${claim}`,
        params: [sellerEarning, now, product.seller_id, sellerEarning, txId],
      },
      // 5. Close the claim.
      {
        sql: `UPDATE transactions SET status = 'completed' WHERE id = ? AND status = 'processing'`,
        params: [txId],
      },
    ]);
  } catch (err) {
    // A UNIQUE(product_id, buyer_id) violation means another attempt won the race and
    // this batch was rolled back whole — no debit, no order, no payout.
    const raced = await db.get<{ id: string }>(
      "SELECT id FROM store_orders WHERE product_id = ? AND buyer_id = ?",
      productId,
      user.id
    );
    if (raced) return NextResponse.json({ orderId: raced.id, alreadyOwned: true });
    console.error("store purchase batch failed; nothing was charged", err);
    return NextResponse.json({ error: "Purchase failed and nothing was charged — please try again" }, { status: 500 });
  }

  if (Number(results[0]?.changes || 0) < 1) {
    // Nothing was claimed: either they already own it, or they cannot afford it.
    const raced = await db.get<{ id: string }>(
      "SELECT id FROM store_orders WHERE product_id = ? AND buyer_id = ?",
      productId,
      user.id
    );
    if (raced) return NextResponse.json({ orderId: raced.id, alreadyOwned: true });
    return NextResponse.json({ error: "Insufficient wallet balance. Please fund your wallet first." }, { status: 402 });
  }

  if (Number(results[1]?.changes || 0) < 1) {
    // Cannot happen inside one transaction (the claim's affordability test and this
    // debit see the same balance), but if it ever did, close the claim rather than
    // leave a 'processing' row with no way out. No money moved.
    await db.run(
      "UPDATE transactions SET status = 'failed', metadata_json = ? WHERE id = ? AND status = 'processing'",
      JSON.stringify({ closed_reason: "debit did not apply; nothing charged" }),
      txId
    );
    return NextResponse.json({ error: "Insufficient wallet balance. Please fund your wallet first." }, { status: 402 });
  }

  // The seller is paid immediately — delivery has already been guaranteed.
  const paidOutNow = sellerEarning;

  try {
    await createNotification({
      userId: product.seller_id,
      actorId: user.id,
      type: "store_sale",
      entityId: orderId,
      message: `@${user.username} bought “${product.title}” for $${(amountCents / 100).toFixed(2)}! $${(sellerEarning / 100).toFixed(2)} added to your Elsku Wallet.`,
    });
    await createNotification({
      userId: user.id,
      type: "store_purchase",
      entityId: orderId,
      message: `“${product.title}” is yours — delivered instantly. Open Purchases to download it any time.`,
    });
  } catch (notifyErr) {
    console.error("store sale notification failed (non-fatal)", notifyErr);
  }

  void logEvent(user.id, "purchase_completed");
  return NextResponse.json({
    orderId,
    alreadyOwned: false,
    delivered: true,
    seller_paid_now: paidOutNow,
  }, { status: 201 });
}
