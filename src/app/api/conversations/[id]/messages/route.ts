import { NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";
import { createNotification, getCurrentUser } from "@/lib/auth";

export async function GET(_req: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await context.params;
  const db = await getDb();
  const isMember = await db.get("SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ?", id, user.id);
  if (!isMember) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  await db.run("UPDATE conversation_members SET last_read_at = ? WHERE conversation_id = ? AND user_id = ?", Date.now(), id, user.id);

  const messages = await db.all(
    `SELECT m.*, u.username as sender_username, u.display_name as sender_name
     FROM messages m
     JOIN users u ON u.id = m.sender_id
     WHERE m.conversation_id = ?
     ORDER BY m.created_at ASC
     LIMIT 100`,
    id
  );

  return NextResponse.json({ messages });
}

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await context.params;
  const db = await getDb();
  const isMember = await db.get("SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ?", id, user.id);
  if (!isMember) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const body = await req.json();
  const content = String(body.content || "").trim().slice(0, 2000);
  const mediaUrl = String(body.media_url || "").trim().slice(0, 300);
  const mediaMime = String(body.media_mime || "").trim().slice(0, 80);

  if (!content && !mediaUrl) return NextResponse.json({ error: "Message cannot be empty" }, { status: 400 });

  const mid = newId("msg");
  const now = Date.now();
  await db.run(
    `INSERT INTO messages (id, conversation_id, sender_id, content, media_url, media_mime, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    mid,
    id,
    user.id,
    content,
    mediaUrl,
    mediaMime,
    now
  );

  await db.run("UPDATE conversations SET updated_at = ? WHERE id = ?", now, id);

  const peer = await db.get<{ user_id: string }>(
    "SELECT user_id FROM conversation_members WHERE conversation_id = ? AND user_id != ? LIMIT 1",
    id,
    user.id
  );

  if (peer) {
    await createNotification({
      userId: peer.user_id,
      actorId: user.id,
      type: "message",
      entityId: id,
      message: `${user.display_name} sent you a message`,
    });
  }

  const msg = await db.get(
    `SELECT m.*, u.username as sender_username, u.display_name as sender_name
     FROM messages m JOIN users u ON u.id = m.sender_id WHERE m.id = ?`,
    mid
  );

  return NextResponse.json({ message: msg }, { status: 201 });
}
