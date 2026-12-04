import { NextResponse } from "next/server";
import { getDb, SqlParam } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { computeFeedScore } from "@/lib/ranking";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const tab = url.searchParams.get("tab") || "foryou";
  const range = url.searchParams.get("range") || "week"; // today | week | month | all
  const countryParam = (url.searchParams.get("country") || "auto").toUpperCase();
  const detectedCountry = (req.headers.get("cf-ipcountry") || "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 2);
  const authorUsername = url.searchParams.get("username") || "";
  const communityId = url.searchParams.get("communityId") || "";
  const hashtag = url.searchParams.get("hashtag") || "";
  const limit = Math.min(50, Math.max(5, Number(url.searchParams.get("limit") || 25)));

  const me = await getCurrentUser();
  const db = await getDb();

  let where = "u.is_suspended = 0";
  const params: SqlParam[] = [];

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
  if (tab === "trending" && range !== "all") {
    const now = Date.now();
    const cutoff =
      range === "today"
        ? now - 24 * 60 * 60 * 1000
        : range === "week"
        ? now - 7 * 24 * 60 * 60 * 1000
        : now - 30 * 24 * 60 * 60 * 1000;
    where += " AND p.created_at >= ?";
    params.push(cutoff);
  }

  // Backfill current signed-in user's real country if missing
  if (me && detectedCountry) {
    await db.run(
      "UPDATE users SET country_code = ? WHERE id = ? AND (country_code = '' OR country_code IS NULL)",
      detectedCountry,
      me.id
    );
    await db.run(
      "UPDATE posts SET country_code = ? WHERE author_id = ? AND (country_code = '' OR country_code IS NULL)",
      detectedCountry,
      me.id
    );
  }

  // Dynamically discover ONLY countries that actually have real posts on Kora
  let availableCountries: string[] = [];
  let activeCountry = countryParam === "AUTO" ? detectedCountry || "GLOBAL" : countryParam;
  if (tab === "trending") {
    const cRows = await db.all<{ code: string }>(
      `SELECT DISTINCT COALESCE(NULLIF(p.country_code, ''), NULLIF(u.country_code, '')) as code
       FROM posts p
       JOIN users u ON u.id = p.author_id
       WHERE u.is_suspended = 0 AND COALESCE(NULLIF(p.country_code, ''), NULLIF(u.country_code, '')) IS NOT NULL`
    );
    availableCountries = cRows.map((r) => String(r.code).toUpperCase()).filter((c) => c.length === 2);
    if (activeCountry !== "GLOBAL" && !availableCountries.includes(activeCountry)) {
      activeCountry = "GLOBAL";
    }
    if (activeCountry !== "GLOBAL") {
      where += " AND COALESCE(NULLIF(p.country_code, ''), NULLIF(u.country_code, '')) = ?";
      params.push(activeCountry);
    }
  }

  const rows = await db.all<Record<string, unknown>>(
    `SELECT p.*, u.username as author_username, u.display_name as author_name,
            u.avatar_url as author_avatar, u.is_verified as author_verified,
            u.location as author_location,
            c.name as community_name, c.slug as community_slug,
            (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id) as like_count,
            (SELECT COUNT(*) FROM comments cm WHERE cm.post_id = p.id) as comment_count,
            (SELECT cm.content FROM comments cm WHERE cm.post_id = p.id ORDER BY cm.created_at DESC LIMIT 1) as latest_comment,
            (SELECT u2.username FROM comments cm JOIN users u2 ON u2.id = cm.author_id
              WHERE cm.post_id = p.id ORDER BY cm.created_at DESC LIMIT 1) as latest_comment_username,
            (SELECT u2.display_name FROM comments cm JOIN users u2 ON u2.id = cm.author_id
              WHERE cm.post_id = p.id ORDER BY cm.created_at DESC LIMIT 1) as latest_comment_name,
            (SELECT COUNT(*) FROM reposts r WHERE r.post_id = p.id) as repost_count
     FROM posts p
     JOIN users u ON u.id = p.author_id
     LEFT JOIN communities c ON c.id = p.community_id
     WHERE ${where}
     ORDER BY p.created_at DESC
     LIMIT ?`,
    ...params,
    limit * 2
  );

  const followingSet = new Set<string>();
  const likedSet = new Set<string>();
  const repostedSet = new Set<string>();
  const bookmarkedSet = new Set<string>();

  if (me) {
    for (const r of await db.all<{ following_id: string }>("SELECT following_id FROM follows WHERE follower_id = ?", me.id)) {
      followingSet.add(r.following_id);
    }
    for (const r of await db.all<{ post_id: string }>("SELECT post_id FROM likes WHERE user_id = ?", me.id)) {
      likedSet.add(r.post_id);
    }
    for (const r of await db.all<{ post_id: string }>("SELECT post_id FROM reposts WHERE user_id = ?", me.id)) {
      repostedSet.add(r.post_id);
    }
    for (const r of await db.all<{ post_id: string }>("SELECT post_id FROM bookmarks WHERE user_id = ?", me.id)) {
      bookmarkedSet.add(r.post_id);
    }
  }

  const enriched = await Promise.all(
    rows.map(async (row) => {
      const postId = String(row.id);
      const authorId = String(row.author_id);
      let poll = null;

      if (row.post_type === "poll") {
        const pRow = await db.get<{ id: string; question: string; expires_at: number }>(
          "SELECT * FROM polls WHERE post_id = ?",
          postId
        );
        if (pRow) {
          const opts = await db.all<{ id: string; label: string; position: number; votes: number }>(
            `SELECT po.id, po.label, po.position,
                    (SELECT COUNT(*) FROM poll_votes pv WHERE pv.option_id = po.id) as votes
             FROM poll_options po WHERE po.poll_id = ? ORDER BY po.position ASC`,
            pRow.id
          );
          const myVote = me
            ? (await db.get<{ option_id: string }>("SELECT option_id FROM poll_votes WHERE poll_id = ? AND user_id = ?", pRow.id, me.id))
                ?.option_id || null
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

      const likerRows =
        Number(row.like_count || 0) > 0
          ? await db.all<{ display_name: string }>(
              `SELECT u.display_name FROM likes l JOIN users u ON u.id = l.user_id
               WHERE l.post_id = ? ORDER BY l.created_at DESC LIMIT 2`,
              postId
            )
          : [];

      return {
        ...row,
        liked: likedSet.has(postId),
        reposted: repostedSet.has(postId),
        bookmarked: bookmarkedSet.has(postId),
        recent_likers: likerRows.map((r) => r.display_name),
        is_following_author: Boolean(isFollowingAuthor),
        poll,
        _score: score,
      };
    })
  );

  if (tab === "foryou") {
    enriched.sort((a, b) => b._score - a._score);
  } else if (tab === "trending") {
    const COUNTRY_KEYWORDS: Record<string, string[]> = {
      NG: ["nigeria", "lagos", "abuja", "kano", "ibadan", "naija", "port harcourt"],
      GH: ["ghana", "accra", "kumasi"],
      KE: ["kenya", "nairobi", "mombasa"],
      ZA: ["south africa", "johannesburg", "cape town"],
      GB: ["uk", "london", "united kingdom", "manchester"],
      US: ["usa", "united states", "new york", "california", "texas"],
    };
    const keywords = activeCountry !== "GLOBAL" ? COUNTRY_KEYWORDS[activeCountry] || [] : [];
    const now = Date.now();
    const trendScore = (rec: Record<string, unknown>) => {
      const base =
        Number(rec.like_count || 0) * 1.5 +
        Number(rec.comment_count || 0) * 2.5 +
        Number(rec.repost_count || 0) * 3 +
        (Number(rec.boosted_until || 0) > now ? 50 : 0) +
        1;
      const hay = `${String(rec.author_location || "")} ${String(rec.content || "")}`.toLowerCase();
      const localBoost = keywords.length > 0 && keywords.some((k) => hay.includes(k)) ? 3 : 1;
      return base * localBoost;
    };
    enriched.sort((a, b) => trendScore(b as Record<string, unknown>) - trendScore(a as Record<string, unknown>));

    // Compute trending hashtags/topics directly from the exact filtered trending posts
    const topicMap = new Map<string, { tag: string; post_count: number; score: number }>();
    for (const item of enriched) {
      const rec = item as Record<string, unknown>;
      const content = String(rec.content || "");
      const tags = Array.from(new Set((content.match(/#[a-zA-Z0-9_]+/g) || []).map((t) => t.slice(1).toLowerCase())));
      const s = trendScore(rec);
      for (const tag of tags) {
        const cur = topicMap.get(tag) || { tag, post_count: 0, score: 0 };
        cur.post_count += 1;
        cur.score += s;
        topicMap.set(tag, cur);
      }
    }
    const trendingTopics = Array.from(topicMap.values())
      .sort((a, b) => b.score - a.score || b.post_count - a.post_count)
      .slice(0, 10);

    return NextResponse.json({
      posts: enriched.slice(0, limit),
      trendingTopics,
      meta: { detectedCountry, activeCountry, availableCountries, range },
    });
  }

  return NextResponse.json({
    posts: enriched.slice(0, limit),
    meta: { detectedCountry, activeCountry, range },
  });
}
