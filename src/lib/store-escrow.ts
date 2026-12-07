import { getDb, newId } from "./db";
import { createNotification } from "./auth";

/**
 * Escrow lifecycle for store sales.
 *
 * Every paid sale holds the seller's earning on the order until the buyer
 * confirms delivery. If the buyer never confirms, the money is released
 * automatically once the window elapses — the buyer has had the product for a
 * week, so silence means delivered. That gives sellers a definite payout date
 * without ever putting unconfirmed money in their pocket.
 */
export const ESCROW_RELEASE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

/**
 * Releases escrow for one order. Returns the amount paid to the seller, or 0
 * when nothing was owed (already released, or the earning was zero).
 *
 * Idempotent: the `released_at IS NULL` guard means a buyer's confirm and the
 * auto-release sweep can race without ever paying twice.
 */
export async function releaseOrderEscrow(orderId: string, opts: { auto?: boolean } = {}): Promise<number> {
  const db = await getDb();

  const order = await db.get<{
    id: string;
    seller_id: string;
    buyer_id: string;
    escrow_cents: number;
    released_at: number | null;
    disputed_at: number | null;
    product_title: string;
  }>(
    `SELECT o.id, o.seller_id, o.buyer_id, o.escrow_cents, o.released_at, o.disputed_at,
            sp.title AS product_title
     FROM store_orders o
     JOIN store_products sp ON sp.id = o.product_id
     WHERE o.id = ?`,
    orderId
  );

  if (!order) return 0;
  const amount = Number(order.escrow_cents || 0);
  // Nothing held, already released, or under dispute (the dispute path owns
  // the money in that case).
  if (amount <= 0 || order.released_at || order.disputed_at) return 0;

  const now = Date.now();
  const claim = await db.run(
    "UPDATE store_orders SET released_at = ?, escrow_cents = 0 WHERE id = ? AND released_at IS NULL",
    now,
    orderId
  );
  if (claim.changes < 1) return 0;

  await db.run(
    "UPDATE users SET wallet_balance_cents = wallet_balance_cents + ?, updated_at = ? WHERE id = ?",
    amount,
    now,
    order.seller_id
  );

  try {
    await db.run(
      `INSERT INTO transactions (id, tx_ref, user_id, recipient_id, post_id, type, amount_cents,
                                 platform_fee_cents, creator_earning_cents, currency, status, flw_tx_id, created_at)
       VALUES (?, ?, ?, ?, NULL, 'store_escrow_release', ?, 0, ?, 'USD', 'completed', 'wallet', ?)`,
      newId("txn"),
      `escrow_${orderId}_${now}`,
      order.seller_id,
      order.buyer_id,
      amount,
      amount,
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
      message: opts.auto
        ? `Escrow released automatically: $${(amount / 100).toFixed(2)} from “${order.product_title}” is now in your Kora Wallet (buyer didn't dispute within 7 days).`
        : `Escrow released: $${(amount / 100).toFixed(2)} from “${order.product_title}” is now in your Kora Wallet.`,
    });
    // Silence is a confirmation too — mark it so the buyer sees the state.
    if (opts.auto) {
      await db.run("UPDATE store_orders SET confirmed_at = ? WHERE id = ? AND confirmed_at IS NULL", now, orderId);
    }
  } catch (err) {
    console.error("escrow release notification failed (non-fatal)", err);
  }

  return amount;
}

/**
 * Sweeps every paid order whose release window has elapsed and still has money
 * in escrow. Cheap to call often: the (seller, released_at) index-less scan
 * touches only unconfirmed, undelivered orders.
 */
export async function sweepAutoReleaseEscrow(): Promise<{ released: number; orders: number }> {
  const db = await getDb();
  const cutoff = Date.now() - ESCROW_RELEASE_WINDOW_MS;

  const due = await db.all<{ id: string }>(
    `SELECT id FROM store_orders
     WHERE escrow_cents > 0
       AND released_at IS NULL
       AND disputed_at IS NULL
       AND created_at <= ?
     LIMIT 200`,
    cutoff
  );

  let releasedCents = 0;
  let orders = 0;
  for (const row of due) {
    const amount = await releaseOrderEscrow(row.id, { auto: true });
    if (amount > 0) {
      releasedCents += amount;
      orders += 1;
    }
  }
  return { released: releasedCents, orders };
}
