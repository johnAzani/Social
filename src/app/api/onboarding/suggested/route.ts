import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

/**
 * GET /api/onboarding/suggested — people to follow for a brand-new account.
 *
 * The home feed of a fresh account is empty, which is where most signups
 * churn. This returns an honest shortlist instead of "Nobody here yet":
 * accounts the user does not already follow, ranked by how many followers they
 * have, excluding anyone they blocked or who blocked them.
 *
 * `isNew` is true while the account has followed literally nobody, which is
 * what the onboarding panel keys off — so it disappears (for good, on that
 * device) as soon as the user follows their first account.
 */
export async function GET() {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const db = await getDb();

  const followed = Number(
    (await db.get<{ c: number }>("SELECT COUNT(*) as c FROM follows WHERE follower_id = ?", me.id))?.c || 0
  );
  const posted = Number(
    (await db.get<{ c: number }>("SELECT COUNT(*) as c FROM posts WHERE author_id = ?", me.id))?.c || 0
  );

  const people = await db.all<{
    id: string;
    username: string;
    display_name: string;
    bio: string;
    avatar_url: string;
    is_verified: number;
    followers: number;
  }>(
    `SELECT u.id, u.username, u.display_name, u.bio, u.avatar_url, u.is_verified,
            (SELECT COUNT(*) FROM follows f2 WHERE f2.following_id = u.id) as followers
     FROM users u
     WHERE u.id <> ?
       AND u.is_suspended = 0
       AND u.is_private = 0
       AND NOT EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = ? AND f.following_id = u.id)
       AND NOT EXISTS (
         SELECT 1 FROM blocked_users b
         WHERE (b.blocker_id = ? AND b.blocked_id = u.id) OR (b.blocker_id = u.id AND b.blocked_id = ?)
       )
     ORDER BY followers DESC, u.created_at ASC
     LIMIT 6`,
    me.id,
    me.id,
    me.id,
    me.id
  );

  return NextResponse.json({
    isNew: followed === 0,
    hasPosted: posted > 0,
    people,
  });
}
