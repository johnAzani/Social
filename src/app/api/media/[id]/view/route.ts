import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getDb, newId } from "@/lib/db";
import { canViewPost, getPostMediaAccess, type PostReadContext } from "@/lib/circles";
import { canViewStoryMedia } from "@/lib/story-media-access";
import { rateLimit } from "@/lib/rate-limit";

/**
 * A video seen is a video counted.
 *
 * The stage fires this once a clip has actually played two seconds in front of
 * a person — not an impression, not a scroll-past: playback, proved. The ledger
 * keeps one row per viewer per clip per day (signed-out phones share the empty
 * viewer id, so they count once a day too), and the counters on media_assets
 * and posts are incremented only when a new row lands, so the number the feed
 * wears is the number of people-days that watched, not a request counter a
 * retry can inflate.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!/^[A-Za-z0-9_-]+$/.test(id)) return NextResponse.json({ error: "Unknown media" }, { status: 404 });

  const user = await getCurrentUser();
  const limit = await rateLimit(`view:${user?.id || "anon"}:${id}`, 30, 3_600_000);
  if (!limit.allowed) {
    return NextResponse.json({ error: "Too many views claimed too fast" }, { status: 429 });
  }

  const body = (await req.json().catch(() => ({}))) as { post?: unknown };
  const postId = String(body.post || "").slice(0, 64);
  if (postId && !/^[A-Za-z0-9_-]+$/.test(postId)) {
    return NextResponse.json({ error: "Unknown media" }, { status: 404 });
  }

  const viewer = user?.id || "";
  const day = Math.floor(Date.now() / 86_400_000);
  const db = await getDb();
  const asset = await db.get<{ id: string; views: number }>(
    "SELECT id, COALESCE(views, 0) AS views FROM media_assets WHERE id = ?",
    id
  );
  if (!asset) return NextResponse.json({ error: "Unknown media" }, { status: 404 });

  const mediaUrl = `/api/media/${id}`;
  if (postId) {
    // A client may name the post whose card is playing this clip, but that is
    // attribution, not authority. The id must actually reference these bytes,
    // and the viewer must still be allowed to read that exact post.
    const post = await db.get<PostReadContext>(
      `SELECT p.id, p.author_id, p.community_id,
              COALESCE(p.community_visibility, 'public') as community_visibility,
              COALESCE(p.flagged_at, 0) as flagged_at,
              COALESCE(u.is_private, 0) as author_is_private,
              COALESCE(u.is_suspended, 0) as author_is_suspended
       FROM posts p JOIN users u ON u.id = p.author_id
       WHERE p.id = ? AND (
         p.media_url = ? OR EXISTS (
           SELECT 1 FROM post_media pm WHERE pm.post_id = p.id AND pm.media_url = ?
         )
       )`,
      postId,
      mediaUrl,
      mediaUrl
    );
    if (!post || !(await canViewPost(db, post, user?.id))) {
      return NextResponse.json({ error: "Unknown media" }, { status: 404 });
    }
  } else {
    // Profile/media viewers can count an asset without a post attribution, but
    // only if at least one referenced post or story is still readable. An
    // unreadable Circle/private post or a close-friends story is not a view.
    const access = await getPostMediaAccess(db, mediaUrl, user?.id);
    const hasStoryReference = Boolean(
      await db.get("SELECT 1 as x FROM stories WHERE media_url = ? LIMIT 1", mediaUrl)
    );
    const readableStory = hasStoryReference && await canViewStoryMedia(db, mediaUrl, user?.id);
    const readableProfileImage = Boolean(
      await db.get("SELECT 1 as x FROM users WHERE avatar_url = ? OR cover_url = ? LIMIT 1", mediaUrl, mediaUrl)
    );
    const readablePost = access.hasPostReference && access.allowed;
    if ((access.hasPostReference || hasStoryReference) && !(readablePost || readableStory || readableProfileImage)) {
      return NextResponse.json({ error: "Unknown media" }, { status: 404 });
    }
  }

  const seen = await db.get<{ id: string }>(
    "SELECT id FROM media_views WHERE media_id = ? AND viewer_id = ? AND day = ?",
    id,
    viewer,
    day
  );
  if (seen) {
    return NextResponse.json({ counted: false, views: Number(asset.views) || 0 });
  }
  await db.run(
    "INSERT INTO media_views (id, media_id, post_id, viewer_id, day, at) VALUES (?,?,?,?,?,?)",
    newId("view_"),
    id,
    postId,
    viewer,
    day,
    Date.now()
  );
  await db.run("UPDATE media_assets SET views = COALESCE(views, 0) + 1 WHERE id = ?", id);
  if (postId) {
    await db.run("UPDATE posts SET video_views = COALESCE(video_views, 0) + 1 WHERE id = ?", postId);
  }
  return NextResponse.json({ counted: true, views: (Number(asset.views) || 0) + 1 });
}
