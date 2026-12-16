import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getDb, newId } from "@/lib/db";

// "See less like this." One tap writes a single row; the For You score
// generalises it into an author-level and a hashtag-level penalty, and the
// post itself is filtered out of this reader's feed entirely. Negative
// signal is the half of personalisation that keeps it honest: without an
// explicit "less of this", a ranking engine can only guess at dislike.
export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = (await req.json().catch(() => ({}))) as { post_id?: string };
  const postId = String(body.post_id || "").trim();
  if (!postId) return NextResponse.json({ error: "post_id required" }, { status: 400 });

  const db = await getDb();
  const post = await db.get<{ id: string }>("SELECT id FROM posts WHERE id = ?", postId);
  if (!post) return NextResponse.json({ error: "Post not found" }, { status: 404 });

  await db.run(
    "INSERT OR IGNORE INTO feed_feedback (id, user_id, post_id, created_at) VALUES (?, ?, ?, ?)",
    newId("fbk"),
    user.id,
    postId,
    Date.now()
  );
  return NextResponse.json({ ok: true }, { status: 201 });
}
