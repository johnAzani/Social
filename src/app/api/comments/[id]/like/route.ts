import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

// POST /api/comments/[id]/like — toggle a like on a comment
export async function POST(_req: Request, context: { params: Promise<{ id: string }> }) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await context.params;
  const db = await getDb();

  const comment = await db.get<{ id: string }>("SELECT id FROM comments WHERE id = ?", id);
  if (!comment) return NextResponse.json({ error: "Comment not found" }, { status: 404 });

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
