import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

export async function GET(_req: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user || user.role !== "admin") {
    return NextResponse.json({ error: "Admin access required" }, { status: 403 });
  }

  const { id } = await context.params;
  const db = await getDb();

  const conversation = await db.get<{
    id: string;
    is_group: number;
    title: string;
    description: string;
    created_at: number;
  }>(
    `SELECT id, COALESCE(is_group, 0) as is_group, COALESCE(title, '') as title,
            COALESCE(description, '') as description, created_at
     FROM conversations WHERE id = ?`,
    id
  );
  if (!conversation) {
    return NextResponse.json({ error: "Conversation not found" }, { status: 404 });
  }

  const members = await db.all<{
    id: string;
    username: string;
    display_name: string;
    avatar_url: string;
    is_admin: number;
  }>(
    `SELECT u.id, u.username, u.display_name, COALESCE(u.avatar_url, '') as avatar_url,
            COALESCE(cm.is_admin, 0) as is_admin
     FROM conversation_members cm
     JOIN users u ON u.id = cm.user_id
     WHERE cm.conversation_id = ?
     ORDER BY COALESCE(cm.is_admin, 0) DESC, u.display_name ASC`,
    id
  );

  // Strictly read-only: never updates last_read_at, never inserts into conversation_members,
  // and never marks view-once media as opened.
  const messages = await db.all(
    `SELECT m.*, u.username as sender_username, u.display_name as sender_name,
            COALESCE(u.avatar_url, '') as sender_avatar,
            rm.content as reply_to_content, ru.display_name as reply_to_sender
     FROM messages m
     JOIN users u ON u.id = m.sender_id
     LEFT JOIN messages rm ON rm.id = m.reply_to_id
     LEFT JOIN users ru ON ru.id = rm.sender_id
     WHERE m.conversation_id = ?
     ORDER BY m.created_at ASC
     LIMIT 200`,
    id
  );

  return NextResponse.json({ conversation, members, messages });
}
