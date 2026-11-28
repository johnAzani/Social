import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

export async function GET(_req: Request, context: { params: Promise<{ username: string }> }) {
  const { username } = await context.params;
  const me = await getCurrentUser();
  const db = getDb();

  const profile = db
    .prepare(
      `SELECT id, username, display_name, bio, location, website, avatar_url, cover_url,
              role, is_verified, is_private, created_at
       FROM users WHERE username = ? AND is_suspended = 0`
    )
    .get(username.toLowerCase()) as
    | {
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
      }
    | undefined;

  if (!profile) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }

  const followers = (db.prepare("SELECT COUNT(*) as c FROM follows WHERE following_id = ?").get(profile.id) as { c: number }).c;
  const following = (db.prepare("SELECT COUNT(*) as c FROM follows WHERE follower_id = ?").get(profile.id) as { c: number }).c;
  const postCount = (db.prepare("SELECT COUNT(*) as c FROM posts WHERE author_id = ?").get(profile.id) as { c: number }).c;

  let isFollowing = false;
  let isBlocked = false;
  if (me) {
    isFollowing = Boolean(
      db.prepare("SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?").get(me.id, profile.id)
    );
    isBlocked = Boolean(
      db.prepare("SELECT 1 FROM blocked_users WHERE blocker_id = ? AND blocked_id = ?").get(me.id, profile.id)
    );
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
