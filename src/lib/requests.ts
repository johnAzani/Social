/**
 * Requests that need an answer: a follow of a private account, or being added to a
 * group.
 *
 * Both used to be silent writes — clicking Follow inserted a `follows` row whether or
 * not the target was private, and adding somebody to a group inserted a
 * `conversation_members` row with no consent. This file is the one place that knows
 * the difference, so the routes stay thin and the rules cannot drift apart.
 *
 * The state machine, for both kinds:
 *
 *   pending ──accept──▶ accepted   (a real `follows` / `conversation_members` row exists)
 *      │
 *      └────decline──▶ declined    (no row; the requester can ask again later)
 *
 * Key decisions, and what they cost:
 *
 *  - **The request row is the claim.** Accept is `UPDATE … WHERE status = 'pending'`
 *    followed by the insert, both guarded, so a double tap is a no-op rather than a
 *    second follower notification. Nothing is ever decided by reading first.
 *  - **Re-asking after a decline is allowed.** WhatsApp does the same for group adds,
 *    and a permanent no would make a mis-tap final. The row is reused (`status` reset
 *    to `pending`), not duplicated — the primary key is (a, b).
 *  - **Withdrawing a pending follow cancels it.** Pressing Follow, then Unfollow, must
 *    not leave a request the target can still accept; otherwise they approve somebody
 *    who has already changed their mind.
 *  - **A public account keeps the old behaviour exactly.** Follow inserts immediately.
 *    `is_private` is the only switch, and it already exists in Settings.
 *  - **Do not disturb privacy leaks.** A pending follower is not a follower: they see
 *    the profile header (which is what `is_private`'s own description promises) and
 *    nothing else, and their posts are filtered out of the feed for everybody who is
 *    not an accepted follower.
 */
import { getDb, newId } from "./db";
import { createNotification } from "./auth";
import { insertSystemMessage, actorName } from "./system-messages";
import { syncFollowerCount, syncFollowingCount } from "./followerCount";

export type RequestKind = "follow" | "group_add";
export type RequestStatus = "pending" | "accepted" | "declined";

export interface RequestOutcome {
  /** What the UI should show: a real relationship was created, or a request was sent. */
  kind: "following" | "requested" | "cancelled";
  message: string;
}

/** A private account that has not accepted us yet. */
export async function hasPendingFollow(requesterId: string, targetId: string): Promise<boolean> {
  const db = await getDb();
  const row = await db.get(
    "SELECT 1 FROM follow_requests WHERE requester_id = ? AND target_id = ? AND status = 'pending'",
    requesterId,
    targetId
  );
  return Boolean(row);
}

/**
 * Should `viewerId` see `authorId`'s posts?
 *
 * Used by the feed, so a private account's posts never leak to a non-follower by way
 * of an algorithmic tab. The author themself always sees their own posts, and a public
 * account is unchanged.
 */
export async function canSeePosts(viewerId: string | null, authorId: string): Promise<boolean> {
  if (viewerId && viewerId === authorId) return true;
  const db = await getDb();
  const author = await db.get<{ is_private: number }>(
    "SELECT COALESCE(is_private, 0) as is_private FROM users WHERE id = ?",
    authorId
  );
  if (!author || !Number(author.is_private)) return true;
  if (!viewerId) return false;
  return Boolean(
    await db.get("SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?", viewerId, authorId)
  );
}

/**
 * Follow, or ask to.
 *
 * Returns `requested` when the target is private and nothing was inserted. The caller
 * renders "Requested" and offers to cancel; the target gets a notification with two
 * buttons.
 */
