import { getCloudflareBindings, getDb, type DbClient } from "./db";
import { syncFollowerCount, syncFollowingCount } from "./followerCount";
import { syncCommunityMemberCount } from "./communityMemberCount";

/**
 * Account deletion that actually deletes.
 *
 * `DELETE FROM users` alone was not enough: D1 does not enforce foreign keys by
 * default, so cascade rules never fired and posts, messages, notifications and
 * media rows survived a "deleted" account. R2 objects were never touched at all,
 * so every deletion permanently leaked storage the account owner could no longer
 * reach.
 *
 * Order matters: collect media keys first (the rows are about to disappear), then
 * delete child rows explicitly, then the user, then the bytes in R2.
 *
 * Money records are kept but anonymised. A completed sale or tip is someone
 * else's accounting entry too — the buyer's order, the seller's earning, the
 * audit trail — so the numbers stay and the identity goes.
 */

/** Rows that belong to the user and must disappear with them. */
const OWNED_ROWS: Array<{ table: string; column: string }> = [
  { table: "sessions", column: "user_id" },
  { table: "user_telemetry", column: "user_id" },
  { table: "push_tokens", column: "user_id" },
  { table: "follows", column: "follower_id" },
  { table: "follows", column: "following_id" },
  { table: "blocked_users", column: "blocker_id" },
  { table: "blocked_users", column: "blocked_id" },
  { table: "muted_users", column: "muter_id" },
  { table: "muted_users", column: "muted_id" },
  { table: "likes", column: "user_id" },
  { table: "reposts", column: "user_id" },
  { table: "bookmarks", column: "user_id" },
  { table: "comment_likes", column: "user_id" },
  { table: "poll_votes", column: "user_id" },
  { table: "story_views", column: "viewer_id" },
  // Close-friends lists run both ways: their own list dies with them, and they
  // drop off every list that named them (D1 enforces no foreign keys, so the
  // cascade that would have done this for free has to be written down).
  { table: "close_friends", column: "user_id" },
  { table: "close_friends", column: "friend_id" },
  { table: "notifications", column: "user_id" },
  { table: "reports", column: "reporter_id" },
  { table: "community_members", column: "user_id" },
  { table: "conversation_members", column: "user_id" },
  { table: "group_game_players", column: "user_id" },
];

export type DeletionSummary = {
  mediaObjectsDeleted: number;
  mediaObjectsFailed: number;
  rowsDeleted: Record<string, number>;
  anonymised: string[];
};

