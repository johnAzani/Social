import { getDb, newId } from "./db";
import { createNotification } from "./auth";

export interface GroupEventRow {
  id: string;
  conversation_id: string;
  created_by: string;
  title: string;
  description: string;
  location: string;
  start_time: number;
  end_time: number;
  price_cents: number;
  total_tickets: number;
  tickets_sold: number;
  sales_open_at: number;
  sales_close_at: number;
  revenue_held_cents: number;
  status: string; // 'scheduled' | 'open' | 'ended' | 'cancelled'
  created_at: number;
}

type Db = Awaited<ReturnType<typeof getDb>>;

/** Sales stop at the earlier of the admin's close time and the event start. */
export function eventSalesCloseAt(e: Pick<GroupEventRow, "sales_close_at" | "start_time">): number {
  const sc = Number(e.sales_close_at || 0);
  const st = Number(e.start_time || 0);
  return sc > 0 ? Math.min(sc, st) : st;
}

export function eventSalesOpen(e: GroupEventRow, now = Date.now()): boolean {
  return e.status === "open" && now >= Number(e.sales_open_at || 0) && now < eventSalesCloseAt(e);
}

export function money(cents: number): string {
  return `$${(Math.max(0, cents) / 100).toFixed(2)}`;
}

/** Ledger row for event money movement (escrow in, refunds, payout out). */
export async function insertEventTx(
  db: Db,
  userId: string,
  recipientId: string | null,
  type: "event_ticket" | "event_refund" | "event_payout",
  amountCents: number
): Promise<string> {
  const id = newId("tx");
  await db.run(
    `INSERT INTO transactions (id, tx_ref, user_id, recipient_id, post_id, type, amount_cents, platform_fee_cents, creator_earning_cents, currency, status, flw_tx_id, idempotency_key, created_at)
     VALUES (?, ?, ?, ?, NULL, ?, ?, 0, 0, 'USD', 'completed', 'wallet', NULL, ?)`,
    id,
    `${type}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    userId,
    recipientId,
    type,
    amountCents,
    Date.now()
  );
  return id;
}

/**
 * Ticket money is held in escrow (`revenue_held_cents`) until the event ends,
 * so refunds before start are always covered. This pays the organiser once;
 * the guarded UPDATE makes concurrent settles impossible.
 */
export async function settleEventRevenue(db: Db, event: GroupEventRow): Promise<void> {
  const held = Number(event.revenue_held_cents || 0);
  if (held <= 0) return;
  const upd = await db.run(
    "UPDATE group_events SET revenue_held_cents = 0 WHERE id = ? AND revenue_held_cents = ?",
    event.id,
    held
  );
  if (!Number(upd?.changes || 0)) return;
  await db.run(
    "UPDATE users SET wallet_balance_cents = wallet_balance_cents + ?, updated_at = ? WHERE id = ?",
    held,
    Date.now(),
    event.created_by
  );
  await insertEventTx(db, event.created_by, null, "event_payout", held);
  await createNotification({
    userId: event.created_by,
    type: "event_payout",
    entityId: event.id,
    message: `💰 Ticket earnings paid out: ${money(held)} for “${event.title}”.`,
  });
}

/**
 * scheduled → open at sales_open_at (group notified tickets are on sale),
 * open → ended at start_time (organiser paid out), plus a safety settle for
 * any ended event whose payout was missed.
 */
export async function sweepGroupEvents(): Promise<void> {
  const db = await getDb();
  const now = Date.now();

  const dueOpens = await db.all<GroupEventRow & { conv_title: string }>(
    `SELECT e.*, COALESCE(c.title, '') as conv_title
     FROM group_events e JOIN conversations c ON c.id = e.conversation_id
     WHERE e.status = 'scheduled' AND e.sales_open_at <= ?`,
    now
  );
  for (const e of dueOpens) {
    await db.run("UPDATE group_events SET status = 'open' WHERE id = ? AND status = 'scheduled'", e.id);
    const members = await db.all<{ user_id: string }>(
      "SELECT user_id FROM conversation_members WHERE conversation_id = ?",
      e.conversation_id
    );
    const where = e.conv_title || "your group";
    const price = Number(e.price_cents || 0);
    for (const m of members) {
      await createNotification({
        userId: m.user_id,
        type: "event_sales_open",
        entityId: e.id,
        message: `🎟️ Tickets on sale for “${e.title}” in “${where}” — ${price > 0 ? money(price) : "free"} per ticket.`,
      });
    }
  }

  const dueEnds = await db.all<GroupEventRow>(
    "SELECT * FROM group_events WHERE status = 'open' AND start_time <= ?",
    now
  );
  for (const e of dueEnds) {
    await db.run("UPDATE group_events SET status = 'ended' WHERE id = ? AND status = 'open'", e.id);
    await settleEventRevenue(db, { ...e, status: "ended" });
  }

  const unsettled = await db.all<GroupEventRow>(
    "SELECT * FROM group_events WHERE status IN ('ended', 'cancelled') AND revenue_held_cents > 0",
  );
  for (const e of unsettled) {
    await settleEventRevenue(db, e);
  }
}
