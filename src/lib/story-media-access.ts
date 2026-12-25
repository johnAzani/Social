import type { DbClient } from "@/lib/db";

/**
 * Stories are audience-scoped even when their bytes are addressed by a stable
 * media URL. Match the story feed rule: the author or one of their followers,
 * with "close" further narrowed to the author's close-friends list.
 */
export async function canViewStoryMedia(
  db: DbClient,
  mediaUrl: string,
  userId: string | null | undefined,
  now = Date.now()
): Promise<boolean> {
  if (!userId) return false;
  const row = await db.get<{ readable: number }>(
    `SELECT CASE WHEN EXISTS (
       SELECT 1 FROM stories s
       JOIN users u ON u.id = s.author_id
       WHERE s.media_url = ? AND s.expires_at > ? AND COALESCE(u.is_suspended, 0) = 0
         AND (
           s.author_id = ?
           OR (
             EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = ? AND f.following_id = s.author_id)
             AND (
               COALESCE(s.audience, 'all') = 'all'
               OR (s.audience = 'close' AND EXISTS (
                 SELECT 1 FROM close_friends cf WHERE cf.user_id = s.author_id AND cf.friend_id = ?
               ))
             )
           )
         )
     ) THEN 1 ELSE 0 END as readable`,
    mediaUrl,
    now,
    userId,
    userId,
    userId
  );
  return Number(row?.readable || 0) > 0;
}