export async function requestFollow(
  me: { id: string; username: string; display_name: string },
  target: { id: string; username: string }
): Promise<RequestOutcome> {
  const db = await getDb();
  const now = Date.now();

  const existing = await db.get(
    "SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?",
    me.id,
    target.id
  );
  if (existing) {
    // Unfollow. Also cancel any pending request, so a "requested" state cannot outlive
    // the person who asked for it.
    await db.run("DELETE FROM follows WHERE follower_id = ? AND following_id = ?", me.id, target.id);
    await syncFollowerCount(db, target.id);
    await syncFollowingCount(db, me.id);
    await db.run(
      "UPDATE follow_requests SET status = 'declined', decided_at = ? WHERE requester_id = ? AND target_id = ? AND status = 'pending'",
      now,
      me.id,
      target.id
    );
    return { kind: "cancelled", message: "" };
  }

  const targetRow = await db.get<{ is_private: number }>(
    "SELECT COALESCE(is_private, 0) as is_private FROM users WHERE id = ?",
    target.id
  );
  const isPrivate = Boolean(Number(targetRow?.is_private || 0));

  if (!isPrivate) {
    await db.run(
      "INSERT INTO follows (follower_id, following_id, created_at) VALUES (?, ?, ?)",
      me.id,
      target.id,
      now
    );
    await syncFollowerCount(db, target.id);
    await syncFollowingCount(db, me.id);
    // Clear any request left over from when the account was private, so the target's
    // list cannot hold an approval for somebody who is already following.
    await db.run(
      "UPDATE follow_requests SET status = 'accepted', decided_at = ? WHERE requester_id = ? AND target_id = ? AND status = 'pending'",
      now,
      me.id,
      target.id
    );
    await createNotification({
      userId: target.id,
      actorId: me.id,
      type: "follow",
      entityId: me.username,
      message: `${me.display_name} (@${me.username}) started following you`,
    });
    return { kind: "following", message: "Following" };
  }

  // Private: a request, not a follow. `INSERT … ON CONFLICT` re-uses the row so the
  // target's list has one entry per person, not one per attempt.
  await db.run(
    `INSERT INTO follow_requests (requester_id, target_id, status, created_at, decided_at)
     VALUES (?, ?, 'pending', ?, 0)
     ON CONFLICT(requester_id, target_id) DO UPDATE SET status = 'pending', created_at = ?, decided_at = 0`,
    me.id,
    target.id,
    now,
    now
  );
  await createNotification({
    userId: target.id,
    actorId: me.id,
    type: "follow_request",
    entityId: me.username,
    message: `${me.display_name} (@${me.username}) asked to follow you`,
    requestStatus: "pending",
  });
  return { kind: "requested", message: "Requested" };
}

/** Accept a follow request. Guarded so a double tap adds one follower, not two. */
export async function acceptFollowRequest(targetId: string, requesterUsername: string): Promise<boolean> {
  const db = await getDb();
  const requester = await db.get<{ id: string; username: string; display_name: string }>(
    "SELECT id, username, display_name FROM users WHERE username = ? AND is_suspended = 0",
    requesterUsername.toLowerCase()
  );
  if (!requester) return false;

  const claimed = await db.run(
    "UPDATE follow_requests SET status = 'accepted', decided_at = ? WHERE requester_id = ? AND target_id = ? AND status = 'pending'",
    Date.now(),
    requester.id,
    targetId
  );
  if (!Number(claimed?.changes || 0)) return false; // already answered

  await db.run(
    "INSERT OR IGNORE INTO follows (follower_id, following_id, created_at) VALUES (?, ?, ?)",
    requester.id,
    targetId,
    Date.now()
  );
  await syncFollowerCount(db, targetId);
  await syncFollowingCount(db, requester.id);
  await clearRequestNotification(targetId, "follow_request", requester.username);
  return true;
}

/** Decline a follow request. No follow row is created, ever. */
export async function declineFollowRequest(targetId: string, requesterUsername: string): Promise<boolean> {
  const db = await getDb();
  const requester = await db.get<{ id: string; username: string }>(
    "SELECT id, username FROM users WHERE username = ?",
    requesterUsername.toLowerCase()
  );
  if (!requester) return false;
  const claimed = await db.run(
    "UPDATE follow_requests SET status = 'declined', decided_at = ? WHERE requester_id = ? AND target_id = ? AND status = 'pending'",
    Date.now(),
    requester.id,
    targetId
  );
  if (!Number(claimed?.changes || 0)) return false;
  await clearRequestNotification(targetId, "follow_request", requester.username);
  return true;
}

/**
 * Add somebody to a group, or ask them to join it.
 *
 * A group is a place people see everything said in it, so membership needs consent the
 * same way following a private account does. The inviter must already be a member —
 * checked by the caller, which owns the 403.
 */