export async function deleteAccountCascade(userId: string, username: string): Promise<DeletionSummary> {
  const db = await getDb();
  // Capture who loses a follower before the sweep deletes the follow rows,
  // so their denormalized follower_count can be resynced afterwards.
  let followees: Array<{ following_id: string }> = [];
  let followers: Array<{ follower_id: string }> = [];
  let memberOf: Array<{ community_id: string }> = [];
  try {
    followees = await db.all<{ following_id: string }>(
      "SELECT following_id FROM follows WHERE follower_id = ?",
      userId
    );
    followers = await db.all<{ follower_id: string }>(
      "SELECT follower_id FROM follows WHERE following_id = ?",
      userId
    );
    memberOf = await db.all<{ community_id: string }>(
      "SELECT community_id FROM community_members WHERE user_id = ?",
      userId
    );
  } catch {
    followees = [];
    followers = [];
    memberOf = [];
  }
  const summary: DeletionSummary = {
    mediaObjectsDeleted: 0,
    mediaObjectsFailed: 0,
    rowsDeleted: {},
    anonymised: [],
  };

  // 1. Collect media that belongs to this user (or to posts that are about to go).
  const mediaRows = await db.all<{ id: string; storage_path: string }>(
    `SELECT id, storage_path FROM media_assets WHERE uploader_id = ?`,
    userId
  );

  const bump = (key: string, n = 1) => {
    summary.rowsDeleted[key] = (summary.rowsDeleted[key] || 0) + n;
  };

  // 2. Content first: posts (and everything hanging off them), stories, messages.
  //    Comments/likes, poll votes and bookmarks reference posts; delete those
  //    before the posts themselves so no orphans are left behind.
  const postIds = (
    await db.all<{ id: string }>("SELECT id FROM posts WHERE author_id = ?", userId)
  ).map((r) => r.id);
  for (const pid of postIds) {
    await db.run("DELETE FROM comments WHERE post_id = ?", pid);
    await db.run("DELETE FROM likes WHERE post_id = ?", pid);
    await db.run("DELETE FROM reposts WHERE post_id = ?", pid);
    await db.run("DELETE FROM bookmarks WHERE post_id = ?", pid);
    // poll_votes hangs off polls(id), not posts(id).
    await db.run("DELETE FROM poll_votes WHERE poll_id IN (SELECT id FROM polls WHERE post_id = ?)", pid);
    await db.run("DELETE FROM post_hashtags WHERE post_id = ?", pid);
  }
  // Replies die with the comment they answer — the same policy the DELETE
  // route applies when a person removes one comment (§37). Without this line
  // the leaver's comments vanished and every reply under them became an
  // orphan: neither a root nor a reply to any rendered root, so no sheet ever
  // drew it while every COUNT(*) kept counting it. That is how a thread
  // titled "Comments (5)" showed three rows.
  await db.run(
    "DELETE FROM comment_likes WHERE comment_id IN (SELECT id FROM comments WHERE parent_id IN (SELECT id FROM comments WHERE author_id = ?))",
    userId
  );
  await db.run(
    "DELETE FROM comments WHERE parent_id IN (SELECT id FROM comments WHERE author_id = ?)",
    userId
  );
  await db.run("DELETE FROM comments WHERE author_id = ?", userId);
  const posts = await db.run("DELETE FROM posts WHERE author_id = ?", userId);
  bump("posts", posts.changes);

  const stories = await db.run("DELETE FROM stories WHERE author_id = ?", userId);
  bump("stories", stories.changes);

  const messages = await db.run("DELETE FROM messages WHERE sender_id = ?", userId);
  bump("messages", messages.changes);

  // Communities the user owned go with them; memberships were removed above.
  const communities = await db.run("DELETE FROM communities WHERE owner_id = ?", userId);
  bump("communities", communities.changes);

  for (const { table, column } of OWNED_ROWS) {
    try {
      const res = await db.run(`DELETE FROM ${table} WHERE ${column} = ?`, userId);
      if (res.changes > 0) bump(table, res.changes);
    } catch {
      // A table may not exist on an older database — keep going.
    }
  }

  // 3. Direct conversations where this user was the only other participant are
  //    left for the peer; remove conversations that would otherwise be empty.
  try {
    await db.run(
      `DELETE FROM conversations WHERE id IN (
         SELECT c.id FROM conversations c
         WHERE COALESCE(c.is_group, 0) = 0
           AND NOT EXISTS (SELECT 1 FROM conversation_members cm WHERE cm.conversation_id = c.id)
       )`
    );
  } catch {
    // best effort
  }

  // 4. Their uploaded assets (rows). Store products that already sold keep their
  //    file — buyers own that deliverable — so only unsold/unsupported media goes.
  const soldMedia = await db.all<{ file_media_id: string }>(
    "SELECT file_media_id FROM store_products WHERE file_media_id IS NOT NULL AND id IN (SELECT product_id FROM store_orders)"
  );
  const keep = new Set(soldMedia.map((r) => r.file_media_id));

  const toDelete = mediaRows.filter((m) => !keep.has(m.id));
  for (const m of toDelete) {
    try {
      await db.run("DELETE FROM media_assets WHERE id = ?", m.id);
      bump("media_assets");
    } catch {
      // ignore
    }
  }

  // 5. Anonymise money records instead of deleting them: the other party's
  //    ledger entry and the audit trail must stay intact.
  const anonymise: Array<[string, string]> = [
    ["transactions", "user_id"],
    ["transactions", "recipient_id"],
    ["store_orders", "buyer_id"],
    ["store_orders", "seller_id"],
    ["store_products", "seller_id"],
    ["stores", "owner_id"],
    ["ad_campaigns", "created_by_user_id"],
  ];
  for (const [table, column] of anonymise) {
    try {
      const res = await db.run(`UPDATE ${table} SET ${column} = 'deleted-user' WHERE ${column} = ?`, userId);
      if (res.changes > 0) summary.anonymised.push(`${table}.${column}`);
    } catch {
      // column/table may not exist in this deployment
    }
  }

  // 6. Reports that *about* this user are now unactionable — close them.
  try {
    await db.run(
      "UPDATE reports SET status = 'closed' WHERE target_id = ? AND status = 'open'",
      userId
    );
  } catch {
    // ignore
  }

  // 7. The user row itself.
  await db.run("DELETE FROM users WHERE id = ?", userId);
  for (const followee of followees) {
    await syncFollowerCount(db, followee.following_id);
  }
  for (const follower of followers) {
    await syncFollowingCount(db, follower.follower_id);
  }
  for (const membership of memberOf) {
    await syncCommunityMemberCount(db, membership.community_id);
  }

  // 8. Bytes in R2 last — after the rows that referenced them are gone, so a
  //    failure here leaves an orphan object, never a broken file for a buyer.
  const { MEDIA_BUCKET } = await getCloudflareBindings();
  if (MEDIA_BUCKET) {
    for (const m of toDelete) {
      if (!m.storage_path?.startsWith("r2://")) continue;
      try {
        // The R2 binding type in @opennextjs/cloudflare omits delete() even though
        // the runtime bucket has it; go through the interface directly.
        const bucket = MEDIA_BUCKET as unknown as { delete(key: string): Promise<void> };
        await bucket.delete(m.storage_path.slice("r2://".length));
        summary.mediaObjectsDeleted += 1;
      } catch {
        summary.mediaObjectsFailed += 1;
      }
    }
  }

  void username;
  return summary;
}

/** Best-effort count of what deletion would touch, for a confirmation screen. */
export async function deletionPreview(db: DbClient, userId: string) {
  const row = await db.get<{ posts: number; messages: number; media: number }>(
    `SELECT
       (SELECT COUNT(*) FROM posts WHERE author_id = ?) as posts,
       (SELECT COUNT(*) FROM messages WHERE sender_id = ?) as messages,
       (SELECT COUNT(*) FROM media_assets WHERE uploader_id = ?) as media`,
    userId,
    userId,
    userId
  );
  return {
    posts: Number(row?.posts || 0),
    messages: Number(row?.messages || 0),
    media: Number(row?.media || 0),
  };
}
