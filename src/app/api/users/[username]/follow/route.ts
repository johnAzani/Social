import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { createNotification, getCurrentUser } from "@/lib/auth";

export async function POST(_req: Request, context: { params: Promise<{ username: string }> }) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { username } = await context.params;
  const db = getDb();
  const target = db.prepare("SELECT id, username FROM users WHERE username = ?").get(username.toLowerCase()) as
    | { id: string; username: string }
    | undefined;

  if (!target) return NextResponse.json({ error: "User not found" }, { status: 404 });
  if (target.id === me.id) return NextResponse.json({ error: "You cannot follow yourself" }, { status: 400 });

  const existing = db
    .prepare("SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?")
    .get(me.id, target.id);

  if (existing) {
    db.prepare("DELETE FROM follows WHERE follower_id = ? AND following_id = ?").run(me.id, target.id);
    return NextResponse.json({ following: false });
  } else {
    db.prepare("INSERT INTO follows (follower_id, following_id, created_at) VALUES (?, ?, ?)").run(
      me.id,
      target.id,
      Date.now()
    );
    createNotification({
      userId: target.id,
      actorId: me.id,
      type: "follow",
      entityId: me.username,
      message: `${me.display_name} (@${me.username}) started following you`,
    });
    return NextResponse.json({ following: true });
  }
}
