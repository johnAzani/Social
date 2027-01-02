import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { logEvent } from "@/lib/analytics";
import { hasPendingFollow, requestFollow } from "@/lib/requests";
import { syncFollowerCount, syncFollowingCount } from "@/lib/followerCount";

/**
 * Follow someone, or ask to.
 *
 * Behaviour depends on the target's `is_private`, which the Settings screen already
 * offers and which until now gated nothing:
 *
 *  - public  → insert the `follows` row immediately (the old behaviour, unchanged);
 *  - private → write a `follow_requests` row and notify the target, who answers from
 *              Activity. Responds `{ following: false, requested: true }` so the button
 *              can say "Requested" instead of pretending they are followed.
 *
 * `DELETE` withdraws a pending request (or unfollows). Delted separately rather than
 * inferred, because "cancel my request" and "unfollow" both need to work from the same
 * button depending on what it is currently showing.
 */
export async function POST(_req: Request, context: { params: Promise<{ username: string }> }) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { username } = await context.params;
  const db = await getDb();
  const target = await db.get<{ id: string; username: string; display_name: string }>(
    "SELECT id, username, display_name FROM users WHERE username = ? AND is_suspended = 0",
    username.toLowerCase()
  );

  if (!target) return NextResponse.json({ error: "User not found" }, { status: 404 });
  if (target.id === me.id) return NextResponse.json({ error: "You cannot follow yourself" }, { status: 400 });

  // A blocked pair must not be able to poke each other: following would deliver a
  // request notification to somebody who has explicitly said they do not want contact.
  const blocked = await db.get(
    "SELECT 1 FROM blocked_users WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)",
    me.id,
    target.id,
    target.id,
    me.id
  );
  if (blocked) return NextResponse.json({ error: "You cannot follow this account" }, { status: 403 });

  const outcome = await requestFollow(me, target);

  if (outcome.kind === "following") {
    // Funnel marker: "first follow" is the step right after signup.
    void logEvent(me.id, "follow_created");
    return NextResponse.json({ following: true, requested: false });
  }
  if (outcome.kind === "requested") {
    void logEvent(me.id, "follow_requested");
    return NextResponse.json({ following: false, requested: true });
  }
  return NextResponse.json({ following: false, requested: false });
}

/** Explicitly withdraw a pending request, or unfollow. */
export async function DELETE(_req: Request, context: { params: Promise<{ username: string }> }) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { username } = await context.params;
  const db = await getDb();
  const target = await db.get<{ id: string }>(
    "SELECT id FROM users WHERE username = ?",
    username.toLowerCase()
  );
  if (!target) return NextResponse.json({ error: "User not found" }, { status: 404 });

  const pending = await hasPendingFollow(me.id, target.id);
  await db.run("DELETE FROM follows WHERE follower_id = ? AND following_id = ?", me.id, target.id);
  await syncFollowerCount(db, target.id);
  await syncFollowingCount(db, me.id);
  if (pending) {
    await db.run(
      "UPDATE follow_requests SET status = 'declined', decided_at = ? WHERE requester_id = ? AND target_id = ? AND status = 'pending'",
      Date.now(),
      me.id,
      target.id
    );
    // The target's notification must stop offering buttons for a request that is gone.
    await db.run(
      "UPDATE notifications SET request_status = 'answered', is_read = 1 WHERE user_id = ? AND type = 'follow_request' AND entity_id = ? AND request_status = 'pending'",
      target.id,
      me.username
    );
  }
  return NextResponse.json({ following: false, requested: false });
}
