import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getDb } from "@/lib/db";

// Discovery: people and topics this specific member is likely to want, built
// from topology that already exists — follow-graph overlap (two-hop) and
// hashtag affinity (tags on posts they liked, then the tags that co-occur
// with those). Every suggestion carries a human-readable reason; a
// recommendation without a reason is a rumour.
export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const db = await getDb();

  // PEOPLE: shared followees (they follow someone I follow) weighted double,
  // plus hashtag affinity (they post about tags I have liked). The rail is a
  // carousel of six; connected candidates lead, backfill fills (below).
  const people = await db.all<Record<string, unknown>>(
    `SELECT * FROM (
       SELECT u.id, u.username, u.display_name, u.avatar_url, u.is_verified,
              (SELECT COUNT(*) FROM follows f
                WHERE f.following_id = u.id
                  AND f.follower_id IN (SELECT following_id FROM follows WHERE follower_id = ?)) as shared_follows,
              (SELECT COUNT(DISTINCT ph.hashtag_id) FROM post_hashtags ph
                WHERE ph.post_id IN (SELECT id FROM posts WHERE author_id = u.id AND COALESCE(flagged_at, 0) = 0)
                  AND ph.hashtag_id IN
                    (SELECT DISTINCT ph2.hashtag_id FROM post_hashtags ph2
                      JOIN likes l ON l.post_id = ph2.post_id WHERE l.user_id = ?)) as tag_affinity
       FROM users u
       WHERE u.id != ? AND u.is_suspended = 0
         AND u.id NOT IN (SELECT following_id FROM follows WHERE follower_id = ?)
         AND u.id NOT IN (SELECT blocked_id FROM blocked_users WHERE blocker_id = ?)
         AND u.id NOT IN (SELECT blocker_id FROM blocked_users WHERE blocked_id = ?)
     ) q
     WHERE q.shared_follows + q.tag_affinity > 0
     ORDER BY (q.shared_follows * 2 + q.tag_affinity) DESC
     LIMIT 5`,
    user.id,
    user.id,
    user.id,
    user.id,
    user.id,
    user.id
  );

  // The feed rail is a carousel: a viewer whose graph yields one person
  // (2027-01-01: "showing one user only and I am supposed to scroll just
  // like circles") gets a one-card rail with nothing to swipe. Backfill
  // after the connected tier — same exclusions, ordered by how many members
  // already follow them — so the rail always has somewhere to scroll.
  // Backfilled candidates carry a follower-count reason below, never a
  // fabricated connection.
  const PEOPLE_LIMIT = 6;
  if (people.length < PEOPLE_LIMIT) {
    const knownIds = people.map((person) => String(person.id));
    const backfill = await db.all<Record<string, unknown>>(
      `SELECT u.id, u.username, u.display_name, u.avatar_url, u.is_verified,
              0 as shared_follows, 0 as tag_affinity,
              (SELECT COUNT(*) FROM follows f WHERE f.following_id = u.id) as follower_count
       FROM users u
       WHERE u.id != ? AND u.is_suspended = 0
         AND u.id NOT IN (SELECT following_id FROM follows WHERE follower_id = ?)
         AND u.id NOT IN (SELECT blocked_id FROM blocked_users WHERE blocked_id = ?)
         AND u.id NOT IN (SELECT blocker_id FROM blocked_users WHERE blocked_id = ?)
         ${knownIds.length > 0 ? `AND u.id NOT IN (${knownIds.map(() => "?").join(", ")})` : ""}
       ORDER BY follower_count DESC, u.created_at DESC
       LIMIT ${PEOPLE_LIMIT - people.length}`,
      user.id,
      user.id,
      user.id,
      user.id,
      ...knownIds
    );
    people.push(...backfill);
  }

  const peopleWithReasons = [];
  for (const p of people) {
    let reason = "";
    if (Number(p.shared_follows || 0) > 0) {
      const mutuals = await db.all<{ username: string }>(
        `SELECT u.username FROM follows f JOIN users u ON u.id = f.follower_id
          WHERE f.following_id = ? AND f.follower_id IN (SELECT following_id FROM follows WHERE follower_id = ?)
          LIMIT 2`,
        String(p.id),
        user.id
      );
      reason = `Followed by ${mutuals.map((m) => `@${m.username}`).join(", ")}`;
    } else {
      const tag = await db.get<{ tag: string }>(
        `SELECT h.tag FROM post_hashtags ph JOIN hashtags h ON h.id = ph.hashtag_id
          WHERE ph.post_id IN (SELECT id FROM posts WHERE author_id = ? AND COALESCE(flagged_at, 0) = 0)
            AND ph.hashtag_id IN
              (SELECT DISTINCT ph2.hashtag_id FROM post_hashtags ph2
                JOIN likes l ON l.post_id = ph2.post_id WHERE l.user_id = ?)
          LIMIT 1`,
        String(p.id),
        user.id
      );
      // Tag misses and backfilled candidates still owe the reader words:
      // a tag they actually share, a follower count that is actually true,
      // or the honest generic — never a fabricated connection.
      const followers = Number(p.follower_count || 0);
      reason = tag
        ? `Posts about #${tag.tag}, which you like`
        : followers === 1
          ? "Followed by 1 person"
          : followers > 1
            ? `Followed by ${followers} people`
            : "Active on Elsku";
    }
    peopleWithReasons.push({
      id: String(p.id),
      username: String(p.username),
      display_name: String(p.display_name),
      avatar_url: String(p.avatar_url || ""),
      is_verified: Number(p.is_verified || 0) === 1,
      reason,
    });
  }

  // TOPICS: the neighbourhood of this member's taste. Take the tags they have
  // liked, find posts carrying those tags that they have NOT liked, then read
  // off the *other* tags on those posts. That is a genuine co-occurrence
  // suggestion ("you like #alpha; these #alpha posts are also about #gamma"),
  // and it is not a global trending list — Search already shows trending.
  //
  // The naive version of this (tags on liked posts, minus tags on liked posts)
  // selects and excludes the same set and can only ever return nothing.
  const topics = await db.all<{ tag: string; posts: number }>(
    `WITH my_tags AS (
       SELECT DISTINCT ph.hashtag_id AS hid
       FROM post_hashtags ph JOIN likes l ON l.post_id = ph.post_id
       WHERE l.user_id = ?
     ),
     neighbour_posts AS (
       SELECT DISTINCT ph.post_id AS pid
       FROM post_hashtags ph
       WHERE ph.hashtag_id IN (SELECT hid FROM my_tags)
         AND ph.post_id NOT IN (SELECT post_id FROM likes WHERE user_id = ?)
     )
     SELECT h.tag, COUNT(DISTINCT ph.post_id) as posts
     FROM post_hashtags ph JOIN hashtags h ON h.id = ph.hashtag_id
     WHERE ph.post_id IN (SELECT pid FROM neighbour_posts)
       AND ph.hashtag_id NOT IN (SELECT hid FROM my_tags)
     GROUP BY h.id, h.tag
     ORDER BY posts DESC, h.tag ASC
     LIMIT 6`,
    user.id,
    user.id
  );

  return NextResponse.json({ people: peopleWithReasons, topics });
}
