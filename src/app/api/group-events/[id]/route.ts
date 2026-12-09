import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser, createNotification } from "@/lib/auth";
import {
  sweepGroupEvents,
  settleEventRevenue,
  eventSalesOpen,
  insertEventTx,
  money,
  type GroupEventRow,
} from "@/lib/group-events";

type Ctx = { params: Promise<{ id: string }> };

async function loadEvent(id: string) {
  const db = await getDb();
  const event = await db.get<GroupEventRow & { creator_username: string }>(
    `SELECT e.*, COALESCE((SELECT username FROM users WHERE id = e.created_by), '') as creator_username
     FROM group_events e WHERE e.id = ?`,
    id
  );
  return { db, event };
}

export async function GET(_req: Request, context: Ctx) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await context.params;
  try {
    await sweepGroupEvents();
  } catch {
    // best-effort
  }

  const { db, event } = await loadEvent(id);
  if (!event) return NextResponse.json({ error: "Event not found" }, { status: 404 });

  const member = await db.get<{ is_admin: number }>(
    "SELECT COALESCE(is_admin, 0) as is_admin FROM conversation_members WHERE conversation_id = ? AND user_id = ?",
    event.conversation_id,
    user.id
  );
  if (!member) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const isGroupAdmin = Number(member.is_admin) === 1 || event.created_by === user.id;

  // Ended events pay out on first touch if the sweep missed them
  if (event.status === "ended" && Number(event.revenue_held_cents || 0) > 0) {
    await settleEventRevenue(db, event);
    event.revenue_held_cents = 0;
  }

  const mine = await db.get<{ id: string; quantity: number; status: string; created_at: number }>(
    "SELECT id, quantity, status, created_at FROM group_event_tickets WHERE event_id = ? AND buyer_id = ?",
    id,
    user.id
  );

  let attendees: Array<{
    ticket_id: string;
    user_id: string;
    username: string;
    display_name: string;
    quantity: number;
    total_paid_cents: number;
    status: string;
    created_at: number;
  }> = [];
  if (isGroupAdmin) {
    const rows = await db.all<{
      id: string;
      buyer_id: string;
      username: string;
      display_name: string;
      quantity: number;
      total_paid_cents: number;
      status: string;
      created_at: number;
    }>(
      `SELECT t.id, t.buyer_id, u.username, u.display_name, t.quantity, t.total_paid_cents, t.status, t.created_at
       FROM group_event_tickets t JOIN users u ON u.id = t.buyer_id
       WHERE t.event_id = ?
       ORDER BY t.created_at ASC`,
      id
    );
    attendees = rows.map((r) => ({
      ticket_id: r.id,
      user_id: r.buyer_id,
      username: r.username,
      display_name: r.display_name,
      quantity: Number(r.quantity),
      total_paid_cents: Number(r.total_paid_cents),
      status: r.status,
      created_at: Number(r.created_at),
    }));
  }

  return NextResponse.json({
    event: {
      id: event.id,
      conversation_id: event.conversation_id,
      created_by: event.created_by,
      creator_username: event.creator_username,
      title: event.title,
      description: event.description,
      location: event.location,
      start_time: Number(event.start_time),
      end_time: Number(event.end_time || 0),
      price_cents: Number(event.price_cents || 0),
      total_tickets: Number(event.total_tickets || 0),
      tickets_sold: Number(event.tickets_sold || 0),
      sales_open_at: Number(event.sales_open_at || 0),
      sales_close_at: Number(event.sales_close_at || 0),
      revenue_held_cents: Number(event.revenue_held_cents || 0),
      status: event.status,
      sales_open: eventSalesOpen(event),
      created_at: Number(event.created_at),
    },
    i_am_admin: isGroupAdmin,
    my_wallet_cents: Number(
      (await db.get<{ wallet_balance_cents: number }>("SELECT COALESCE(wallet_balance_cents, 0) as wallet_balance_cents FROM users WHERE id = ?", user.id))
        ?.wallet_balance_cents || 0
    ),
    my_ticket: mine
      ? { id: mine.id, quantity: Number(mine.quantity), status: mine.status, created_at: Number(mine.created_at) }
      : null,
    attendees,
  });
}

