import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

export async function POST(
  _req: Request,
  context: { params: Promise<{ id: string; messageId: string }> }
) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id, messageId } = await context.params;
  const db = await getDb();

  const isMember = await db.get(
    "SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ?",
    id,
    user.id
  );
  if (!isMember) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const msg = await db.get<{
    id: string;
    sender_id: string;
    media_url: string;
    media_mime: string;
    view_once: number;
    view_once_opened_at: number;
    deleted_for_everyone: number;
  }>(
    `SELECT id, sender_id, media_url, media_mime,
            COALESCE(view_once, 0) as view_once,
            COALESCE(view_once_opened_at, 0) as view_once_opened_at,
            COALESCE(deleted_for_everyone, 0) as deleted_for_everyone
     FROM messages
     WHERE id = ? AND conversation_id = ?`,
    messageId,
    id
  );

  if (!msg || Number(msg.deleted_for_everyone) === 1) {
    return NextResponse.json({ error: "Message not found" }, { status: 404 });
  }
  if (Number(msg.view_once) !== 1) {
    return NextResponse.json({ error: "Not a view-once message" }, { status: 400 });
  }
  if (msg.sender_id === user.id) {
    return NextResponse.json({ error: "You cannot open your own view-once media" }, { status: 403 });
  }
  if (Number(msg.view_once_opened_at) > 0) {
    return NextResponse.json({ error: "Already opened", opened: true }, { status: 410 });
  }

  const now = Date.now();
  const res = await db.run(
    `UPDATE messages
     SET view_once_opened_at = ?, view_once_opened_by = ?, updated_at = ?
     WHERE id = ? AND conversation_id = ? AND COALESCE(view_once_opened_at, 0) = 0`,
    now,
    user.id,
    now,
    messageId,
    id
  );

  if (!Number(res?.changes || 0)) {
    return NextResponse.json({ error: "Already opened", opened: true }, { status: 410 });
  }

  return NextResponse.json({
    ok: true,
    media_url: msg.media_url,
    media_mime: msg.media_mime,
    opened_at: now,
  });
}
