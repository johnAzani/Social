import { NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";
import { createNotification, getCurrentUser } from "@/lib/auth";

export async function GET(_req: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const db = getDb();
  const comments = db
    .prepare(
      `SELECT c.*, u.username as author_username, u.display_name as author_name,
              u.avatar_url as author_avatar, u.is_verified as author_verified
       FROM comments c
       JOIN users u ON u.id = c.author_id
       WHERE c.post_id = ?
       ORDER BY c.created_at ASC`
    )
    .all(id);

  return NextResponse.json({ comments });
}

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await context.params;
  const body = await req.json();
  const content = String(body.content || "").trim().slice(0, 800);
  if (!content) return NextResponse.json({ error: "Comment cannot be empty" }, { status: 400 });

  const db = getDb();
  const post = db.prepare("SELECT id, author_id, comments_disabled FROM posts WHERE id = ?").get(id) as
    | { id: string; author_id: string; comments_disabled: number }
    | undefined;
  if (!post) return NextResponse.json({ error: "Post not found" }, { status: 404 });
  if (post.comments_disabled) return NextResponse.json({ error: "Comments are disabled on this post" }, { status: 403 });

  const cid = newId("cmt");
  const now = Date.now();
  db.prepare(
    `INSERT INTO comments (id, post_id, author_id, parent_id, content, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(cid, id, user.id, body.parent_id || null, content, now);

  createNotification({
    userId: post.author_id,
    actorId: user.id,
    type: "comment",
    entityId: id,
    message: `${user.display_name} commented: "${content.slice(0, 60)}"`,
  });

  const comment = db
    .prepare(
      `SELECT c.*, u.username as author_username, u.display_name as author_name,
              u.avatar_url as author_avatar, u.is_verified as author_verified
       FROM comments c JOIN users u ON u.id = c.author_id WHERE c.id = ?`
    )
    .get(cid);

  return NextResponse.json({ comment }, { status: 201 });
}
