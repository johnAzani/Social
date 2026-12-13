import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { parsePollOptions } from "@/lib/group-polls";
import { parseQuestions } from "@/lib/group-games";
import { eventSalesOpen } from "@/lib/group-events";

// GET /api/public/shares?type=poll|quiz|event&id=...
//
// Powers the copyable share links ( /poll/[id], /quiz/[id], /event/[id] ).
// Deliberately safe to serve to strangers: quiz questions/answers and poll
// tallies are never included — only what a poster card needs. When a session
// exists we add signed_in / is_member so the landing page can pick the right
// call-to-action.
export async function GET(req: Request) {
  const url = new URL(req.url);
  const type = String(url.searchParams.get("type") || "");
  const id = String(url.searchParams.get("id") || "");
  if (!id || !["poll", "quiz", "event"].includes(type)) {
    return NextResponse.json({ error: "Invalid share link" }, { status: 400 });
  }

  const user = await getCurrentUser().catch(() => null);
  const db = await getDb();

  let conversationId = "";
  let payload: Record<string, unknown> = { type, id };

  if (type === "poll") {
    const row = await db.get<{
      id: string; conversation_id: string; title: string; options: string; allow_multiple: number;
      status: string; start_time: number; end_time: number; created_by: string;
    }>("SELECT id, conversation_id, title, options, COALESCE(allow_multiple, 0) as allow_multiple, status, start_time, COALESCE(end_time, 0) as end_time, created_by FROM group_polls WHERE id = ?", id);
    if (!row) return NextResponse.json({ error: "This poll link is invalid or expired" }, { status: 404 });
    conversationId = row.conversation_id;
    const voters = await db.get<{ n: number }>(
      "SELECT COUNT(DISTINCT user_id) as n FROM group_poll_votes WHERE poll_id = ?", id
    );
    const creator = await db.get<{ username: string }>("SELECT username FROM users WHERE id = ?", row.created_by);
    payload = {
      ...payload,
      title: row.title,
      options: parsePollOptions(row.options),
      allow_multiple: Number(row.allow_multiple),
      status: row.status,
      start_time: Number(row.start_time),
      end_time: Number(row.end_time),
      voter_count: Number(voters?.n || 0),
      creator_username: creator?.username || "",
    };
  } else if (type === "quiz") {
    const row = await db.get<{
      id: string; conversation_id: string; title: string; mode: string; questions: string;
      status: string; start_time: number; created_by: string;
    }>("SELECT id, conversation_id, title, mode, questions, status, start_time, created_by FROM group_games WHERE id = ?", id);
    if (!row) return NextResponse.json({ error: "This quiz link is invalid or expired" }, { status: 404 });
    conversationId = row.conversation_id;
    const players = await db.get<{ n: number }>(
      "SELECT COUNT(*) as n FROM group_game_players WHERE game_id = ?", id
    );
    const creator = await db.get<{ username: string }>("SELECT username FROM users WHERE id = ?", row.created_by);
    payload = {
      ...payload,
      title: row.title,
      mode: row.mode,
      status: row.status,
      start_time: Number(row.start_time),
      questions_count: parseQuestions(row.questions).length,
      player_count: Number(players?.n || 0),
      creator_username: creator?.username || "",
    };
  } else {
    const row = await db.get<{
      id: string; conversation_id: string; title: string; description: string; location: string;
      price_cents: number; total_tickets: number; tickets_sold: number; sales_open_at: number;
      sales_close_at: number; status: string; start_time: number; end_time: number; created_by: string;
    }>(
      `SELECT id, conversation_id, title, description, location, price_cents, total_tickets, tickets_sold,
              sales_open_at, sales_close_at, status, start_time, COALESCE(end_time, 0) as end_time, created_by
       FROM group_events WHERE id = ?`,
      id
    );
    if (!row) return NextResponse.json({ error: "This event link is invalid or expired" }, { status: 404 });
    conversationId = row.conversation_id;
    const creator = await db.get<{ username: string }>("SELECT username FROM users WHERE id = ?", row.created_by);
    payload = {
      ...payload,
      title: row.title,
      description: row.description,
      location: row.location,
      price_cents: Number(row.price_cents || 0),
      total_tickets: Number(row.total_tickets || 0),
      tickets_sold: Number(row.tickets_sold || 0),
      status: row.status,
      sales_open: eventSalesOpen({ ...row, revenue_held_cents: 0 } as Parameters<typeof eventSalesOpen>[0]),
      start_time: Number(row.start_time),
      end_time: Number(row.end_time),
      creator_username: creator?.username || "",
    };
  }

  const conv = await db.get<{ title: string; invite_code: string }>(
    "SELECT COALESCE(title, '') as title, COALESCE(invite_code, '') as invite_code FROM conversations WHERE id = ?",
    conversationId
  );

  let isMember = false;
  if (user) {
    const m = await db.get(
      "SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ?",
      conversationId,
      user.id
    );
    isMember = Boolean(m);
  }

  return NextResponse.json({
    ...payload,
    group_title: conv?.title || "a Elsku group",
    join_code: conv?.invite_code || "",
    conversation_id: conversationId,
    signed_in: Boolean(user),
    is_member: isMember,
  });
}
