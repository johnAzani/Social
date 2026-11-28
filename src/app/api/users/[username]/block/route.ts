import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

export async function POST(_req: Request, context: { params: Promise<{ username: string }> }) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { username } = await context.params;
  const db = getDb();
  const target = db.prepare("SELECT id FROM users WHERE username = ?").get(username.toLowerCase()) as
    | { id: string }
    | undefined;

  if (!target) return NextResponse.json({ error: "User not found" }, { status: 404 });
  if (target.id === me.id) return NextResponse.json({ error: "Cannot block yourself" }, { status: 400 });

  const existing = db
    .prepare("SELECT 1 FROM blocked_users WHERE blocker_id = ? AND blocked_id = ?")
    .get(me.id, target.id);

  if (existing) {
    db.prepare("DELETE FROM blocked_users WHERE blocker_id = ? AND blocked_id = ?").run(me.id, target.id);
    return NextResponse.json({ blocked: false });
  } else {
    db.prepare("INSERT INTO blocked_users (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)").run(
      me.id,
      target.id,
      Date.now()
    );
    // Also remove follow relationships both ways
    db.prepare("DELETE FROM follows WHERE (follower_id = ? AND following_id = ?) OR (follower_id = ? AND following_id = ?)").run(
      me.id,
      target.id,
      target.id,
      me.id
    );
    return NextResponse.json({ blocked: true });
  }
}
