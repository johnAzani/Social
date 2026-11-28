import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { computeFeedScore } from "@/lib/ranking";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const tab = url.searchParams.get("tab") || "foryou"; // foryou | following | trending | shorts | bookmarks
  const authorUsername = url.searchParams.get("username") || "";
  const communityId = url.searchParams.get("communityId") || "";
  const hashtag = url.searchParams.get("hashtag") || "";
  const limit = Math.min(50, Math.max(5, Number(url.searchParams.get("limit") || 25)));

  const me = await getCurrentUser();
  const db = getDb();

  let where = "u.is_suspended = 0";
  const params: (string | number)[] = [];

  if (me) {
    where += " AND p.author_id NOT IN (SELECT blocked_id FROM blocked_users WHERE blocker_id = ?)";
    params.push(me.id);
  }

  if (authorUsername) {
    where += " AND u.username = ?";
    params.push(authorUsername.toLowerCase());
  }
  if (communityId) {
    where += " AND p.community_id = ?";
    params.push(communityId);
  }
  if (hashtag) {
    where += ` AND p.id IN (
      SELECT ph.post_id FROM post_hashtags ph
      JOIN hashtags h ON h.id = ph.hashtag_id
      WHERE h.tag = ?
    )`;
    params.push(hashtag.toLowerCase().replace(/^#/, ""));
  }
  if (tab === "shorts") {
    where += " AND p.post_type IN ('short', 'video')";
  }
  if (tab === "following") {
    if (!me) return NextResponse.json({ posts: [] });
    where += " AND (p.author_id = ? OR p.author_id IN (SELECT following_id FROM follows WHERE follower_id = ?))";
    params.push(me.id, me.id);
  }
  if (tab === "bookmarks") {
    if (!me) return NextResponse.json({ posts: [] });
    where += " AND p.id IN (SELECT post_id FROM bookmarks WHERE user_id = ?)";
    params.push(me.id);
  }

  const rows = db
    .prepare(
      `SELECT p.*, u.username as author_username, u.display_name as author_name,
              u.avatar_url as author_avatar, u.is_verified as author_verified,
              c.name as community_name, c.slug as community_slug,
              (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id) as like_count,
              (SELECT COUNT(*) FROM comments cm WHERE cm.post_id = p.id) as comment_count,
              (SELECT COUNT(*) FROM reposts r WHERE r.post_id = p.id) as repost_count
       FROM posts p
       JOIN users u ON u.id = p.author_id
       LEFT JOIN communities c ON c.id = p.community_id
       WHERE ${where}
       ORDER BY p.created_at DESC
       LIMIT ?`
    )
    .all(...params, limit * 2) as Array<Record<string, unknown>>;

  const followingSet = new Set<string>();
  const likedSet = new Set<string>();
  const repostedSet = new Set<string>();
  const bookmarkedSet = new Set<string>();

  if (me) {
    for (const r of db.prepare("SELECT following_id FROM follows WHERE follower_id = ?").all(me.id) as { following_id: string }[]) {
      followingSet.add(r.following_id);
    }
    for (const r of db.prepare("SELECT post_id FROM likes WHERE user_id = ?").all(me.id) as { post_id: string }[]) {
      likedSet.add(r.post_id);
    }
    for (const r of db.prepare("SELECT post_id FROM reposts WHERE user_id = ?").all(me.id) as { post_id: string }[]) {
      repostedSet.add(r.post_id);
    }
    for (const r of db.prepare("SELECT post_id FROM bookmarks WHERE user_id = ?").all(me.id) as { post_id: string }[]) {
      bookmarkedSet.add(r.post_id);
    }
  }

  // Enrich with polls & user interaction state
  const enriched = rows.map((row) => {
    const postId = String(row.id);
    const authorId = String(row.author_id);
    let poll = null;

    if (row.post_type === "poll") {
      const pRow = db.prepare("SELECT * FROM polls WHERE post_id = ?").get(postId) as
        | { id: string; question: string; expires_at: number }
        | undefined;
      if (pRow) {
        const opts = db
          .prepare(
            `SELECT po.id, po.label, po.position,
                    (SELECT COUNT(*) FROM poll_votes pv WHERE pv.option_id = po.id) as votes
             FROM poll_options po WHERE po.poll_id = ? ORDER BY po.position ASC`
          )
          .all(pRow.id) as Array<{ id: string; label: string; position: number; votes: number }>;
        const myVote = me
          ? (db.prepare("SELECT option_id FROM poll_votes WHERE poll_id = ? AND user_id = ?").get(pRow.id, me.id) as
              | { option_id: string }
              | undefined)?.option_id || null
          : null;
        poll = {
          id: pRow.id,
          question: pRow.question,
          expires_at: pRow.expires_at,
          options: opts,
          my_vote: myVote,
          total_votes: opts.reduce((acc, o) => acc + Number(o.votes), 0),
        };
      }
    }

    const isFollowingAuthor = followingSet.has(authorId) ? 1 : 0;
    const score = computeFeedScore({
      created_at: Number(row.created_at),
      like_count: Number(row.like_count),
      comment_count: Number(row.comment_count),
      repost_count: Number(row.repost_count),
      is_following_author: isFollowingAuthor,
      post_type: String(row.post_type),
    });

    return {
      ...row,
      liked: likedSet.has(postId),
      reposted: repostedSet.has(postId),
      bookmarked: bookmarkedSet.has(postId),
      is_following_author: Boolean(isFollowingAuthor),
      poll,
      _score: score,
    };
  });

  if (tab === "foryou") {
    enriched.sort((a, b) => b._score - a._score);
  } else if (tab === "trending") {
    enriched.sort((a, b) => {
      const aRec = a as Record<string, unknown>;
      const bRec = b as Record<string, unknown>;
      return (
        Number(bRec.like_count) + Number(bRec.comment_count) * 2 + Number(bRec.repost_count) * 2 -
        (Number(aRec.like_count) + Number(aRec.comment_count) * 2 + Number(aRec.repost_count) * 2)
      );
    });
  }

  return NextResponse.json({ posts: enriched.slice(0, limit) });
}
