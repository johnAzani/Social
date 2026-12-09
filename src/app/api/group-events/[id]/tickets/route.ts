import { NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";
import { getCurrentUser, createNotification } from "@/lib/auth";
import { sweepGroupEvents, eventSalesOpen, insertEventTx, money, type GroupEventRow } from "@/lib/group-events";

type Ctx = { params: Promise<{ id: string }> };

// POST — buy tickets. Money is held in escrow until the event ends.
export async function POST(req: Request, context: Ctx) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await context.params;
  try {
    await sweepGroupEvents();
  } catch {
    // best-effort
  }

  const db = await getDb();
  const event = await db.get<GroupEventRow>("SELECT * FROM group_events WHERE id = ?", id);
  if (!event) return NextResponse.json({ error: "Event not found" }, { status: 404 });

  const member = await db.get(
    "SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ?",
    event.conversation_id,
    user.id
  );
  if (!member) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  if (!eventSalesOpen(event)) {
    return NextResponse.json(
      {
        error:
          event.status === "scheduled"
            ? "Ticket sales haven't opened yet"
            : event.status === "open"
              ? "Ticket sales are closed for this event"
              : "This event is no longer taking ticket purchases",
      },
      { status: 409 }
    );
  }

  const body = (await req.json().catch(() => ({}))) as { quantity?: unknown };
  const quantity = Math.round(Number(body.quantity) || 1);
  if (quantity < 1 || quantity > 10) {
    return NextResponse.json({ error: "You can buy between 1 and 10 tickets at once" }, { status: 400 });
  }

  const existing = await db.get<{ id: string; status: string }>(
    "SELECT id, status FROM group_event_tickets WHERE event_id = ? AND buyer_id = ?",
    id,
    user.id
  );
  if (existing && existing.status !== "refunded") {
    return NextResponse.json(
      { error: existing.status === "checked_in" ? "Your ticket was already checked in" : "You already hold tickets for this event" },
      { status: 409 }
    );
  }

  const unitPrice = Number(event.price_cents || 0);
  const total = unitPrice * quantity;

  // Charge the buyer first (guarded UPDATE is the source of truth)
  if (total > 0) {
    const deduction = await db.run(
      "UPDATE users SET wallet_balance_cents = wallet_balance_cents - ?, updated_at = ? WHERE id = ? AND wallet_balance_cents >= ?",
      total,
      Date.now(),
      user.id,
      total
    );
    if (!Number(deduction?.changes || 0)) {
      const row = await db.get<{ wallet_balance_cents: number }>(
        "SELECT COALESCE(wallet_balance_cents, 0) as wallet_balance_cents FROM users WHERE id = ?",
        user.id
      );
      return NextResponse.json(
        { error: `Insufficient wallet balance (${money(Number(row?.wallet_balance_cents || 0))}). Fund your wallet first.` },
        { status: 402 }
      );
    }
  }

  // Stock + escrow in one guarded update
  const stock = await db.run(
    `UPDATE group_events
     SET tickets_sold = tickets_sold + ?, revenue_held_cents = revenue_held_cents + ?
     WHERE id = ? AND status = 'open' AND (total_tickets = 0 OR tickets_sold + ? <= total_tickets)`,
    quantity,
    total,
    id,
    quantity
  );
  if (!Number(stock?.changes || 0)) {
    if (total > 0) {
      await db.run(
        "UPDATE users SET wallet_balance_cents = wallet_balance_cents + ?, updated_at = ? WHERE id = ?",
        total,
        Date.now(),
        user.id
      );
    }
    return NextResponse.json({ error: "Not enough tickets left — sorry!" }, { status: 409 });
  }

  let txId = "";
  if (total > 0) {
    txId = await insertEventTx(db, user.id, event.created_by, "event_ticket", total);
  }

  const now = Date.now();
  let ticketId: string;
  if (existing) {
    ticketId = existing.id;
    await db.run(
      "UPDATE group_event_tickets SET quantity = ?, unit_price_cents = ?, total_paid_cents = ?, status = 'valid', tx_id = ?, created_at = ? WHERE id = ?",
      quantity,
      unitPrice,
      total,
      txId,
      now,
      ticketId
    );
  } else {
    ticketId = newId("tkt");
    await db.run(
      `INSERT INTO group_event_tickets (id, event_id, buyer_id, quantity, unit_price_cents, total_paid_cents, status, tx_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'valid', ?, ?)`,
      ticketId,
      id,
      user.id,
      quantity,
      unitPrice,
      total,
      txId,
      now
    );
  }

  await createNotification({
    userId: event.created_by,
    actorId: user.id,
    type: "event_ticket_sold",
    entityId: id,
    message: `🎟️ ${user.display_name} bought ${quantity} ticket${quantity === 1 ? "" : "s"} for “${event.title}”${total > 0 ? ` (${money(total)})` : ""}.`,
  });

  return NextResponse.json({ ok: true, ticket_id: ticketId, total_paid_cents: total }, { status: 201 });
}

// DELETE — refund your own ticket while the event hasn't started.
export async function DELETE(_req: Request, context: Ctx) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await context.params;
  const db = await getDb();
  const event = await db.get<GroupEventRow>("SELECT * FROM group_events WHERE id = ?", id);
  if (!event) return NextResponse.json({ error: "Event not found" }, { status: 404 });

  const ticket = await db.get<{ id: string; buyer_id: string; quantity: number; total_paid_cents: number; status: string }>(
    "SELECT id, buyer_id, quantity, total_paid_cents, status FROM group_event_tickets WHERE event_id = ? AND buyer_id = ?",
    id,
    user.id
  );
  if (!ticket) return NextResponse.json({ error: "You have no ticket for this event" }, { status: 404 });
  if (ticket.status !== "valid") {
    return NextResponse.json({ error: ticket.status === "refunded" ? "This ticket was already refunded" : "Checked-in tickets can't be refunded" }, { status: 400 });
  }
  if (event.status === "ended" || event.status === "cancelled") {
    return NextResponse.json({ error: "This event is over — refunds are closed" }, { status: 409 });
  }

  const total = Number(ticket.total_paid_cents || 0);
  const now = Date.now();
  await db.run("UPDATE group_event_tickets SET status = 'refunded' WHERE id = ?", ticket.id);
  await db.run(
    "UPDATE group_events SET tickets_sold = MAX(0, tickets_sold - ?), revenue_held_cents = MAX(0, revenue_held_cents - ?) WHERE id = ?",
    Number(ticket.quantity),
    total,
    id
  );
  if (total > 0) {
    await db.run(
      "UPDATE users SET wallet_balance_cents = wallet_balance_cents + ?, updated_at = ? WHERE id = ?",
      total,
      now,
      user.id
    );
    await insertEventTx(db, user.id, null, "event_refund", total);
  }

  await createNotification({
    userId: event.created_by,
    actorId: user.id,
    type: "event_ticket_refunded",
    entityId: id,
    message: `↩️ ${user.display_name} refunded ${ticket.quantity} ticket${Number(ticket.quantity) === 1 ? "" : "s"} for “${event.title}”.`,
  });

  return NextResponse.json({ ok: true, refunded_cents: total });
}
