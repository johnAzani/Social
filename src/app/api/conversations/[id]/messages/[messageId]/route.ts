import { NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { MAX_CONTENT_CHARS, tooLongError } from "@/lib/content-limits";

/** WhatsApp lets senders edit a message for ~15 minutes after sending. */
const EDIT_WINDOW_MS = 15 * 60 * 1000;

// PATCH /api/conversations/[id]/messages/[messageId] — edit your own message.
//
// Edits are audited: every change appends a `message_edits` row (before → after)
// so the Admin & Safety console can show what a message was edited *from*, not
// just what it says now. Regular chat participants only ever see the current
// content plus WhatsApp's small "edited" label.
export async function PATCH(
  req: Request,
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
    content: string;
    created_at: number;
    is_deleted: number;
    deleted_for_everyone: number;
    is_system: number;
    edited_at: number;
  }>(
    `SELECT id, sender_id, content, created_at,
            COALESCE(is_deleted, 0) as is_deleted,
            COALESCE(deleted_for_everyone, 0) as deleted_for_everyone,
            COALESCE(is_system, 0) as is_system,
            COALESCE(edited_at, 0) as edited_at
     FROM messages WHERE id = ? AND conversation_id = ?`,
    messageId,
    id
  );
  if (!msg) return NextResponse.json({ error: "Message not found" }, { status: 404 });
  if (msg.sender_id !== user.id) {
    return NextResponse.json({ error: "You can only edit your own messages" }, { status: 403 });
  }
  if (Number(msg.is_system) === 1) {
    return NextResponse.json({ error: "System messages can't be edited" }, { status: 400 });
  }
  if (Number(msg.is_deleted) === 1 || Number(msg.deleted_for_everyone) === 1) {
    return NextResponse.json({ error: "Deleted messages can't be edited" }, { status: 400 });
  }
  if (Date.now() - Number(msg.created_at) > EDIT_WINDOW_MS) {
    return NextResponse.json(
      { error: "Messages can be edited for 15 minutes after sending" },
      { status: 400 }
    );
  }

  const body = await req.json().catch(() => ({}));
  const content = String(body?.content || "").trim();
  if (content.length > MAX_CONTENT_CHARS) {
    return NextResponse.json({ error: tooLongError(content.length) }, { status: 400 });
  }
  if (!content) return NextResponse.json({ error: "Message can't be empty" }, { status: 400 });
  if (content === msg.content) {
    return NextResponse.json({ ok: true, edited_at: Number(msg.edited_at || 0), content });
  }

  const now = Date.now();
  await db.run(
    `INSERT INTO message_edits (id, message_id, conversation_id, editor_id, content_before, content_after, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    newId("medit"),
    messageId,
    id,
    user.id,
    msg.content,
    content,
    now
  );
  await db.run("UPDATE messages SET content = ?, edited_at = ?, updated_at = ? WHERE id = ?", content, now, now, messageId);

  return NextResponse.json({ ok: true, edited_at: now, content });
}
