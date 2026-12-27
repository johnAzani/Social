import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getDb } from "@/lib/db";

/** Count unread, visible Circle posts in Circles the signed-in reader belongs to.
 * Membership time is the lower bound: joining a Circle should not badge its archive. */
export async function GET() {
  const user = await getCurrentUser();
  const headers = { "Cache-Control": "private, no-store" };
  if (!user) return NextResponse.json({ unread_count: 0 }, { headers });

  const db = await getDb();
  const row = await db.get<{ unread_count: number }>(
    `SELECT COUNT(*) as unread_count
     FROM posts p
     JOIN communities c ON c.id = p.community_id
     JOIN users author ON author.id = p.author_id
     LEFT JOIN community_members cm ON cm.community_id = c.id AND cm.user_id = ?
     WHERE (c.owner_id = ? OR cm.user_id = ?)
       AND p.created_at >= CASE
         WHEN c.owner_id = ? THEN COALESCE(cm.joined_at, c.created_at)
         ELSE COALESCE(cm.joined_at, 0)
       END
       AND COALESCE(c.archived_at, 0) = 0
       AND COALESCE(p.flagged_at, 0) = 0
       AND COALESCE(p.circle_hidden_at, 0) = 0
       AND COALESCE(author.is_suspended, 0) = 0
       AND (
         COALESCE(author.is_private, 0) = 0
         OR p.author_id = ?
         OR EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = ? AND f.following_id = p.author_id)
       )
       AND NOT EXISTS (
         SELECT 1 FROM blocked_users b WHERE b.blocker_id = ? AND b.blocked_id = p.author_id
       )
       AND NOT EXISTS (
         SELECT 1 FROM feed_feedback ff WHERE ff.user_id = ? AND ff.post_id = p.id
       )
       AND NOT EXISTS (
         SELECT 1 FROM post_views pv WHERE pv.post_id = p.id AND pv.user_id = ?
       )`,
    user.id,
    user.id,
    user.id,
    user.id,
    user.id,
    user.id,
    user.id,
    user.id,
    user.id
  );

  return NextResponse.json(
    { unread_count: Math.max(0, Number(row?.unread_count || 0)) },
    { headers }
  );
}
