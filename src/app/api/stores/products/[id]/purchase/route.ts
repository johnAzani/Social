import { NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";
import { checkRateLimit, getCurrentUser } from "@/lib/auth";

const PLATFORM_FEE_RATE = 0.1; // 10% platform commission, same as tips

// POST /api/stores/products/:id/purchase — buy a digital product with the Kora wallet.
// Idempotent per (product, buyer): re-buying returns the original order, never double-charges.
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
    active: number;
  }>(
    `SELECT id, store_id, seller_id, title, price_cents, delivery_type, delivery_link, active
     FROM store_products WHERE id = ?`,
    productId
  );
  if (!product || Number(product.active) !== 1) {
    return NextResponse.json({ error: "This product is no longer available" }, { status: 404 });
  }
  if (product.seller_id === user.id) {
    return NextResponse.json({ error: "You can't buy your own product" }, { status: 400 });
  }

  // Fast path: already bought → return the existing order (auto-delivery is repeatable).
  const existing = await db.get<{ id: string }>(
    "SELECT id FROM store_orders WHERE product_id = ? AND buyer_id = ?",
    productId,
    user.id
  );
  if (existing) {
    return NextResponse.json({ orderId: existing.id, alreadyOwned: true });
  }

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

  const refund = async () => {
    if (amountCents > 0) {
      await db.run(
        "UPDATE users SET wallet_balance_cents = wallet_balance_cents + ?, updated_at = ? WHERE id = ?",
        amountCents,
        Date.now(),
        user.id
      );
    }
  };

  const orderId = newId("ord");
  try {
    await db.run(
      `INSERT INTO store_orders (id, product_id, store_id, buyer_id, seller_id, amount_cents, platform_fee_cents, seller_earning_cents, transaction_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      orderId,
      productId,
      product.store_id,
      user.id,
      product.seller_id,
      amountCents,
      platformFee,
      sellerEarning,
      txId,
      now
    );
  } catch (err) {
    // UNIQUE(product_id, buyer_id) — someone raced a double purchase; refund and return the existing order.
    await refund();
    const raced = await db.get<{ id: string }>(
      "SELECT id FROM store_orders WHERE product_id = ? AND buyer_id = ?",
      productId,
      user.id
    );
    if (raced) return NextResponse.json({ orderId: raced.id, alreadyOwned: true });
    console.error("store order insert failed", err);
    return NextResponse.json({ error: "Purchase failed — please try again" }, { status: 500 });
  }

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
      sellerEarning,
      now
    );
    if (sellerEarning > 0) {
      await db.run(
        "UPDATE users SET wallet_balance_cents = wallet_balance_cents + ?, updated_at = ? WHERE id = ?",
        sellerEarning,
        now,
        product.seller_id
      );
    }
  } catch (err) {
    console.error("store purchase fulfillment failed; refunding", err);
    await refund();
    await db.run("DELETE FROM store_orders WHERE id = ?", orderId);
    return NextResponse.json({ error: "Purchase failed — please try again" }, { status: 500 });
  }

  try {
    await db.run(
      `INSERT INTO notifications (id, user_id, actor_id, type, entity_id, message, created_at)
       VALUES (?, ?, ?, 'store_sale', ?, ?, ?)`,
      newId("ntf"),
      product.seller_id,
      user.id,
      orderId,
      `@${user.username} bought “${product.title}” for $${(amountCents / 100).toFixed(2)}! $${(sellerEarning / 100).toFixed(2)} added to your Kora Wallet.`,
      now
    );
  } catch (notifyErr) {
    console.error("store sale notification failed (non-fatal)", notifyErr);
  }

  return NextResponse.json({ orderId, alreadyOwned: false }, { status: 201 });
}
