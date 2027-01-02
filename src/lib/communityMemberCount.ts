import type { DbClient } from "./db";

/**
 * Denormalized community member counts (2027-01-02 audit): the directory
 * and its member-count ordering read `communities.member_count` instead of
 * counting community_members per row. Every membership write recomputes
 * the exact count (PK-prefix range — index-backed) through here; the
 * guarded boot-time heal in db.ts covers rows written outside these paths
 * (seeds, direct SQL). Recompute, not ±1: concurrent joins/leaves and any
 * missed path self-heal at the next write touching that Circle.
 */
export async function syncCommunityMemberCount(db: DbClient, communityId: string): Promise<void> {
  await db.run(
    "UPDATE communities SET member_count = (SELECT COUNT(*) FROM community_members WHERE community_id = ?) WHERE id = ?",
    communityId,
    communityId
  );
}
