import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

export async function POST(_req: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ ok: true });

  const { id } = await context.params;
  const db = await getDb();

  // A view is only recordable on a status this member could actually see in
  // their feed — the same rule the feed applies: the author, or a follower
  // for an 'all' status, or a follower on the author's close-friends list
  // for a 'close' one. Without this the endpoint was a write-hole: anyone
  // with an id could stamp a view onto a status that never appeared for
  // them, and the author's "who viewed" list would name strangers.
  const story = await db.get<{ author_id: string; audience: string; expires_at: number }>(
    "SELECT author_id, audience, expires_at FROM stories WHERE id = ?",
    id
  );
  // Gone or expired: nothing to record, and an ok answer keeps this route
  // from becoming an existence oracle for unguessable-but-leaked ids.
  if (!story || story.expires_at <= Date.now()) return NextResponse.json({ ok: true });

  let allowed = story.author_id === user.id;
  if (!allowed) {
    const follows = await db.get(
      "SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?",
      user.id,
      story.author_id
    );
    if (follows) {
      allowed = story.audience === "all";
      if (!allowed) {
        const mate = await db.get(
          "SELECT 1 FROM close_friends WHERE user_id = ? AND friend_id = ?",
          story.author_id,
          user.id
        );
        allowed = Boolean(mate);
      }
    }
  }
  if (!allowed) {
    return NextResponse.json({ error: "This status is not shared with you" }, { status: 403 });
  }

  await db.run(
    `INSERT OR IGNORE INTO story_views (story_id, viewer_id, viewed_at) VALUES (?, ?, ?)`,
    id,
    user.id,
    Date.now()
  );

  return NextResponse.json({ ok: true });
}
