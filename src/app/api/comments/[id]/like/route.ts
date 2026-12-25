import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { canViewCirclePost } from "@/lib/circles";
import { renderableCommentClause } from "@/lib/commentThreads";

// POST /api/comments/[id]/like — toggle a like on a comment
export async function POST(_req: Request, context: { params: Promise<{ id: string }> }) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await context.params;
  const db = await getDb();

  const comment = await db.get<{
    id: string;
    post_id: string;
    circle_hidden_at: number;
    community_id: string | null;
    community_visibility: string;
  }>(
    `SELECT c.id, c.post_id, COALESCE(c.circle_hidden_at, 0) as circle_hidden_at,
            p.community_id, COALESCE(p.community_visibility, 'public') as community_visibility
     FROM comments c JOIN posts p ON p.id = c.post_id WHERE c.id = ? AND ${renderableCommentClause("c")}`,
    id
  );
  if (!comment || Number(comment.circle_hidden_at) > 0 || !(await canViewCirclePost(db, comment.community_id, comment.community_visibility, me.id, comment.post_id))) {
    return NextResponse.json({ error: "Comment not found" }, { status: 404 });
  }

  const existing = await db.get(
    "SELECT 1 FROM comment_likes WHERE comment_id = ? AND user_id = ?",
    id,
    me.id
  );

  if (existing) {
    await db.run("DELETE FROM comment_likes WHERE comment_id = ? AND user_id = ?", id, me.id);
  } else {
    await db.run(
      "INSERT INTO comment_likes (comment_id, user_id, created_at) VALUES (?, ?, ?)",
      id,
      me.id,
      Date.now()
    );
  }

  const count = await db.get<{ c: number }>(
    "SELECT COUNT(*) as c FROM comment_likes WHERE comment_id = ?",
    id
  );

  return NextResponse.json({ liked: !existing, like_count: Number(count?.c || 0) });
}
