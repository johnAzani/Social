import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ notifications: [], unread_count: 0 });

  const db = await getDb();
  const notifications = await db.all(
    `SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 50`,
    user.id
  );
  const unreadRow = await db.get<{ c: number }>(
    "SELECT COUNT(*) as c FROM notifications WHERE user_id = ? AND is_read = 0",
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
