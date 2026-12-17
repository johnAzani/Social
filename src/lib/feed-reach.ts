/**
 * Reach snapshots: the denominator the feed ranks with, precomputed hourly.
 *
 * `post_views` records one row per (post, viewer) the first time a signed-in
 * feed shows a post. That is the only place on Elsku where "how many people was
 * this actually shown to" is written down, and until now nothing but creator
 * insights read it — the schema comment said so out loud.
 *
 * Ranking needs it for two reasons that engagement counts alone cannot serve:
 *
 *  - **Engagement rate.** Forty likes means something very different on a post
 *    shown to fifty people than on one shown to fifty thousand. Rate is the only
 *    signal that lets a great post from somebody you have never heard of outrank
 *    a mediocre post from somebody you follow, which is the entire difference
 *    between a recommendation feed and a follow graph replayed in order.
 *  - **Exposure fairness.** "Underexposed" has to mean something measurable, or
 *    the discovery budget gets handed to whoever already has an audience.
 *
 * Both are counts over a table that grows with every scroll, so neither belongs
 * in a ranking query: counting a viral post's audience once per candidate row is
 * how a feed ends up taking 1.4 seconds (`scripts/feed-bench.mjs` measured
 * exactly that class of mistake in the interaction subqueries). They are
 * aggregated here instead, off the request path, and read back with a
 * primary-key seek.
 *
 * ── Why the hour bucket is load-bearing ─────────────────────────────────────
 * The ranked feed paginates with a keyset cursor over (score, id): the next page
 * is "everything scoring below the cut". That only works if a row's score cannot
 * change while the reader scrolls, which is why velocity and decay are
 * hour-bucketed in SQL. A live impression count would break it — impressions
 * arrive by the dozen per minute, a post's score would drift under the cursor,
 * and the walk would serve the same post twice or skip it. So the sweep writes
 * at most one snapshot per row per hour and refuses to overwrite the current
 * hour: whatever the feed reads is fixed for the whole bucket.
 */

import { getDb } from "@/lib/db";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/** Posts and impressions considered for the per-post snapshot. Matches the
 * ranked feed's own candidate window, so the sweep never aggregates rows the
 * feed cannot serve anyway. */
export const POST_REACH_WINDOW_MS = 30 * DAY;

/** How far back per-creator reach is counted. A fortnight is long enough that a
 * creator who posted nothing recently is not "underexposed" by accident, and
 * short enough that a creator who has been invisible for a fortnight is. */
export const CREATOR_REACH_WINDOW_MS = 14 * DAY;

/** Rows are capped so one sweep can never become the largest query on the
 * platform: the highest-reach rows first, which are also the ones the ranking
 * most needs to be accurate about. */
const SNAPSHOT_ROW_CAP = 20000;

/** One snapshot per hour, so a kick more often than that is wasted work. */
const KICK_INTERVAL_MS = 10 * 60 * 1000;

let lastKick = 0;
let inFlight: Promise<ReachTotals> | null = null;

export type ReachTotals = { posts: number; creators: number; bucket: number };

/** The start of the current hour bucket — the unit the feed's stability rests on. */
export function hourBucket(now = Date.now()): number {
  return Math.floor(now / HOUR) * HOUR;
}

/**
 * Recompute both snapshots for the current hour bucket.
 *
 * Idempotent within an hour by construction: the `ON CONFLICT … WHERE
 * hour_bucket < excluded.hour_bucket` guard means a second run in the same hour
 * writes nothing, so the numbers the feed is ranking with cannot move mid-walk
 * no matter how often this is called.
 */
export async function refreshReachSnapshots(now = Date.now()): Promise<ReachTotals> {
  const db = await getDb();
  const bucket = hourBucket(now);

  // Per-post impressions, bounded to the candidate window on both sides.
  const posts = await db.run(
    `INSERT INTO post_reach (post_id, impressions, hour_bucket)
     SELECT pv.post_id, COUNT(*) AS n, ?
     FROM post_views pv
     JOIN posts p ON p.id = pv.post_id
     WHERE pv.last_seen_at >= ? AND pv.last_seen_at < ? AND p.created_at >= ?
     GROUP BY pv.post_id
     ORDER BY n DESC
     LIMIT ?
     ON CONFLICT(post_id) DO UPDATE SET
       impressions = excluded.impressions,
       hour_bucket = excluded.hour_bucket
     WHERE post_reach.hour_bucket < excluded.hour_bucket`,
    bucket,
    now - POST_REACH_WINDOW_MS,
    now,
    now - POST_REACH_WINDOW_MS,
    SNAPSHOT_ROW_CAP
  );

  // Per-creator impressions over the fortnight, same hour guard.
  const creators = await db.run(
    `INSERT INTO creator_reach (author_id, impressions, hour_bucket)
     SELECT p.author_id, COUNT(*) AS n, ?
     FROM post_views pv
     JOIN posts p ON p.id = pv.post_id
     WHERE pv.last_seen_at >= ? AND pv.last_seen_at < ?
     GROUP BY p.author_id
     ORDER BY n DESC
     LIMIT ?
     ON CONFLICT(author_id) DO UPDATE SET
       impressions = excluded.impressions,
       hour_bucket = excluded.hour_bucket
     WHERE creator_reach.hour_bucket < excluded.hour_bucket`,
    bucket,
    now - CREATOR_REACH_WINDOW_MS,
    now,
    SNAPSHOT_ROW_CAP
  );

  // Rows this bucket did not refresh are rows whose window has gone quiet: a
  // post nobody was shown this fortnight, a creator nobody was shown to. Left
  // behind they would read as stale reach — the exact signal the discovery
  // budget trusts — so an unrefreshed row is dropped and reads as zero.
  await db.run("DELETE FROM post_reach WHERE hour_bucket < ?", bucket);
  await db.run("DELETE FROM creator_reach WHERE hour_bucket < ?", bucket);

  return { posts: posts.changes, creators: creators.changes, bucket };
}

/**
 * Request-path kick, throttled per isolate and deliberately NOT awaited by the
 * caller: a missing snapshot reads as zero impressions, which is the safe
 * direction (the post looks new, so the discovery prior applies), so no request
 * ever has to wait for this. The unattended cron runs the same function for the
 * hours when nobody is scrolling.
 */
export async function kickReachRefresh(): Promise<ReachTotals> {
  const now = Date.now();
  if (inFlight) return inFlight;
  if (now - lastKick < KICK_INTERVAL_MS) return { posts: 0, creators: 0, bucket: hourBucket(now) };
  lastKick = now;
  inFlight = refreshReachSnapshots(now)
    .then((totals) => {
      if (totals.posts || totals.creators) {
        console.log(
          `[elsku] reach snapshots: ${totals.posts} post(s), ${totals.creators} creator(s) for hour ${new Date(
            totals.bucket
          ).toISOString()}`
        );
      }
      return totals;
    })
    .catch((err) => {
      // Housekeeping must never fail the request that happened to trigger it.
      console.warn("[elsku] reach snapshot refresh failed:", err instanceof Error ? err.message : String(err));
      return { posts: 0, creators: 0, bucket: hourBucket(now) };
    })
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}
