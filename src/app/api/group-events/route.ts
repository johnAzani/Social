import { NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { sweepGroupEvents, eventSalesOpen, type GroupEventRow } from "@/lib/group-events";

async function requireMembership(db: Awaited<ReturnType<typeof getDb>>, conversationId: string, userId: string) {
  return db.get<{ is_admin: number }>(
    "SELECT COALESCE(is_admin, 0) as is_admin FROM conversation_members WHERE conversation_id = ? AND user_id = ?",
    conversationId,
    userId
  );
}

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const url = new URL(req.url);
  const conversationId = url.searchParams.get("conversation_id") || "";
  if (!conversationId) return NextResponse.json({ error: "Missing conversation_id" }, { status: 400 });

  try {
    await sweepGroupEvents();
  } catch {
    // best-effort
  }

  const db = await getDb();
  const member = await requireMembership(db, conversationId, user.id);
  if (!member) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const events = await db.all<GroupEventRow & { creator_username: string }>(
    `SELECT e.*, COALESCE((SELECT username FROM users WHERE id = e.created_by), '') as creator_username
     FROM group_events e
     WHERE e.conversation_id = ?
     ORDER BY CASE e.status WHEN 'open' THEN 0 WHEN 'scheduled' THEN 1 ELSE 2 END,
              e.start_time ASC
     LIMIT 20`,
    conversationId
  );

  const payload = [];
  for (const e of events) {
    const mine = await db.get<{ id: string; quantity: number; status: string }>(
      "SELECT id, quantity, status FROM group_event_tickets WHERE event_id = ? AND buyer_id = ?",
      e.id,
      user.id
    );
    payload.push({
      id: e.id,
      conversation_id: e.conversation_id,
      created_by: e.created_by,
      creator_username: e.creator_username,
      title: e.title,
      description: e.description,
      location: e.location,
      start_time: Number(e.start_time),
      end_time: Number(e.end_time || 0),
      price_cents: Number(e.price_cents || 0),
      total_tickets: Number(e.total_tickets || 0),
      tickets_sold: Number(e.tickets_sold || 0),
      sales_open_at: Number(e.sales_open_at || 0),
      sales_close_at: Number(e.sales_close_at || 0),
      status: e.status,
      sales_open: eventSalesOpen(e),
      created_at: Number(e.created_at),
      my_ticket: mine ? { id: mine.id, quantity: Number(mine.quantity), status: mine.status } : null,
    });
  }

  return NextResponse.json({ events: payload });
}

// POST — group admins create (and schedule) an event with ticket sales.
export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => null);
  if (!body) return NextResponse.json({ error: "Invalid body" }, { status: 400 });

  const conversationId = String(body.conversation_id || "");
  if (!conversationId) return NextResponse.json({ error: "Missing conversation_id" }, { status: 400 });

  const db = await getDb();
  const conv = await db.get<{ is_group: number; created_by: string }>(
    "SELECT COALESCE(is_group, 0) as is_group, COALESCE(created_by, '') as created_by FROM conversations WHERE id = ?",
    conversationId
  );
  if (!conv || Number(conv.is_group) !== 1) {
    return NextResponse.json({ error: "Events can only be created in group chats" }, { status: 400 });
  }
  const member = await requireMembership(db, conversationId, user.id);
  const isGroupAdmin = Boolean(member && Number(member.is_admin) === 1) || conv.created_by === user.id;
  if (!isGroupAdmin) {
    return NextResponse.json({ error: "Only group admins can create events" }, { status: 403 });
  }

  const title = String(body.title || "").trim().slice(0, 100);
  if (title.length < 3) return NextResponse.json({ error: "Event title must be at least 3 characters" }, { status: 400 });
  const description = String(body.description || "").trim().slice(0, 1000);
  const location = String(body.location || "").trim().slice(0, 140);

  const now = Date.now();
  const startTime = Number(body.start_time) || 0;
  if (startTime < now + 60_000) {
    return NextResponse.json({ error: "Pick an event start time at least a minute in the future" }, { status: 400 });
  }
  const endTime = Number(body.end_time) || 0;
  if (endTime && endTime <= startTime) {
    return NextResponse.json({ error: "The event must end after it starts" }, { status: 400 });
  }

  const priceCents = Math.max(0, Math.min(100_000_00, Math.round(Number(body.price_cents) || 0)));
  const totalTickets = Math.max(0, Math.min(100_000, Math.round(Number(body.total_tickets) || 0)));

  const salesOpenAt = Number(body.sales_open_at) || now;
  const scheduledSales = salesOpenAt > now + 15_000;
  const salesCloseAt = Number(body.sales_close_at) || 0;
  if (salesCloseAt && salesCloseAt <= Math.max(salesOpenAt, now)) {
    return NextResponse.json({ error: "Ticket sales must close after they open" }, { status: 400 });
  }
  if (salesCloseAt && salesCloseAt >= startTime) {
    return NextResponse.json({ error: "Ticket sales must close before the event starts" }, { status: 400 });
  }

  const id = newId("evt");
  await db.run(
    `INSERT INTO group_events (id, conversation_id, created_by, title, description, location, start_time, end_time, price_cents, total_tickets, tickets_sold, sales_open_at, sales_close_at, revenue_held_cents, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 0, ?, ?)`,
    id,
    conversationId,
    user.id,
    title,
    description,
    location,
    startTime,
    endTime,
    priceCents,
    totalTickets,
    scheduledSales ? salesOpenAt : now,
    salesCloseAt,
    scheduledSales ? "scheduled" : "open",
    now
  );

  return NextResponse.json(
    { ok: true, event_id: id, status: scheduledSales ? "scheduled" : "open" },
    { status: 201 }
  );
}
