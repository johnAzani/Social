import { NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const db = getDb();
  const rows = db
    .prepare(
      `SELECT c.id, c.updated_at,
              other.id as peer_id, other.username as peer_username,
              other.display_name as peer_name, other.avatar_url as peer_avatar,
              (SELECT m.content FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) as last_message,
              (SELECT m.created_at FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) as last_message_at
       FROM conversations c
       JOIN conversation_members cm_me ON cm_me.conversation_id = c.id AND cm_me.user_id = ?
       JOIN conversation_members cm_other ON cm_other.conversation_id = c.id AND cm_other.user_id != ?
       JOIN users other ON other.id = cm_other.user_id
       ORDER BY c.updated_at DESC`
    )
    .all(user.id, user.id);

  return NextResponse.json({ conversations: rows });
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json();
  const targetUsername = String(body.username || "").trim().toLowerCase();
  const db = getDb();

  const target = db.prepare("SELECT id FROM users WHERE username = ? AND is_suspended = 0").get(targetUsername) as
    | { id: string }
    | undefined;
  if (!target) return NextResponse.json({ error: "User not found" }, { status: 404 });
  if (target.id === user.id) return NextResponse.json({ error: "Cannot message yourself" }, { status: 400 });

  // Check if blocked
  const blocked = db
    .prepare(
      "SELECT 1 FROM blocked_users WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)"
    )
    .get(user.id, target.id, target.id, user.id);
  if (blocked) return NextResponse.json({ error: "Messaging is unavailable with this user" }, { status: 403 });

  // Check existing 1-on-1 conversation
  const existing = db
    .prepare(
      `SELECT cm1.conversation_id as id
       FROM conversation_members cm1
       JOIN conversation_members cm2 ON cm1.conversation_id = cm2.conversation_id
       WHERE cm1.user_id = ? AND cm2.user_id = ?
       LIMIT 1`
    )
    .get(user.id, target.id) as { id: string } | undefined;

  if (existing) {
    return NextResponse.json({ id: existing.id });
  }

  const cid = newId("cnv");
  const now = Date.now();
  db.prepare("INSERT INTO conversations (id, created_at, updated_at) VALUES (?, ?, ?)").run(cid, now, now);
  db.prepare("INSERT INTO conversation_members (conversation_id, user_id, last_read_at) VALUES (?, ?, ?)").run(cid, user.id, now);
  db.prepare("INSERT INTO conversation_members (conversation_id, user_id, last_read_at) VALUES (?, ?, ?)").run(cid, target.id, 0);

  return NextResponse.json({ id: cid }, { status: 201 });
}
