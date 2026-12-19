import { renderableCommentClause } from "@/lib/commentThreads";
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getDb } from "@/lib/db";

// Creator insights: what happened to MY posts in the last N days. Everything
// here is an aggregate over tables that already exist — post_views (reach),
// likes/comments/reposts/bookmarks (engagement), follows joined against
// views (follows won: somebody saw the post and followed within a day). No
// new tracking, no sampling: the numbers reconcile with what the reader saw.
export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const url = new URL(req.url);
  const days = url.searchParams.get("days") === "30" ? 30 : 7;
  const since = Date.now() - days * 24 * 60 * 60 * 1000;

  const db = await getDb();
  const posts = await db.all<Record<string, unknown>>(
    `SELECT p.id, p.content, p.post_type, p.created_at,
            (SELECT COUNT(*) FROM post_views v WHERE v.post_id = p.id) as views,
            (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id) as likes,
            (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id AND ${renderableCommentClause("c")}) as comments,
            (SELECT COUNT(*) FROM reposts r WHERE r.post_id = p.id) as reposts,
            (SELECT COUNT(*) FROM bookmarks b WHERE b.post_id = p.id) as bookmarks,
            (SELECT COUNT(*) FROM follows f
              WHERE f.following_id = ?
                AND f.created_at >= p.created_at
                AND EXISTS (SELECT 1 FROM post_views v
                             WHERE v.post_id = p.id AND v.user_id = f.follower_id
                               AND v.first_seen_at <= f.created_at
                               AND f.created_at - v.first_seen_at <= 86400000)) as follows_won
     FROM posts p
     WHERE p.author_id = ? AND p.created_at >= ? AND COALESCE(p.flagged_at, 0) = 0
     ORDER BY views DESC, p.created_at DESC
     LIMIT 25`,
    user.id,
    user.id,
    since
  );

  type Totals = {
    views: number;
    likes: number;
    comments: number;
    reposts: number;
    bookmarks: number;
    follows_won: number;
  };
  // Explicit generic: the rows come back as Record<string, unknown>, so without
  // it the accumulator widens to unknown and every sum fails to typecheck.
  const totals = posts.reduce<Totals>(
    (acc, p) => ({
      views: acc.views + Number(p.views || 0),
      likes: acc.likes + Number(p.likes || 0),
      comments: acc.comments + Number(p.comments || 0),
      reposts: acc.reposts + Number(p.reposts || 0),
      bookmarks: acc.bookmarks + Number(p.bookmarks || 0),
      follows_won: acc.follows_won + Number(p.follows_won || 0),
    }),
    { views: 0, likes: 0, comments: 0, reposts: 0, bookmarks: 0, follows_won: 0 }
  );

  // The hour of day (UTC) when this creator's posts were actually seen most —
  // "post around 19:00" beats any generic advice card.
  const hourRow = await db.get<{ h: number | null; n: number }>(
    `SELECT CAST(strftime('%H', first_seen_at / 1000, 'unixepoch') AS INTEGER) as h, COUNT(*) as n
     FROM post_views
     WHERE post_id IN (SELECT id FROM posts WHERE author_id = ? AND created_at >= ? AND COALESCE(flagged_at, 0) = 0)
     GROUP BY h ORDER BY n DESC LIMIT 1`,
    user.id,
    since
  );

  return NextResponse.json({
    days,
    totals,
    best_hour: hourRow?.h ?? null,
    best_hour_views: Number(hourRow?.n || 0),
    posts: posts.map((p) => ({
      id: String(p.id),
      content: String(p.content || "").slice(0, 120),
      post_type: String(p.post_type || "text"),
      created_at: Number(p.created_at || 0),
      views: Number(p.views || 0),
      likes: Number(p.likes || 0),
      comments: Number(p.comments || 0),
      reposts: Number(p.reposts || 0),
      bookmarks: Number(p.bookmarks || 0),
      follows_won: Number(p.follows_won || 0),
    })),
  });
}
