import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ notifications: [], unread_count: 0 });

  const db = await getDb();
  // `request_status` is selected explicitly rather than through `n.*` so an older
  // database (one that has not run the additive migration yet) still answers instead of
  // throwing: `COALESCE` on a column that exists is free, and a 500 on the Activity tab
  // would be far worse than the buttons simply not appearing.
  const notifications = await db.all(
    `SELECT n.id, n.user_id, n.actor_id, n.type, n.entity_id, n.message, n.is_read, n.created_at,
            COALESCE(n.request_status, '') as request_status,
            u.username as actor_username, u.display_name as actor_name, u.avatar_url as actor_avatar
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
