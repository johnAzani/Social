import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { parseSocialLinks } from "@/lib/social-links";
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
    social_links: string;
    avatar_url: string;
    cover_url: string;
    role: string;
    is_verified: number;
    is_private: number;
    follower_count: number;
    following_count: number;
    created_at: number;
  }>(
    `SELECT id, username, display_name, bio, location, website, avatar_url, cover_url,
            COALESCE(social_links, '[]') as social_links,
            role, is_verified, is_private, follower_count, following_count, created_at
     FROM users WHERE username = ? AND is_suspended = 0`,
    username.toLowerCase()
  );

  if (!profile) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }

  // Maintained columns (2027-01-02 audit): two COUNT(*) queries per profile
  // view become column reads that syncFollowerCount/syncFollowingCount keep
  // honest at every follow-graph write.
  const followers = Number(profile.follower_count || 0);
  const following = Number(profile.following_count || 0);
  // The header count must agree with the list under it, so it carries the same
  // single exception the feed route does: on your OWN profile a flagged post is
  // still yours to see and delete, so it still counts. To a visitor it is gone,
  // and a count that included it would advertise a post nobody could open.
  const ownProfileView = Boolean(me && me.id === profile.id);
  const postCount = Number(
    (
      await db.get<{ c: number }>(
        `SELECT COUNT(*) as c FROM posts p
         WHERE p.author_id = ?
           ${ownProfileView ? "" : "AND COALESCE(p.flagged_at, 0) = 0"}
           AND COALESCE(p.circle_hidden_at, 0) = 0
           AND (p.community_id IS NULL OR EXISTS (
             SELECT 1 FROM communities c WHERE c.id = p.community_id AND COALESCE(c.archived_at, 0) = 0
               AND (
                 COALESCE(c.visibility, CASE WHEN COALESCE(c.is_private, 0) = 1 THEN 'private' ELSE 'public' END) = 'public'
                 OR c.owner_id = ?
                 OR EXISTS (SELECT 1 FROM community_members cm WHERE cm.community_id = c.id AND cm.user_id = ?)
                 OR (COALESCE(c.visibility, 'public') = 'hybrid' AND COALESCE(p.community_visibility, 'public') = 'public')
               )
           ))`,
        profile.id,
        me?.id || "",
        me?.id || ""
      )
    )?.c || 0
  );

  let isFollowing = false;
  let isBlocked = false;
  // A pending request is a third state, distinct from both: the button must read
  // "Requested" (and offer to cancel) rather than "Follow", and the profile must not
  // imply the posts are visible when they are not.
  let followRequested = false;
  if (me) {
    isFollowing = Boolean(await db.get("SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?", me.id, profile.id));
    isBlocked = Boolean(await db.get("SELECT 1 FROM blocked_users WHERE blocker_id = ? AND blocked_id = ?", me.id, profile.id));
    followRequested = Boolean(
      await db.get(
        "SELECT 1 FROM follow_requests WHERE requester_id = ? AND target_id = ? AND status = 'pending'",
        me.id,
        profile.id
      )
    );
  }

  return NextResponse.json({
    profile: {
      ...profile,
      social_links: parseSocialLinks(profile.social_links),
      followers_count: followers,
      following_count: following,
      posts_count: postCount,
      is_following: isFollowing,
      is_blocked: isBlocked,
      follow_requested: followRequested,
    },
  });
}
