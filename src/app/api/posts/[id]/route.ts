import { NextResponse } from "next/server";
import { deleteUnreferencedMedia, mediaIdsFromUrls } from "@/lib/media-cleanup";
import { renderableCommentClause } from "@/lib/commentThreads";
import { getDb } from "@/lib/db";
import { getCurrentUser, logAudit } from "@/lib/auth";
import { can, effectivePermissions } from "@/lib/staff";
import { MAX_CONTENT_CHARS, tooLongError } from "@/lib/content-limits";
import { canAdminCircle, canViewCirclePost, getCircleSnapshot } from "@/lib/circles";

/**
 * One post, in the same shape the feed returns, for deep links: a push or a
 * copied `/?post=<id>` link must be able to open the thread for a post the
 * client has never loaded. Privacy mirrors the feed exactly — a private
 * author's post 404s for viewers who may not see it, rather than leaking.
 */
export async function GET(_req: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await context.params;
  const db = await getDb();
  const row = await db.get<Record<string, unknown>>(
    `SELECT p.*, u.username as author_username, u.display_name as author_name,
            u.avatar_url as author_avatar, COALESCE(u.is_verified, 0) as author_verified,
            c.name as community_name, c.slug as community_slug, c.avatar_url as community_avatar,
            c.owner_id as community_owner_id, COALESCE(c.archived_at, 0) as community_archived_at,
            c.join_policy as community_join_policy,
            (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id) as like_count,
            (SELECT COUNT(*) FROM comments cm WHERE cm.post_id = p.id AND ${renderableCommentClause("cm")}) as comment_count,
            (SELECT COUNT(*) FROM reposts r WHERE r.post_id = p.id) as repost_count
     FROM posts p
     JOIN users u ON u.id = p.author_id
     LEFT JOIN communities c ON c.id = p.community_id
     WHERE p.id = ? AND u.is_suspended = 0
       AND (
         COALESCE(u.is_private, 0) = 0
         OR p.author_id = ?
         OR p.author_id IN (SELECT following_id FROM follows WHERE follower_id = ?)
       )
       AND (COALESCE(p.flagged_at, 0) = 0 OR p.author_id = ?)`,
    id,
    user.id,
    user.id,
    // A flagged post answers only to its author, who is the one person being
    // asked to do something about it. Everybody else gets the same 404 as a
    // post that never existed — which is the honest answer, since for them it
    // has stopped being part of the app.
    user.id
  );
  if (!row || !(await canViewCirclePost(db, String(row.community_id || "") || null, row.community_visibility, user.id, id))) {
    return NextResponse.json({ error: "Post not found" }, { status: 404 });
  }

  const [liked, reposted, bookmarked] = await Promise.all([
    db.get("SELECT 1 as x FROM likes WHERE user_id = ? AND post_id = ?", user.id, id),
    db.get("SELECT 1 as x FROM reposts WHERE user_id = ? AND post_id = ?", user.id, id),
    db.get("SELECT 1 as x FROM bookmarks WHERE user_id = ? AND post_id = ?", user.id, id),
  ]);
  return NextResponse.json({
    post: {
      ...row,
      liked: Boolean(liked),
      reposted: Boolean(reposted),
      bookmarked: Boolean(bookmarked),
      tip_amount_cents: Number(row.tip_amount_cents || 0),
      is_pinned: Number(row.is_pinned || 0),
      pinned_at: Number(row.pinned_at || 0),
      can_pin: Boolean(
        row.community_id && String(row.community_owner_id || "") === user.id && !(Number(row.community_archived_at || 0) > 0)
      ),
      can_interact: Boolean(
        !row.community_id || (await getCircleSnapshot(db, String(row.community_id), user.id))?.is_member
      ),
      poll: null,
      is_following_author: Boolean(
        await db.get(
          "SELECT 1 as x FROM follows WHERE follower_id = ? AND following_id = ?",
          user.id,
          String(row.author_id || "")
        )
      ),
    },
  });
}

export async function DELETE(_req: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await context.params;
  const db = await getDb();
  const post = await db.get<{ id: string; author_id: string; media_url: string | null; community_id: string | null }>(
    "SELECT id, author_id, media_url, community_id FROM posts WHERE id = ?",
    id
  );

  if (!post) return NextResponse.json({ error: "Post not found" }, { status: 404 });
  const circleRole = post.community_id ? (await getCircleSnapshot(db, post.community_id, user.id))?.role : null;
  // Circle moderators can remove content from the Circle they moderate; global
  // Trust & Safety staff keep their existing capability across the platform.
  if (post.author_id !== user.id && !canAdminCircle(circleRole) && circleRole !== "moderator" && !can(await effectivePermissions(user), "reports.act")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  // Slides cascade by foreign key where the engine enforces it; deleting them
  // explicitly as well means a carousel never outlives its post on any
  // SQLite configuration, and the sweep has nothing of theirs to find.
  await db.run("DELETE FROM post_media WHERE post_id = ?", id);
  await db.run("DELETE FROM posts WHERE id = ?", id);
  await logAudit(user.id, "post.delete", "post", id);
  // The upload goes with the post — unless something else still references it,
  // which only the row-less world after this delete can answer honestly.
  await deleteUnreferencedMedia(mediaIdsFromUrls([post.media_url]));
  return NextResponse.json({ ok: true });
}

export async function PATCH(req: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await context.params;
  const body = await req.json().catch(() => ({}));
  const content = String(body.content || "").trim();
  if (content.length > MAX_CONTENT_CHARS) {
    return NextResponse.json({ error: tooLongError(content.length) }, { status: 400 });
  }
  if (!content) return NextResponse.json({ error: "Post content cannot be empty." }, { status: 400 });

  const db = await getDb();
  const post = await db.get<{ id: string; author_id: string; community_id: string | null; community_visibility: string }>(
    "SELECT id, author_id, community_id, COALESCE(community_visibility, 'public') as community_visibility FROM posts WHERE id = ?",
    id
  );
  if (!post || !(await canViewCirclePost(db, post.community_id, post.community_visibility, user.id, id))) {
    return NextResponse.json({ error: "Post not found" }, { status: 404 });
  }
  if (post.author_id !== user.id) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  await db.run("UPDATE posts SET content = ? WHERE id = ?", content, id);
  await logAudit(user.id, "post.edit", "post", id);
  return NextResponse.json({ ok: true, content });
}
