import { NextResponse } from "next/server";
import { getDb, SqlParam } from "@/lib/db";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const rawQ = String(url.searchParams.get("q") || "").trim();
  const cleanQ = rawQ.replace(/^[#@]+/, "").trim();
  const db = await getDb();

  const trendingTags = await db.all<{ tag: string; post_count: number }>(
    `SELECT h.tag, COUNT(DISTINCT ph.post_id) as post_count
     FROM hashtags h
     JOIN post_hashtags ph ON ph.hashtag_id = h.id
     JOIN posts p ON p.id = ph.post_id
     JOIN users u ON u.id = p.author_id
     WHERE u.is_suspended = 0
     GROUP BY h.id, h.tag
     ORDER BY post_count DESC
     LIMIT 12`
  );

  if (!cleanQ) {
    const suggestedUsers = await db.all(
      `SELECT id, username, display_name, bio, avatar_url, is_verified
       FROM users WHERE is_suspended = 0 ORDER BY created_at DESC LIMIT 8`
    );
    const recentPosts = await db.all(
      `SELECT p.id, p.content, p.post_type, p.created_at, u.username as author_username, u.display_name as author_name
       FROM posts p JOIN users u ON u.id = p.author_id
       WHERE u.is_suspended = 0
       ORDER BY p.created_at DESC LIMIT 10`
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
     WHERE u.is_suspended = 0 AND ${postConds.join(" AND ")}
     ORDER BY like_count DESC, p.created_at DESC
     LIMIT 30`,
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
