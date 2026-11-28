import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

export async function GET(_req: Request, context: { params: Promise<{ username: string }> }) {
  const { username } = await context.params;
  const me = await getCurrentUser();
  const db = await getDb();

  const profile = await db.get<{
    id: string;
    username: string;
    display_name: string;
    bio: string;
    location: string;
    website: string;
    avatar_url: string;
    cover_url: string;
    role: string;
    is_verified: number;
    is_private: number;
    created_at: number;
  }>(
    `SELECT id, username, display_name, bio, location, website, avatar_url, cover_url,
            role, is_verified, is_private, created_at
     FROM users WHERE username = ? AND is_suspended = 0`,
    username.toLowerCase()
  );

  if (!profile) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }

  const followers = Number((await db.get<{ c: number }>("SELECT COUNT(*) as c FROM follows WHERE following_id = ?", profile.id))?.c || 0);
  const following = Number((await db.get<{ c: number }>("SELECT COUNT(*) as c FROM follows WHERE follower_id = ?", profile.id))?.c || 0);
  const postCount = Number((await db.get<{ c: number }>("SELECT COUNT(*) as c FROM posts WHERE author_id = ?", profile.id))?.c || 0);

  let isFollowing = false;
  let isBlocked = false;
  if (me) {
    isFollowing = Boolean(await db.get("SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?", me.id, profile.id));
    isBlocked = Boolean(await db.get("SELECT 1 FROM blocked_users WHERE blocker_id = ? AND blocked_id = ?", me.id, profile.id));
  }

  return NextResponse.json({
    profile: {
      ...profile,
      followers_count: followers,
      following_count: following,
      posts_count: postCount,
      is_following: isFollowing,
      is_blocked: isBlocked,
    },
  });
}
