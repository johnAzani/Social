import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getDb } from "@/lib/db";

// Discovery: people and topics this specific member is likely to want, built
// from topology that already exists — follow-graph overlap (two-hop) and
// hashtag affinity (tags on posts they liked, then the tags that co-occur
// with those). Every suggestion carries a human-readable reason; a
// recommendation without a reason is a rumour.
// Short per-viewer cache (2027-01-01 audit): the rail's client flight
// already dedupes within a minute, but every fresh feed mount re-scores the
// viewer's whole graph neighborhood server-side. Thirty seconds of
// staleness is the trade — graph changes land within the TTL, pinned in
// tests/circles.mjs. Best-effort per isolate; correctness never depends on it.
const DISCOVER_CACHE_TTL_MS = 30_000;
const discoverCache = new Map<
  string,
  { expiresAt: number; body: { people: Array<Record<string, unknown>>; topics: Array<Record<string, unknown>> } }
>();

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const cached = discoverCache.get(user.id);
  if (cached && cached.expiresAt > Date.now()) return NextResponse.json(cached.body);

  const db = await getDb();

  // PEOPLE: shared followees (they follow someone I follow) weighted double,
  // plus hashtag affinity (they post about tags I have liked). The rail is a
  // carousel of six; connected candidates lead, backfill fills (below).
  // Candidate restriction (2027-01-01 audit): the connected tier is
  // EXACTLY the union below — shared_follows > 0 means the candidate is
  // followed by one of the viewer's followees, and tag_affinity > 0 means
  // they authored an unflagged post carrying a tag the viewer liked.
  // Scoring only that neighborhood keeps the cost proportional to the
  // viewer's graph instead of to every member on the platform; the scoring
  // subqueries, exclusions, ordering and limit below are unchanged.
  const people = await db.all<Record<string, unknown>>(
    `WITH candidates AS (
       SELECT following_id AS user_id FROM follows
        WHERE follower_id IN (SELECT following_id FROM follows WHERE follower_id = ?)
       UNION
       SELECT p.author_id AS user_id FROM posts p
         JOIN post_hashtags ph ON ph.post_id = p.id
        WHERE COALESCE(p.flagged_at, 0) = 0
          AND ph.hashtag_id IN
            (SELECT DISTINCT ph2.hashtag_id FROM post_hashtags ph2
              JOIN likes l ON l.post_id = ph2.post_id WHERE l.user_id = ?)
     )
     SELECT * FROM (
       SELECT u.id, u.username, u.display_name, u.avatar_url, u.is_verified, u.follower_count,
              COUNT(DISTINCT sf.follower_id) as shared_follows,
              COUNT(DISTINCT tph.hashtag_id) as tag_affinity
       FROM users u
       JOIN candidates c ON c.user_id = u.id
       LEFT JOIN follows sf
         ON sf.following_id = u.id
        AND sf.follower_id IN (SELECT following_id FROM follows WHERE follower_id = ?)
       LEFT JOIN posts tp
         ON tp.author_id = u.id AND COALESCE(tp.flagged_at, 0) = 0
       LEFT JOIN post_hashtags tph
         ON tph.post_id = tp.id
        AND tph.hashtag_id IN
             (SELECT DISTINCT ph2.hashtag_id FROM post_hashtags ph2
                JOIN likes l ON l.post_id = ph2.post_id WHERE l.user_id = ?)
       WHERE u.id != ? AND u.is_suspended = 0
         AND u.id NOT IN (SELECT following_id FROM follows WHERE follower_id = ?)
         AND u.id NOT IN (SELECT blocked_id FROM blocked_users WHERE blocker_id = ?)
         AND u.id NOT IN (SELECT blocker_id FROM blocked_users WHERE blocked_id = ?)
       GROUP BY u.id
     ) q
     WHERE q.shared_follows + q.tag_affinity > 0
     ORDER BY (q.shared_follows * 2 + q.tag_affinity) DESC
     LIMIT 5`,
    user.id,
    user.id,
    user.id,
    user.id,
    user.id,
    user.id,
    user.id,
    user.id
  );
  const connectedCount = people.length;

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
      `SELECT u.id, u.username, u.display_name, u.avatar_url, u.is_verified, u.follower_count,
              0 as shared_follows, 0 as tag_affinity
       FROM users u
       WHERE u.id != ? AND u.is_suspended = 0
         AND u.id NOT IN (SELECT following_id FROM follows WHERE follower_id = ?)
         AND u.id NOT IN (SELECT blocked_id FROM blocked_users WHERE blocker_id = ?)
         AND u.id NOT IN (SELECT blocker_id FROM blocked_users WHERE blocked_id = ?)
         ${knownIds.length > 0 ? `AND u.id NOT IN (${knownIds.map(() => "?").join(", ")})` : ""}
       ORDER BY u.follower_count DESC, u.created_at DESC
       LIMIT ${PEOPLE_LIMIT - people.length}`,
      user.id,
      user.id,
      user.id,
      user.id,
      ...knownIds
    );
    people.push(...backfill);
  }

  // Reasons are batched (2027-01-01 audit): previously every person cost
  // up to two extra queries inside the loop (mutuals, then tag) — up to
  // twelve round trips to D1 for one rail. Two queries now cover the whole
  // page; the reason ladder below is unchanged.
  const mutualsById = new Map<string, string[]>();
  const sharedIds = people
    .filter((person) => Number(person.shared_follows || 0) > 0)
    .map((person) => String(person.id));
  if (sharedIds.length > 0) {
    const mutualRows = await db.all<{ following_id: string; username: string }>(
      `SELECT f.following_id, u.username FROM follows f JOIN users u ON u.id = f.follower_id
        WHERE f.following_id IN (${sharedIds.map(() => "?").join(", ")})
          AND f.follower_id IN (SELECT following_id FROM follows WHERE follower_id = ?)
        LIMIT 200`,
      ...sharedIds,
      user.id
    );
    for (const row of mutualRows) {
      const names = mutualsById.get(row.following_id) || [];
      if (names.length < 2) names.push(row.username);
      mutualsById.set(row.following_id, names);
    }
  }
  const tagById = new Map<string, string>();
  const tagCandidateIds = people
    .filter((person) => !(mutualsById.get(String(person.id)) || []).length)
    .map((person) => String(person.id));
  if (tagCandidateIds.length > 0) {
    const tagRows = await db.all<{ author_id: string; tag: string }>(
      `SELECT p.author_id, h.tag FROM post_hashtags ph
         JOIN posts p ON p.id = ph.post_id AND COALESCE(p.flagged_at, 0) = 0
         JOIN hashtags h ON h.id = ph.hashtag_id
        WHERE ph.hashtag_id IN
            (SELECT DISTINCT ph2.hashtag_id FROM post_hashtags ph2
              JOIN likes l ON l.post_id = ph2.post_id WHERE l.user_id = ?)
          AND p.author_id IN (${tagCandidateIds.map(() => "?").join(", ")})
        ORDER BY ph.rowid ASC`,
      user.id,
      ...tagCandidateIds
    );
    for (const row of tagRows) {
      if (!tagById.has(row.author_id)) tagById.set(row.author_id, row.tag);
    }
  }

  const peopleWithReasons = [];
  for (const [index, p] of people.entries()) {
    let reason = "";
    const mutuals = mutualsById.get(String(p.id)) || [];
    if (mutuals.length > 0) {
      reason = `Followed by ${mutuals.map((name) => `@${name}`).join(", ")}`;
    } else {
      const tag = tagById.get(String(p.id));
      // Tag misses and backfilled candidates still owe the reader words:
      // a tag they actually share, a follower count that is actually true,
      // or the honest generic — never a fabricated connection.
      const followers = Number(p.follower_count || 0);
      reason = tag
        ? `Posts about #${tag}, which you like`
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
      connected: index < connectedCount,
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

  const body = { people: peopleWithReasons, topics };
  if (discoverCache.size > 500) discoverCache.clear();
  discoverCache.set(user.id, { expiresAt: Date.now() + DISCOVER_CACHE_TTL_MS, body });
  return NextResponse.json(body);
}
