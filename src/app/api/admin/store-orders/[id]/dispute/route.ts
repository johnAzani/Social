import { NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";
import { getCurrentUser, createNotification, logAudit } from "@/lib/auth";

/**
 * Admin-only dispute resolution for a store order.
 *
 * The product was delivered, so the sale is final — but if the buyer reports the
 * deliverable broken, we don't ask the seller to send money back. The buyer is
 * paid out of the money that was already reserved:
 *
 *  1. If the earning is still in ESCROW on the order → pay the buyer from escrow.
 *  2. Otherwise the seller already holds it → claw the earning back from the
 *     seller and pay the buyer.
 *  3. Seller has spent it → their balance goes negative (they owe Kora) rather
 *     than short-changing the buyer.
 *
 * The product is flagged (`file_locked`) so the seller must re-upload before it
 * can be sold again, and the order is locked as disputed so it can't be
 * resolved twice.
 */
export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (user.role !== "admin") return NextResponse.json({ error: "Admins only" }, { status: 403 });

  const { id: orderId } = await context.params;
  const body = await req.json().catch(() => ({}));
  const reason = String(body.reason || "").trim().slice(0, 300) || "Deliverable not as described";

  const db = await getDb();
  const order = await db.get<{
    id: string;
    product_id: string;
    buyer_id: string;
    seller_id: string;
    amount_cents: number;
    seller_earning_cents: number;
    escrow_cents: number;
    released_at: number | null;
    disputed_at: number | null;
    product_title: string;
  }>(
    `SELECT o.id, o.product_id, o.buyer_id, o.seller_id, o.amount_cents, o.seller_earning_cents,
            o.escrow_cents, o.released_at, o.disputed_at, sp.title AS product_title
     FROM store_orders o
     JOIN store_products sp ON sp.id = o.product_id
     WHERE o.id = ?`,
    orderId
  );
  if (!order) return NextResponse.json({ error: "Order not found" }, { status: 404 });
  if (order.disputed_at) {
    return NextResponse.json({ error: "This order was already resolved." }, { status: 409 });
  }

  const now = Date.now();
  const claim = await db.run(
    "UPDATE store_orders SET disputed_at = ? WHERE id = ? AND disputed_at IS NULL",
    now,
    orderId
  );
  if (claim.changes < 1) {
    return NextResponse.json({ error: "This order was already resolved." }, { status: 409 });
  }

  // Refund the buyer out of reserved money first; only touch the seller if the
  // earning was never escrowed (or was already released).
  const earning = Number(order.seller_earning_cents);
  const escrow = Number(order.escrow_cents);
  let fromEscrow = 0;
  let fromSeller = 0;

  if (escrow > 0 && !order.released_at) {
    // Still held — release it to the buyer instead of the seller.
    fromEscrow = Math.min(escrow, order.amount_cents);
    await db.run("UPDATE store_orders SET escrow_cents = 0, released_at = ? WHERE id = ?", now, orderId);
    fromSeller = Math.min(earning - fromEscrow, order.amount_cents - fromEscrow);
  } else {
    fromSeller = Math.min(earning, order.amount_cents);
  }

  const total = fromEscrow + fromSeller;
  if (total > 0) {
    await db.run(
      "UPDATE users SET wallet_balance_cents = wallet_balance_cents + ?, updated_at = ? WHERE id = ?",
      total,
      now,
      order.buyer_id
    );
  }
  if (fromSeller > 0) {
    // Allowed to go negative: the buyer's money is not contingent on the seller's spending.
    await db.run(
      "UPDATE users SET wallet_balance_cents = wallet_balance_cents - ?, updated_at = ? WHERE id = ?",
      fromSeller,
      now,
      order.seller_id
    );
  }

  // The defective product must not keep selling.
  await db.run("UPDATE store_products SET active = 0, file_locked = 1, updated_at = ? WHERE id = ?", now, order.product_id);

  try {
    await db.run(
      `INSERT INTO transactions (id, tx_ref, user_id, recipient_id, post_id, type, amount_cents,
                                 platform_fee_cents, creator_earning_cents, currency, status, flw_tx_id, created_at)
       VALUES (?, ?, ?, ?, NULL, 'store_dispute_refund', ?, 0, 0, 'USD', 'completed', 'wallet', ?)`,
      newId("txn"),
      `dispute_${orderId}_${now}`,
      order.buyer_id,
      order.seller_id,
      total,
      now
    );
  } catch (err) {
    console.error("dispute transaction record failed (non-fatal)", err);
  }

  await logAudit(user.id, "store.dispute_resolved", "store_order", orderId, `${reason} — $${(total / 100).toFixed(2)} to buyer`);

  try {
    await createNotification({
      userId: order.buyer_id,
      type: "store_dispute",
      entityId: orderId,
      message: `Dispute resolved: $${(total / 100).toFixed(2)} returned to your Kora Wallet for “${order.product_title}”.`,
    });
    await createNotification({
      userId: order.seller_id,
      type: "store_dispute",
      entityId: orderId,
      message: `A dispute on “${order.product_title}” was resolved against the sale: $${(total / 100).toFixed(2)} returned to the buyer (${reason}). The product is paused — re-upload a working file to relist it.`,
    });
  } catch (err) {
    console.error("dispute notification failed (non-fatal)", err);
  }

  return NextResponse.json({ ok: true, refunded_to_buyer_cents: total, from_escrow: fromEscrow, from_seller: fromSeller });
}
