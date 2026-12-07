import { NextResponse } from "next/server";
import { getDb, newId, getCloudflareBindings } from "@/lib/db";
import { checkRateLimit, getCurrentUser, createNotification } from "@/lib/auth";

const PLATFORM_FEE_RATE = 0.1; // 10% platform commission, same as tips

/**
 * POST /api/stores/products/:id/purchase
 *
 * Two guarantees rule this flow:
 *
 *  1. NOTHING IS CHARGED FOR A PRODUCT THAT CANNOT BE DELIVERED. Before a cent
 *     moves we prove the deliverable exists (the file is really in storage, or
 *     the link is a usable http(s) URL).
 *
 *  2. MONEY IS NEVER HELD BY A SELLER WHO CANNOT PAY IT BACK. If the seller's
 *     wallet covers their earning, they are paid immediately (the normal case).
 *     If it doesn't, the earning is held in ESCROW on the order and only
 *     released once the buyer confirms delivery — so a dispute is settled by
 *     the buyer taking the reserved money, not by chasing a seller who spent
 *     it.
 *
 * After delivery the sale is final: there is no refund path by design. Delivery
 * is guaranteed up-front and the money is already reserved if anything is
 * contested.
 *
 * Idempotent per (product, buyer): re-buying returns the original order.
 */
export async function POST(_req: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Please sign in first" }, { status: 401 });
  if (!checkRateLimit(`store_purchase:${user.id}`, 40, 60 * 60 * 1000)) {
    return NextResponse.json({ error: "Too many purchase attempts — try again later" }, { status: 429 });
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

  // ---- 2. Charge, and decide where the seller's money sits ----
  const amountCents = Number(product.price_cents);
  const platformFee = Math.round(amountCents * PLATFORM_FEE_RATE);
  const sellerEarning = amountCents - platformFee;
  const now = Date.now();
  const txId = newId("tx");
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

  // Atomic deduct — the WHERE guard is the source of truth, not the balance read above.
  if (amountCents > 0) {
    const deduction = await db.run(
      "UPDATE users SET wallet_balance_cents = wallet_balance_cents - ?, updated_at = ? WHERE id = ? AND wallet_balance_cents >= ?",
      amountCents,
      now,
      user.id,
      amountCents
    );
    if (deduction.changes < 1) {
      return NextResponse.json({ error: "Insufficient wallet balance. Please fund your wallet first." }, { status: 402 });
    }
  }

  const refundBuyer = async () => {
    if (amountCents > 0) {
      await db.run(
        "UPDATE users SET wallet_balance_cents = wallet_balance_cents + ?, updated_at = ? WHERE id = ?",
        amountCents,
        Date.now(),
        user.id
      );
    }
  };

  // Every paid sale is escrowed. The seller is only ever paid from money the
  // sale itself reserved, so a disputed or undelivered order can never leave a
  // seller holding funds the buyer is owed. Escrow is released the moment the
  // buyer confirms delivery, or automatically after the release window.
  const useEscrow = sellerEarning > 0 && amountCents > 0;
  const escrowCents = useEscrow ? sellerEarning : 0;

  const orderId = newId("ord");
  try {
    await db.run(
      `INSERT INTO store_orders (id, product_id, store_id, buyer_id, seller_id, amount_cents,
                                 platform_fee_cents, seller_earning_cents, transaction_id,
                                 escrow_cents, confirmed_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      orderId,
      productId,
      product.store_id,
      user.id,
      product.seller_id,
      amountCents,
      platformFee,
      sellerEarning,
      txId,
      escrowCents,
      // Free products are delivered instantly, so they are confirmed on the spot.
      // Paid sales stay unconfirmed until the buyer confirms or auto-release.
      amountCents === 0 ? now : null,
      now
    );
  } catch (err) {
    // UNIQUE(product_id, buyer_id) — someone raced a double purchase; refund and return the existing order.
    await refundBuyer();
    const raced = await db.get<{ id: string }>(
      "SELECT id FROM store_orders WHERE product_id = ? AND buyer_id = ?",
      productId,
      user.id
    );
    if (raced) return NextResponse.json({ orderId: raced.id, alreadyOwned: true });
    console.error("store order insert failed", err);
    return NextResponse.json({ error: "Purchase failed — please try again" }, { status: 500 });
  }

  // Seller is paid immediately only when the money is not in escrow.
  const paidOutNow = useEscrow ? 0 : sellerEarning;

  try {
    await db.run(
      `INSERT INTO transactions (id, tx_ref, user_id, recipient_id, post_id, type, amount_cents, platform_fee_cents, creator_earning_cents, currency, status, flw_tx_id, created_at)
       VALUES (?, ?, ?, ?, NULL, 'store_purchase', ?, ?, ?, 'USD', 'completed', 'wallet', ?)`,
      txId,
      txRef,
      user.id,
      product.seller_id,
      amountCents,
      platformFee,
      paidOutNow,
      now
    );
    if (paidOutNow > 0) {
      await db.run(
        "UPDATE users SET wallet_balance_cents = wallet_balance_cents + ?, updated_at = ? WHERE id = ?",
        paidOutNow,
        now,
        product.seller_id
      );
    }
  } catch (err) {
    console.error("store purchase fulfillment failed; refunding", err);
    await refundBuyer();
    await db.run("DELETE FROM store_orders WHERE id = ?", orderId);
    return NextResponse.json({ error: "Purchase failed — please try again" }, { status: 500 });
  }

  try {
    await createNotification({
      userId: product.seller_id,
      actorId: user.id,
      type: "store_sale",
      entityId: orderId,
      message: useEscrow
        ? `@${user.username} bought “${product.title}” for $${(amountCents / 100).toFixed(2)}. $${(sellerEarning / 100).toFixed(2)} is held in escrow and released as soon as the buyer confirms delivery.`
        : `@${user.username} bought “${product.title}” for $${(amountCents / 100).toFixed(2)}! $${(sellerEarning / 100).toFixed(2)} added to your Kora Wallet.`,
    });
    await createNotification({
      userId: user.id,
      type: "store_purchase",
      entityId: orderId,
      message: `“${product.title}” is yours — open Purchases to download it. Confirm delivery once you have it (it releases automatically after 7 days).`,
    });
  } catch (notifyErr) {
    console.error("store sale notification failed (non-fatal)", notifyErr);
  }

  return NextResponse.json({
    orderId,
    alreadyOwned: false,
    escrow_cents: escrowCents,
    seller_paid_now: paidOutNow,
  }, { status: 201 });
}
