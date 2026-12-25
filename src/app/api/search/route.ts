import { NextResponse } from "next/server";
import { getDb, SqlParam } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

export async function GET(req: Request) {
  // Search is a member surface: even an EMPTY query leaks a directory of
  // suggested users, the newest posts and the trending tags, so the gate sits
  // above every branch, not just the keyword one. The client shows a sign-in
  // wall instead of the search screen; this 401 is the actual enforcement —
  // the wall is only courtesy.
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Sign in to search Elsku." }, { status: 401 });
  }

  const url = new URL(req.url);
  const rawQ = String(url.searchParams.get("q") || "").trim();
  const cleanQ = rawQ.replace(/^[#@]+/, "").trim();
  const db = await getDb();
  const circleVisible = `AND COALESCE(p.circle_hidden_at, 0) = 0
    AND (p.community_id IS NULL OR EXISTS (
    SELECT 1 FROM communities c_search
    WHERE c_search.id = p.community_id AND COALESCE(c_search.archived_at, 0) = 0
      AND (
        COALESCE(c_search.visibility, CASE WHEN COALESCE(c_search.is_private, 0) = 1 THEN 'private' ELSE 'public' END) = 'public'
        OR c_search.owner_id = ?
        OR EXISTS (SELECT 1 FROM community_members cm_search WHERE cm_search.community_id = c_search.id AND cm_search.user_id = ?)
        OR (COALESCE(c_search.visibility, 'public') = 'hybrid' AND COALESCE(p.community_visibility, 'public') = 'public')
      )
  ))`;
  const circleViewerParams = [user.id, user.id];

  // A flagged post is out of the app for every audience, and search is an
  // audience: results, the "recent posts" shelf, and the trending-tag counts
  // that are derived from them all exclude it. There is deliberately no author
  // exception on this route — the one place the author sees a flagged post is
  // their own profile, which is where they are asked to act on it.
  const trendingTags = await db.all<{ tag: string; post_count: number }>(
    `SELECT h.tag, COUNT(DISTINCT ph.post_id) as post_count
     FROM hashtags h
     JOIN post_hashtags ph ON ph.hashtag_id = h.id
     JOIN posts p ON p.id = ph.post_id
     JOIN users u ON u.id = p.author_id
     WHERE u.is_suspended = 0 AND COALESCE(p.flagged_at, 0) = 0 ${circleVisible}
     GROUP BY h.id, h.tag
     ORDER BY post_count DESC
     LIMIT 12`,
    ...circleViewerParams
  );

  if (!cleanQ) {
    const suggestedUsers = await db.all(
      `SELECT id, username, display_name, bio, avatar_url, is_verified
       FROM users WHERE is_suspended = 0 ORDER BY created_at DESC LIMIT 8`
    );
    const recentPosts = await db.all(
      `SELECT p.id, p.content, p.post_type, p.created_at, u.username as author_username, u.display_name as author_name
       FROM posts p JOIN users u ON u.id = p.author_id
       WHERE u.is_suspended = 0 AND COALESCE(p.flagged_at, 0) = 0 ${circleVisible}
       ORDER BY p.created_at DESC LIMIT 10`,
      ...circleViewerParams
    );
    return NextResponse.json({
      users: suggestedUsers,
      posts: recentPosts,
      communities: [],
      hashtags: trendingTags,
    });
  }

  // Split query into individual words for true multi-word search engine matching
  const words = cleanQ
    .toLowerCase()
    .split(/\s+/)
    .map((w) => w.replace(/^[#@]+/, ""))
    .filter(Boolean)
    .slice(0, 5);

  const userConds = words.map(
    () => "(LOWER(username) LIKE ? OR LOWER(display_name) LIKE ? OR LOWER(bio) LIKE ? OR LOWER(location) LIKE ?)"
  );
  const userParams: SqlParam[] = [];
  for (const w of words) {
    const p = `%${w}%`;
    userParams.push(p, p, p, p);
  }
  const exactPrefix = `${words[0]}%`;

  const users = await db.all(
    `SELECT id, username, display_name, bio, avatar_url, is_verified
     FROM users
     WHERE is_suspended = 0 AND ${userConds.join(" AND ")}
     ORDER BY (CASE WHEN LOWER(username) LIKE ? OR LOWER(display_name) LIKE ? THEN 0 ELSE 1 END), is_verified DESC, created_at DESC
     LIMIT 20`,
    ...userParams,
    exactPrefix,
    exactPrefix
  );

  const postConds = words.map(
    () => "(LOWER(p.content) LIKE ? OR LOWER(u.username) LIKE ? OR LOWER(u.display_name) LIKE ?)"
  );
  const postParams: SqlParam[] = [];
  for (const w of words) {
    const p = `%${w}%`;
    postParams.push(p, p, p);
  }

  const posts = await db.all(
    `SELECT p.id, p.content, p.post_type, p.created_at,
            u.username as author_username, u.display_name as author_name,
            (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id) as like_count
     FROM posts p
     JOIN users u ON u.id = p.author_id
     WHERE u.is_suspended = 0 AND COALESCE(p.flagged_at, 0) = 0 ${circleVisible} AND ${postConds.join(" AND ")}
     ORDER BY like_count DESC, p.created_at DESC
     LIMIT 30`,
    ...circleViewerParams,
    ...postParams
  );

  const matchedTags = trendingTags.filter((t) =>
    words.some((w) => t.tag.toLowerCase().includes(w))
  );

  return NextResponse.json({
    users,
    posts,
    communities: [],
    hashtags: matchedTags.length > 0 ? matchedTags : trendingTags,
  });
}
