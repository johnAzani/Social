import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser, logAudit } from "@/lib/auth";
import { releaseOrderEscrow } from "@/lib/store-escrow";

/**
 * Buyer confirms they received the product.
 *
 * Releases the escrowed earning to the seller and marks the sale final — there
 * are no refunds after delivery, by design. Idempotent: confirming twice, or
 * confirming after the automatic release already fired, is a no-op success.
 */
export async function POST(_req: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id: orderId } = await context.params;
  const db = await getDb();

  const order = await db.get<{
    buyer_id: string;
    confirmed_at: number | null;
    product_title: string;
  }>(
    `SELECT o.buyer_id, o.confirmed_at, sp.title AS product_title
     FROM store_orders o
     JOIN store_products sp ON sp.id = o.product_id
     WHERE o.id = ?`,
    orderId
  );
  if (!order) return NextResponse.json({ error: "Order not found" }, { status: 404 });
  if (order.buyer_id !== user.id) {
    return NextResponse.json({ error: "Only the buyer can confirm delivery" }, { status: 403 });
  }

  const firstTime = !order.confirmed_at;
  if (firstTime) {
    await db.run("UPDATE store_orders SET confirmed_at = ? WHERE id = ? AND confirmed_at IS NULL", Date.now(), orderId);
    await logAudit(user.id, "store.delivery_confirmed", "store_order", orderId, order.product_title);
  }

  // Releasing is guarded inside the helper, so a duplicate confirm can never
  // pay the seller twice.
  const released = await releaseOrderEscrow(orderId);

  return NextResponse.json({
    ok: true,
    alreadyConfirmed: !firstTime,
    released_cents: released,
  });
}