// PATCH — admin management: edit (before sales), close_sales, check_in, cancel
export async function PATCH(req: Request, context: Ctx) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await context.params;
  const { db, event } = await loadEvent(id);
  if (!event) return NextResponse.json({ error: "Event not found" }, { status: 404 });

  const member = await db.get<{ is_admin: number }>(
    "SELECT COALESCE(is_admin, 0) as is_admin FROM conversation_members WHERE conversation_id = ? AND user_id = ?",
    event.conversation_id,
    user.id
  );
  const isGroupAdmin = Boolean(member && Number(member.is_admin) === 1) || event.created_by === user.id;
  if (!isGroupAdmin) return NextResponse.json({ error: "Only group admins can manage events" }, { status: 403 });

  const body = await req.json().catch(() => ({}));
  const action = String(body?.action || "");
  const now = Date.now();

  if (action === "close_sales") {
    if (event.status !== "open") return NextResponse.json({ error: "Sales are not open" }, { status: 400 });
    await db.run("UPDATE group_events SET sales_close_at = ? WHERE id = ?", now, id);
    return NextResponse.json({ ok: true });
  }

  if (action === "check_in") {
    const ticketId = String(body?.ticket_id || "");
    const ticket = await db.get<{ id: string; status: string }>(
      "SELECT id, status FROM group_event_tickets WHERE id = ? AND event_id = ?",
      ticketId,
      id
    );
    if (!ticket) return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
    if (ticket.status === "refunded") return NextResponse.json({ error: "This ticket was refunded" }, { status: 400 });
    const next = ticket.status === "checked_in" ? "valid" : "checked_in";
    await db.run("UPDATE group_event_tickets SET status = ? WHERE id = ?", next, ticketId);
    return NextResponse.json({ ok: true, status: next });
  }

  if (action === "cancel") {
    if (event.status === "cancelled" || event.status === "ended") {
      return NextResponse.json({ error: "This event is already over" }, { status: 400 });
    }
    // Refund every valid ticket from escrow, then cancel.
    const valid = await db.all<{ id: string; buyer_id: string; quantity: number; total_paid_cents: number }>(
      "SELECT id, buyer_id, quantity, total_paid_cents FROM group_event_tickets WHERE event_id = ? AND status IN ('valid', 'checked_in')",
      id
    );
    for (const t of valid) {
      const total = Number(t.total_paid_cents || 0);
      await db.run("UPDATE group_event_tickets SET status = 'refunded' WHERE id = ?", t.id);
      if (total > 0) {
        await db.run(
          "UPDATE users SET wallet_balance_cents = wallet_balance_cents + ?, updated_at = ? WHERE id = ?",
          total,
          now,
          t.buyer_id
        );
        await insertEventTx(db, t.buyer_id, null, "event_refund", total);
        await db.run(
          "UPDATE group_events SET revenue_held_cents = MAX(0, revenue_held_cents - ?) WHERE id = ?",
          total,
          id
        );
      }
      await createNotification({
        userId: t.buyer_id,
        actorId: user.id,
        type: "event_refund",
        entityId: id,
        message:
          total > 0
            ? `❌ “${event.title}” was cancelled — ${money(total)} was refunded to your wallet.`
            : `❌ “${event.title}” was cancelled — your ticket was released.`,
      });
    }
    await db.run(
      "UPDATE group_events SET status = 'cancelled', tickets_sold = 0, revenue_held_cents = 0 WHERE id = ?",
      id
    );
    return NextResponse.json({ ok: true, status: "cancelled" });
  }

  if (action === "edit") {
    if (event.status === "cancelled" || event.status === "ended") {
      return NextResponse.json({ error: "This event is already over" }, { status: 400 });
    }
    const updates: string[] = [];
    const params: Array<string | number> = [];
    const title = body.title !== undefined ? String(body.title || "").trim().slice(0, 100) : undefined;
    if (title !== undefined) {
      if (title.length < 3) return NextResponse.json({ error: "Event title must be at least 3 characters" }, { status: 400 });
      updates.push("title = ?");
      params.push(title);
    }
    if (body.description !== undefined) {
      updates.push("description = ?");
      params.push(String(body.description || "").trim().slice(0, 1000));
    }
    if (body.location !== undefined) {
      updates.push("location = ?");
      params.push(String(body.location || "").trim().slice(0, 140));
    }
    if (body.start_time !== undefined) {
      const st = Number(body.start_time);
      if (st < now + 60_000) return NextResponse.json({ error: "Start time must be in the future" }, { status: 400 });
      updates.push("start_time = ?");
      params.push(st);
    }
    if (body.end_time !== undefined) {
      updates.push("end_time = ?");
      params.push(Number(body.end_time) || 0);
    }
    if (body.sales_close_at !== undefined) {
      updates.push("sales_close_at = ?");
      params.push(Number(body.sales_close_at) || 0);
    }
    // Price and capacity can only change before the first ticket is sold
    if (Number(event.tickets_sold || 0) === 0) {
      if (body.price_cents !== undefined) {
        updates.push("price_cents = ?");
        params.push(Math.max(0, Math.min(100_000_00, Math.round(Number(body.price_cents) || 0))));
      }
      if (body.total_tickets !== undefined) {
        updates.push("total_tickets = ?");
        params.push(Math.max(0, Math.min(100_000, Math.round(Number(body.total_tickets) || 0))));
      }
    }
    if (updates.length === 0) return NextResponse.json({ error: "Nothing to update" }, { status: 400 });
    params.push(id);
    await db.run(`UPDATE group_events SET ${updates.join(", ")} WHERE id = ?`, ...params);
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ error: "Unknown action" }, { status: 400 });
}
