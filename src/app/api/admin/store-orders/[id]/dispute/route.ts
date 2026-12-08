import { NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";
import { getCurrentUser, createNotification, logAudit } from "@/lib/auth";

/**
 * Admin-only dispute resolution for a store order.
 *
 * The product was delivered, so the sale is final — but if the buyer reports the
 * deliverable broken, we do not ask the seller to send money back. Kora pays the
 * buyer and settles with the seller separately:
 *
 *  1. The buyer is credited the full amount they paid, out of live balances.
 *  2. The seller is debited the share they were paid, which may take their balance
 *     negative (they owe Kora). The buyer's money is never contingent on the
 *     seller's spending, which is the whole point of protection here.
 *  3. If Kora's own fee is what makes the seller's share fall short — a refund of a
 *     zero-price or partly-fee'd order cannot cover the buyer — Kora absorbs it.
 *
 * This used to branch on `escrow_cents`, which was written as 0 on every order: the
 * escrow branch could never run, and reading it made the guarantee look stronger
 * than it was. There is no escrow (see the purchase route's header for why), so
 * there is one path, and it is the one that actually pays the buyer.
 *
 * The product is flagged (`file_locked`) so the seller must re-upload before it
 * can be sold again, and the order is locked as disputed so it can't be resolved
 * twice.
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
    disputed_at: number | null;
    product_title: string;
  }>(
    `SELECT o.id, o.product_id, o.buyer_id, o.seller_id, o.amount_cents, o.seller_earning_cents,
            o.disputed_at, sp.title AS product_title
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

  // Paid: the buyer gets back what they paid, the seller gives back what they were
  // paid. Both writes are guarded on the same claim above, so a double-click cannot
  // refund twice, and a batch means the buyer's credit and the seller's debit move
  // together — never a refund that was funded out of nothing.
  const amount = Math.max(0, Number(order.amount_cents));
  const earning = Math.max(0, Number(order.seller_earning_cents));
  const fromSeller = Math.min(earning, amount);
  const fromKora = amount - fromSeller;
  const total = amount;

  if (total > 0) {
    const claimed = "EXISTS (SELECT 1 FROM store_orders WHERE id = ? AND disputed_at = ?)";
    await db.batch([
      {
        sql: `UPDATE users SET wallet_balance_cents = wallet_balance_cents + ?, updated_at = ?
              WHERE id = ? AND ${claimed}`,
        params: [total, now, order.buyer_id, orderId, now],
      },
      {
        sql: `UPDATE users SET wallet_balance_cents = wallet_balance_cents - ?, updated_at = ?
              WHERE id = ? AND ? > 0 AND ${claimed}`,
        params: [fromSeller, now, order.seller_id, fromSeller, orderId, now],
      },
    ]);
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

  return NextResponse.json({
    ok: true,
    refunded_to_buyer_cents: total,
    from_seller: fromSeller,
    from_kora: fromKora,
  });
}
