import { NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";
import { createNotification, getCurrentUser } from "@/lib/auth";

export async function GET(_req: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await context.params;
  const db = getDb();
  const isMember = db
    .prepare("SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ?")
    .get(id, user.id);
  if (!isMember) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  db.prepare("UPDATE conversation_members SET last_read_at = ? WHERE conversation_id = ? AND user_id = ?").run(
    Date.now(),
    id,
    user.id
  );

  const messages = db
    .prepare(
      `SELECT m.*, u.username as sender_username, u.display_name as sender_name
       FROM messages m
       JOIN users u ON u.id = m.sender_id
       WHERE m.conversation_id = ?
       ORDER BY m.created_at ASC
       LIMIT 100`
    )
    .all(id);

  return NextResponse.json({ messages });
}

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await context.params;
  const db = getDb();
  const isMember = db
    .prepare("SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ?")
    .get(id, user.id);
  if (!isMember) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const body = await req.json();
  const content = String(body.content || "").trim().slice(0, 2000);
  const mediaUrl = String(body.media_url || "").trim().slice(0, 300);
  const mediaMime = String(body.media_mime || "").trim().slice(0, 80);

  if (!content && !mediaUrl) return NextResponse.json({ error: "Message cannot be empty" }, { status: 400 });

  const mid = newId("msg");
  const now = Date.now();
  db.prepare(
    `INSERT INTO messages (id, conversation_id, sender_id, content, media_url, media_mime, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(mid, id, user.id, content, mediaUrl, mediaMime, now);

  db.prepare("UPDATE conversations SET updated_at = ? WHERE id = ?").run(now, id);

  const peer = db
    .prepare("SELECT user_id FROM conversation_members WHERE conversation_id = ? AND user_id != ? LIMIT 1")
    .get(id, user.id) as { user_id: string } | undefined;

  if (peer) {
    createNotification({
      userId: peer.user_id,
      actorId: user.id,
      type: "message",
      entityId: id,
      message: `${user.display_name} sent you a message`,
    });
  }

  const msg = db
    .prepare(
      `SELECT m.*, u.username as sender_username, u.display_name as sender_name
       FROM messages m JOIN users u ON u.id = m.sender_id WHERE m.id = ?`
    )
    .get(mid);

  return NextResponse.json({ message: msg }, { status: 201 });
}
