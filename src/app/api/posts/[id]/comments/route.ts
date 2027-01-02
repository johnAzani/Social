import { NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";
import { createNotification, getCurrentUser } from "@/lib/auth";
import { logEvent } from "@/lib/analytics";
import { renderableCommentClause } from "@/lib/commentThreads";
import { canViewCirclePost, getCircleSnapshot } from "@/lib/circles";

export async function GET(_req: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const db = await getDb();
  const me = await getCurrentUser();

  // A flagged post is gone from the app for everyone but its author, and its
  // conversation goes with it: leaving the comments readable would leave a
  // window onto the very content the flag removed. The author keeps theirs —
  // they are still deciding what to do with the post.
  const post = await db.get<{
    flagged_at: number;
    author_id: string;
    community_id: string | null;
    community_visibility: string;
  }>(
    "SELECT COALESCE(flagged_at, 0) as flagged_at, author_id, community_id, COALESCE(community_visibility, 'public') as community_visibility FROM posts WHERE id = ?",
    id
  );
  if (!post || (Number(post.flagged_at) > 0 && post.author_id !== me?.id)) {
    return NextResponse.json({ error: "Post not found" }, { status: 404 });
  }
  if (!(await canViewCirclePost(db, post.community_id, post.community_visibility, me?.id, id))) {
    return NextResponse.json({ error: "Post not found" }, { status: 404 });
  }

  const comments = await db.all(
    `SELECT c.id, c.post_id, c.author_id, c.parent_id, c.content, c.created_at, c.client_id,
            COALESCE(c.edited_at, 0) as edited_at,
            u.username as author_username, u.display_name as author_name,
            u.avatar_url as author_avatar, u.is_verified as author_verified,
            (SELECT COUNT(*) FROM comment_likes cl WHERE cl.comment_id = c.id) as like_count,
            (SELECT COUNT(*) FROM comment_likes cl WHERE cl.comment_id = c.id AND cl.user_id = ?) as liked_by_me
     FROM comments c
     JOIN users u ON u.id = c.author_id
     WHERE c.post_id = ? AND ${renderableCommentClause("c")}
     ORDER BY c.created_at ASC`,
    me?.id || "",
    id
  );

  return NextResponse.json({ comments });
}

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await context.params;
  const body = await req.json();
  const content = String(body.content || "").trim().slice(0, 800);
  if (!content) return NextResponse.json({ error: "Comment cannot be empty" }, { status: 400 });

  const db = await getDb();
  const post = await db.get<{
    id: string;
    author_id: string;
    comments_disabled: number;
    flagged_at: number;
    community_id: string | null;
    community_visibility: string;
  }>(
    "SELECT id, author_id, comments_disabled, COALESCE(flagged_at, 0) as flagged_at, community_id, COALESCE(community_visibility, 'public') as community_visibility FROM posts WHERE id = ?",
    id
  );
  if (!post) return NextResponse.json({ error: "Post not found" }, { status: 404 });
  if (!(await canViewCirclePost(db, post.community_id, post.community_visibility, user.id, id))) {
    return NextResponse.json({ error: "Post not found" }, { status: 404 });
  }
  // Nobody can join a conversation the audience can no longer see — not even
  // the author, whose post is now theirs to delete rather than to grow.
  if (Number(post.flagged_at) > 0) {
    return NextResponse.json({ error: "Post not found" }, { status: 404 });
  }
  // Reading a Circle is open to everyone; commenting in it is members-only
  // (2027-01-01). The sheet surfaces this message verbatim on submit.
  if (post.community_id) {
    const snapshot = await getCircleSnapshot(db, post.community_id, user.id);
    if (!snapshot?.is_member) {
      return NextResponse.json(
        { error: "Only Circle members can comment on its posts. Join the Circle to join the conversation." },
        { status: 403 }
      );
    }
  }
  if (post.comments_disabled) return NextResponse.json({ error: "Comments are disabled on this post" }, { status: 403 });

  // Only allow replying to a comment that belongs to this post
  let parentId: string | null = null;
  if (body.parent_id) {
    const parent = await db.get<{ id: string }>(
      `SELECT c.id FROM comments c WHERE c.id = ? AND c.post_id = ? AND ${renderableCommentClause("c")}`,
      String(body.parent_id),
      id
    );
    parentId = parent ? parent.id : null;
  }

  // Idempotent retry (2027-01-02 audit): the sheet attaches a stable
  // client_id per draft, so a resend after a lost response returns the
  // original comment instead of posting it twice — the same contract posts
  // and chat messages already have. Scoped to the author by the partial
  // unique index; no key, no dedupe. All gates above still apply to a replay.
  const clientId = String(body.client_id || "").trim().slice(0, 64);
  if (clientId) {
    const existing = await db.get<{ id: string }>(
      "SELECT id FROM comments WHERE author_id = ? AND client_id = ?",
      user.id,
      clientId
    );
    if (existing) {
      const comment = await db.get(
        `SELECT c.id, c.post_id, c.author_id, c.parent_id, c.content, c.created_at, c.client_id,
                COALESCE(c.edited_at, 0) as edited_at,
                u.username as author_username, u.display_name as author_name,
                u.avatar_url as author_avatar, u.is_verified as author_verified,
                (SELECT COUNT(*) FROM comment_likes cl WHERE cl.comment_id = c.id) as like_count,
                (SELECT COUNT(*) FROM comment_likes cl WHERE cl.comment_id = c.id AND cl.user_id = ?) as liked_by_me
         FROM comments c JOIN users u ON u.id = c.author_id WHERE c.id = ?`,
        user.id,
        existing.id
      );
      return NextResponse.json({ comment }, { status: 201 });
    }
  }

  const cid = newId("cmt");
  const now = Date.now();
  await db.run(
    `INSERT INTO comments (id, post_id, author_id, parent_id, content, client_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    cid,
    id,
    user.id,
    parentId,
    content,
    clientId,
    now
  );

  if (parentId) {
    const parentAuthor = await db.get<{ author_id: string }>("SELECT author_id FROM comments WHERE id = ?", parentId);
    if (parentAuthor && parentAuthor.author_id !== user.id) {
      await createNotification({
        userId: parentAuthor.author_id,
        actorId: user.id,
        type: "comment",
        entityId: id,
        message: `${user.display_name} replied to your comment: "${content.slice(0, 60)}"`,
      });
    }
  }
  if (post.author_id !== user.id) {
    await createNotification({
      userId: post.author_id,
      actorId: user.id,
      type: "comment",
      entityId: id,
      message: `${user.display_name} commented: "${content.slice(0, 60)}"`,
    });
  }

  // Funnel marker: a comment is a real action, recorded where the row is written.
  void logEvent(user.id, "comment_created");

  const comment = await db.get(
    `SELECT c.id, c.post_id, c.author_id, c.parent_id, c.content, c.created_at, c.client_id,
            COALESCE(c.edited_at, 0) as edited_at,
            u.username as author_username, u.display_name as author_name,
            u.avatar_url as author_avatar, u.is_verified as author_verified,
            0 as like_count, 0 as liked_by_me
     FROM comments c JOIN users u ON u.id = c.author_id WHERE c.id = ?`,
    cid
  );

  return NextResponse.json({ comment }, { status: 201 });
}
