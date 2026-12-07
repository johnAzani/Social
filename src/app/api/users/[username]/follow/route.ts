import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { createNotification, getCurrentUser } from "@/lib/auth";
import { logEvent } from "@/lib/analytics";

export async function POST(_req: Request, context: { params: Promise<{ username: string }> }) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { username } = await context.params;
  const db = await getDb();
  const target = await db.get<{ id: string; username: string }>(
    "SELECT id, username FROM users WHERE username = ?",
    username.toLowerCase()
  );

  if (!target) return NextResponse.json({ error: "User not found" }, { status: 404 });
  if (target.id === me.id) return NextResponse.json({ error: "You cannot follow yourself" }, { status: 400 });

  const existing = await db.get("SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?", me.id, target.id);

  if (existing) {
    await db.run("DELETE FROM follows WHERE follower_id = ? AND following_id = ?", me.id, target.id);
    return NextResponse.json({ following: false });
  } else {
    await db.run("INSERT INTO follows (follower_id, following_id, created_at) VALUES (?, ?, ?)", me.id, target.id, Date.now());
    await createNotification({
      userId: target.id,
      actorId: me.id,
      type: "follow",
      entityId: me.username,
      message: `${me.display_name} (@${me.username}) started following you`,
    });
    // Funnel marker: "first follow" is the step right after signup.
    void logEvent(me.id, "follow_created");
    return NextResponse.json({ following: true });
  }
}
