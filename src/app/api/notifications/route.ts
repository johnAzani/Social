import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ notifications: [], unread_count: 0 });

  const db = await getDb();
  const notifications = await db.all(
    `SELECT n.*, u.username as actor_username, u.display_name as actor_name, u.avatar_url as actor_avatar
     FROM notifications n
     LEFT JOIN users u ON u.id = n.actor_id
     WHERE n.user_id = ? AND n.type != 'message'
     ORDER BY n.created_at DESC
     LIMIT 50`,
    user.id
  );
  const unreadRow = await db.get<{ c: number }>(
    "SELECT COUNT(*) as c FROM notifications WHERE user_id = ? AND type != 'message' AND is_read = 0",
    user.id
  );

  return NextResponse.json({ notifications, unread_count: Number(unreadRow?.c || 0) });
}

export async function PATCH() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const db = await getDb();
  await db.run("UPDATE notifications SET is_read = 1 WHERE user_id = ?", user.id);
  return NextResponse.json({ ok: true });
}
