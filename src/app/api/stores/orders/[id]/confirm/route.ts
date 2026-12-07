import { NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";
import { getCurrentUser, createNotification, logAudit } from "@/lib/auth";

/**
 * Buyer confirms they received the product.
 *
 *  - Releases any escrowed earning to the seller.
 *  - Marks the sale final: no refunds exist after delivery, by design.
 *
 * Idempotent: confirming twice is a no-op success.
 */
export async function POST(_req: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id: orderId } = await context.params;
  const db = await getDb();

  const order = await db.get<{
    id: string;
    buyer_id: string;
    seller_id: string;
    escrow_cents: number;
    confirmed_at: number | null;
    released_at: number | null;
    product_title: string;
  }>(
    `SELECT o.id, o.buyer_id, o.seller_id, o.escrow_cents, o.confirmed_at, o.released_at,
            sp.title AS product_title
     FROM store_orders o
     JOIN store_products sp ON sp.id = o.product_id
     WHERE o.id = ?`,
    orderId
  );
  if (!order) return NextResponse.json({ error: "Order not found" }, { status: 404 });
  if (order.buyer_id !== user.id) {
    return NextResponse.json({ error: "Only the buyer can confirm delivery" }, { status: 403 });
  }

  if (order.confirmed_at) {
    return NextResponse.json({ ok: true, alreadyConfirmed: true, released_cents: 0 });
  }

  const now = Date.now();
  await db.run("UPDATE store_orders SET confirmed_at = ? WHERE id = ? AND confirmed_at IS NULL", now, orderId);

  // Release escrow, if any, in the same breath as the confirmation.
  let released = 0;
  if (Number(order.escrow_cents) > 0 && !order.released_at) {
    await db.run(
      "UPDATE users SET wallet_balance_cents = wallet_balance_cents + ?, updated_at = ? WHERE id = ?",
      order.escrow_cents,
      now,
      order.seller_id
    );
    await db.run(
      "UPDATE store_orders SET released_at = ? WHERE id = ? AND released_at IS NULL",
      now,
      orderId
    );
    released = Number(order.escrow_cents);

    try {
      await db.run(
        `INSERT INTO transactions (id, tx_ref, user_id, recipient_id, post_id, type, amount_cents,
                                   platform_fee_cents, creator_earning_cents, currency, status, flw_tx_id, created_at)
         VALUES (?, ?, ?, ?, NULL, 'store_escrow_release', ?, 0, ?, 'USD', 'completed', 'wallet', ?)`,
        newId("txn"),
        `escrow_${orderId}_${now}`,
        order.seller_id,
        order.buyer_id,
        released,
        released,
        now
      );
    } catch (err) {
      console.error("escrow release transaction record failed (non-fatal)", err);
    }

    try {
      await createNotification({
        userId: order.seller_id,
        type: "store_escrow_released",
        entityId: orderId,
        message: `Escrow released: $${(released / 100).toFixed(2)} from “${order.product_title}” is now in your Kora Wallet.`,
      });
    } catch (err) {
      console.error("escrow release notification failed (non-fatal)", err);
    }
  }

  await logAudit(user.id, "store.delivery_confirmed", "store_order", orderId, order.product_title);

  return NextResponse.json({ ok: true, alreadyConfirmed: false, released_cents: released });
}
