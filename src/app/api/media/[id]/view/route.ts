import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getDb, newId } from "@/lib/db";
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

  let postId = "";
  try {
    const body = (await req.json().catch(() => ({}))) as { post?: unknown };
    postId = String(body.post || "").slice(0, 64);
  } catch {
    /* a view without a post is still a view */
  }

  const viewer = user?.id || "";
  const day = Math.floor(Date.now() / 86_400_000);
  const db = await getDb();
  const asset = await db.get<{ id: string; views: number }>(
    "SELECT id, COALESCE(views, 0) AS views FROM media_assets WHERE id = ?",
    id
  );
  if (!asset) return NextResponse.json({ error: "Unknown media" }, { status: 404 });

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
