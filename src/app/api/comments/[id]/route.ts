import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { can, effectivePermissions } from "@/lib/staff";
import { canManageCircle, canViewCirclePost, getCircleSnapshot } from "@/lib/circles";
import { renderableCommentClause } from "@/lib/commentThreads";

type CommentRow = { id: string; post_id: string; author_id: string; content: string; circle_hidden_at?: number };

// PATCH /api/comments/[id] — edit my own comment
export async function PATCH(req: Request, context: { params: Promise<{ id: string }> }) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await context.params;
  const body = await req.json().catch(() => ({}));
  const content = String(body.content || "").trim().slice(0, 800);
  if (!content) return NextResponse.json({ error: "Comment cannot be empty" }, { status: 400 });

  const db = await getDb();
  const comment = await db.get<CommentRow>(
    `SELECT c.* FROM comments c WHERE c.id = ? AND ${renderableCommentClause("c")}`,
    id
  );
  if (!comment) return NextResponse.json({ error: "Comment not found" }, { status: 404 });
  const parentPost = await db.get<{ community_id: string | null; community_visibility: string }>(
    "SELECT community_id, COALESCE(community_visibility, 'public') as community_visibility FROM posts WHERE id = ?",
    comment.post_id
  );
  if (!parentPost || !(await canViewCirclePost(db, parentPost.community_id, parentPost.community_visibility, me.id, comment.post_id))) {
    return NextResponse.json({ error: "Comment not found" }, { status: 404 });
  }
  if (comment.author_id !== me.id) {
    return NextResponse.json({ error: "You can only edit your own comment" }, { status: 403 });
  }

  await db.run("UPDATE comments SET content = ?, edited_at = ? WHERE id = ?", content, Date.now(), id);

  return NextResponse.json({
    comment: {
      id,
      post_id: comment.post_id,
      author_id: comment.author_id,
      content,
      edited_at: Date.now(),
    },
  });
}

// DELETE /api/comments/[id] — author of the comment, author of the post, or an admin
export async function DELETE(_req: Request, context: { params: Promise<{ id: string }> }) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await context.params;
  const db = await getDb();
  const comment = await db.get<CommentRow>("SELECT * FROM comments WHERE id = ?", id);
  if (!comment) return NextResponse.json({ error: "Comment not found" }, { status: 404 });

  const post = await db.get<{ author_id: string; community_id: string | null; community_visibility: string }>(
    "SELECT author_id, community_id, COALESCE(community_visibility, 'public') as community_visibility FROM posts WHERE id = ?",
    comment.post_id
  );
  let allowed = comment.author_id === me.id || post?.author_id === me.id;
  if (post?.community_id) {
    const role = (await getCircleSnapshot(db, post.community_id, me.id))?.role;
    if (canManageCircle(role)) allowed = true;
  }
  // Removing somebody else's comment is a Trust & Safety capability, not a role.
  if (!allowed) allowed = can(await effectivePermissions(me), "reports.act");
  if (!allowed) {
    return NextResponse.json({ error: "You can only delete your own comment" }, { status: 403 });
  }

  // Remove replies and likes together with the comment
  await db.run("DELETE FROM comment_likes WHERE comment_id IN (SELECT id FROM comments WHERE parent_id = ?)", id);
  await db.run("DELETE FROM comments WHERE parent_id = ?", id);
  await db.run("DELETE FROM comment_likes WHERE comment_id = ?", id);
  await db.run("DELETE FROM comments WHERE id = ?", id);

  return NextResponse.json({ ok: true, id });
}
