import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const q = String(url.searchParams.get("q") || "").trim();
  const db = await getDb();

  const trendingTags = await db.all(
    `SELECT h.tag, COUNT(DISTINCT ph.post_id) as post_count
     FROM hashtags h
     JOIN post_hashtags ph ON ph.hashtag_id = h.id
     JOIN posts p ON p.id = ph.post_id
     JOIN users u ON u.id = p.author_id
     WHERE u.is_suspended = 0
     GROUP BY h.id, h.tag
     ORDER BY post_count DESC
     LIMIT 10`
  );

  if (!q) {
    const suggestedUsers = await db.all(
      `SELECT id, username, display_name, bio, avatar_url, is_verified
       FROM users WHERE is_suspended = 0 ORDER BY created_at DESC LIMIT 6`
    );
    return NextResponse.json({ users: suggestedUsers, posts: [], communities: [], hashtags: trendingTags });
  }

  const like = `%${q}%`;
  const users = await db.all(
    `SELECT id, username, display_name, bio, avatar_url, is_verified
     FROM users WHERE is_suspended = 0 AND (username LIKE ? OR display_name LIKE ? OR bio LIKE ?)
     LIMIT 15`,
    like,
    like,
    like
  );

  const posts = await db.all(
    `SELECT p.id, p.content, p.post_type, p.created_at, u.username as author_username, u.display_name as author_name
     FROM posts p JOIN users u ON u.id = p.author_id
     WHERE u.is_suspended = 0 AND p.content LIKE ?
     ORDER BY p.created_at DESC LIMIT 20`,
    like
  );

  const communities = await db.all(
    `SELECT id, slug, name, description, category FROM communities
     WHERE name LIKE ? OR description LIKE ? LIMIT 10`,
    like,
    like
  );

  return NextResponse.json({ users, posts, communities, hashtags: trendingTags });
}
