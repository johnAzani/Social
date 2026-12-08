import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

export async function GET() {
  const user = await getCurrentUser();
  if (!user || user.role !== "admin") {
    return NextResponse.json({ error: "Admin access required" }, { status: 403 });
  }

  const db = await getDb();
  const conversations = await db.all<{
    id: string;
    is_group: number;
    title: string;
    updated_at: number;
    member_count: number;
    message_count: number;
    last_message: string | null;
    last_message_at: number | null;
    participants: string | null;
  }>(
    `SELECT c.id,
            COALESCE(c.is_group, 0) as is_group,
            COALESCE(c.title, '') as title,
            COALESCE(c.updated_at, c.created_at) as updated_at,
            (SELECT COUNT(*) FROM conversation_members cm WHERE cm.conversation_id = c.id) as member_count,
            (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) as message_count,
            (SELECT m.content FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) as last_message,
            (SELECT m.created_at FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) as last_message_at,
            (SELECT GROUP_CONCAT(u.display_name || ' (@' || u.username || ')', ', ')
             FROM conversation_members cm
             JOIN users u ON u.id = cm.user_id
             WHERE cm.conversation_id = c.id) as participants
     FROM conversations c
     ORDER BY COALESCE(last_message_at, c.updated_at, c.created_at) DESC
     LIMIT 200`
  );

  return NextResponse.json({ conversations });
}
