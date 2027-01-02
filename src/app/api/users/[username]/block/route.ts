import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { syncFollowerCount, syncFollowingCount } from "@/lib/followerCount";

export async function POST(_req: Request, context: { params: Promise<{ username: string }> }) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { username } = await context.params;
  const db = await getDb();
  const target = await db.get<{ id: string }>("SELECT id FROM users WHERE username = ?", username.toLowerCase());

  if (!target) return NextResponse.json({ error: "User not found" }, { status: 404 });
  if (target.id === me.id) return NextResponse.json({ error: "Cannot block yourself" }, { status: 400 });

  const existing = await db.get("SELECT 1 FROM blocked_users WHERE blocker_id = ? AND blocked_id = ?", me.id, target.id);

  if (existing) {
    await db.run("DELETE FROM blocked_users WHERE blocker_id = ? AND blocked_id = ?", me.id, target.id);
    return NextResponse.json({ blocked: false });
  } else {
    await db.run("INSERT INTO blocked_users (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)", me.id, target.id, Date.now());
    await db.run(
      "DELETE FROM follows WHERE (follower_id = ? AND following_id = ?) OR (follower_id = ? AND following_id = ?)",
      me.id,
      target.id,
      target.id,
      me.id
    );
    // Blocking severed follows in both directions — both counts move.
    await syncFollowerCount(db, target.id);
    await syncFollowerCount(db, me.id);
    await syncFollowingCount(db, me.id);
    await syncFollowingCount(db, target.id);
    return NextResponse.json({ blocked: true });
  }
}