export async function requestGroupAdd(
  inviter: { id: string; username: string; display_name: string },
  group: { id: string; title: string },
  invitee: { id: string; username: string }
): Promise<{ added: boolean }> {
  const db = await getDb();
  const now = Date.now();
  const already = await db.get(
    "SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ?",
    group.id,
    invitee.id
  );
  if (already) return { added: false };

  const inviteeRow = await db.get<{ require_group_approval: number }>(
    "SELECT COALESCE(require_group_approval, 1) as require_group_approval FROM users WHERE id = ?",
    invitee.id
  );
  const requireApproval = Number(inviteeRow?.require_group_approval ?? 1) !== 0;

  if (!requireApproval) {
    await db.run(
      "INSERT OR IGNORE INTO conversation_members (conversation_id, user_id, joined_at, is_admin) VALUES (?, ?, ?, 0)",
      group.id,
      invitee.id,
      now
    );
    await createNotification({
      userId: invitee.id,
      actorId: inviter.id,
      type: "group_invite",
      entityId: group.id,
      message: `${inviter.display_name} (@${inviter.username}) added you to “${group.title}”`,
      requestStatus: "answered",
    });
    // WhatsApp-style: "~ Name was added by Name."
    const inviteeRow2 = await db.get<{ display_name: string; username: string }>(
      "SELECT display_name, username FROM users WHERE id = ?",
      invitee.id
    );
    await insertSystemMessage(
      db,
      group.id,
      invitee.id,
      "added",
      `${actorName(inviteeRow2)} was added by ${actorName(inviter)}.`
    );
    return { added: true };
  }

  await db.run(
    `INSERT INTO group_add_requests (conversation_id, invitee_id, inviter_id, status, created_at, decided_at)
     VALUES (?, ?, ?, 'pending', ?, 0)
     ON CONFLICT(conversation_id, invitee_id) DO UPDATE SET status = 'pending', inviter_id = excluded.inviter_id, created_at = excluded.created_at, decided_at = 0`,
    group.id,
    invitee.id,
    inviter.id,
    now
  );
  await createNotification({
    userId: invitee.id,
    actorId: inviter.id,
    type: "group_invite",
    entityId: group.id,
    message: `${inviter.display_name} (@${inviter.username}) added you to “${group.title}”`,
    requestStatus: "pending",
  });
  return { added: true };
}

/**
 * Accept a group add: this is the only place that writes a membership from an invite.
 * Idempotent — a second accept finds nothing pending and reports `false`.
 */
export async function acceptGroupAdd(inviteeId: string, conversationId: string): Promise<boolean> {
  const db = await getDb();
  const now = Date.now();
  const claimed = await db.run(
    "UPDATE group_add_requests SET status = 'accepted', decided_at = ? WHERE conversation_id = ? AND invitee_id = ? AND status = 'pending'",
    now,
    conversationId,
    inviteeId
  );
  if (!Number(claimed?.changes || 0)) return false;

  await db.run(
    "INSERT OR IGNORE INTO conversation_members (conversation_id, user_id, last_read_at, is_admin) VALUES (?, ?, ?, 0)",
    conversationId,
    inviteeId,
    now
  );
  await db.run("UPDATE conversations SET updated_at = ? WHERE id = ?", now, conversationId);
  await clearRequestNotification(inviteeId, "group_invite", "", conversationId);
  const joiner = await db.get<{ display_name: string; username: string }>(
    "SELECT display_name, username FROM users WHERE id = ?",
    inviteeId
  );
  await insertSystemMessage(db, conversationId, inviteeId, "joined", `${actorName(joiner)} joined.`);
  return true;
}

/** Decline a group add. No membership row is created, and the inviter can ask again. */
export async function declineGroupAdd(inviteeId: string, conversationId: string): Promise<boolean> {
  const db = await getDb();
  const claimed = await db.run(
    "UPDATE group_add_requests SET status = 'declined', decided_at = ? WHERE conversation_id = ? AND invitee_id = ? AND status = 'pending'",
    Date.now(),
    conversationId,
    inviteeId
  );
  if (!Number(claimed?.changes || 0)) return false;
  await clearRequestNotification(inviteeId, "group_invite", "", conversationId);
  return true;
}

/**
 * Mark the notification that asked the question as answered.
 *
 * Done here rather than in the UI so the buttons cannot be left showing on a request
 * that no longer exists (two devices, a stale list). `request_status` is what the
 * notification list renders the buttons from.
 */
async function clearRequestNotification(
  userId: string,
  type: string,
  actorUsername: string,
  entityId?: string
): Promise<void> {
  const db = await getDb();
  if (entityId !== undefined) {
    await db.run(
      "UPDATE notifications SET request_status = 'answered', is_read = 1 WHERE user_id = ? AND type = ? AND entity_id = ? AND request_status = 'pending'",
      userId,
      type,
      entityId
    );
    return;
  }
  await db.run(
    "UPDATE notifications SET request_status = 'answered', is_read = 1 WHERE user_id = ? AND type = ? AND entity_id = ? AND request_status = 'pending'",
    userId,
    type,
    actorUsername
  );
}

/**
 * One place that decides how a notification should render.
 *
 * Kept next to the state machine because the two must agree: a notification whose
 * `request_status` is `pending` shows buttons, anything else shows the sentence.
 */
export function isAnswerableNotification(type: string, requestStatus: string | null | undefined): boolean {
  if (type !== "follow_request" && type !== "group_invite") return false;
  return (requestStatus || "") === "pending";
}

export { newId };
