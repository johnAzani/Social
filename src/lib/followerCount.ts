import type { DbClient } from "./db";

/**
 * Denormalized follower counts (2027-01-01 audit): `users.follower_count`
 * lets discover's backfill order by an indexed column instead of counting
 * the follows table per row. Every follow-graph write recomputes the
 * affected users' counts through here — recompute (index-backed COUNT),
 * not ±1, so concurrent toggles and any missed path self-heal at the next
 * write touching that user. Rows written outside these paths (direct SQL
 * in tests/seeds) are healed by the boot-time backfill in db.ts.
 */
export async function syncFollowerCount(db: DbClient, userId: string): Promise<void> {
  await db.run(
    "UPDATE users SET follower_count = (SELECT COUNT(*) FROM follows WHERE following_id = ?) WHERE id = ?",
    userId,
    userId
  );
}
