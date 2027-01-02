import { NextResponse } from "next/server";
import crypto from "node:crypto";
import { getDb } from "@/lib/db";
import { createNotification, getCurrentUser, logAudit } from "@/lib/auth";
import { canManageCircle, getCircleSnapshot } from "@/lib/circles";
import { syncCommunityMemberCount } from "@/lib/communityMemberCount";

type Ctx = { params: Promise<{ requestId: string }> };

async function answer(req: Request, context: Ctx, accepted: boolean) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { requestId } = await context.params;
  const db = await getDb();
  const request = await db.get<{
    id: string;
    community_id: string;
    user_id: string;
    request_type: "join" | "invite";
    status: string;
  }>(
    "SELECT id, community_id, user_id, request_type, status FROM community_requests WHERE id = ?",
    requestId
  );
  if (!request) return NextResponse.json({ error: "Circle request not found" }, { status: 404 });
  if (request.status !== "pending") return NextResponse.json({ ok: false, message: "Already answered" });

  const circle = await db.get<{ name: string; archived_at: number; owner_id: string }>(
    "SELECT name, COALESCE(archived_at, 0) as archived_at, owner_id FROM communities WHERE id = ?",
    request.community_id
  );
  if (!circle) return NextResponse.json({ error: "Circle not found" }, { status: 404 });
  if (Number(circle.archived_at) > 0 && accepted) return NextResponse.json({ error: "This Circle is archived." }, { status: 410 });

  if (request.request_type === "invite") {
    if (request.user_id !== user.id) return NextResponse.json({ error: "This invitation is not for you." }, { status: 403 });
    const banned = await db.get("SELECT 1 FROM community_bans WHERE community_id = ? AND user_id = ?", request.community_id, user.id);
    if (accepted && banned) return NextResponse.json({ error: "You cannot join this Circle." }, { status: 403 });
  } else {
    if (accepted) {
      const access = await getCircleSnapshot(db, request.community_id, user.id);
      if (!access || !canManageCircle(access.role)) return NextResponse.json({ error: "Only Circle moderators and admins can approve join requests." }, { status: 403 });
      const banned = await db.get("SELECT 1 FROM community_bans WHERE community_id = ? AND user_id = ?", request.community_id, request.user_id);
      if (banned) return NextResponse.json({ error: "This person is blocked from the Circle." }, { status: 409 });
    } else {
      // A join request can be declined only by someone with Circle moderation authority,
      // or cancelled by its author from the Circle page.
      const access = await getCircleSnapshot(db, request.community_id, user.id);
      const isRequester = request.user_id === user.id;
      if (!isRequester && (!access || !canManageCircle(access.role))) {
        return NextResponse.json({ error: "Only Circle moderators and admins can decline this request." }, { status: 403 });
      }
    }
  }

  const nextStatus = accepted ? "accepted" : request.request_type === "join" && request.user_id === user.id ? "cancelled" : "declined";
  const now = Date.now();
  const token = crypto.randomBytes(16).toString("hex");
  const statements: Array<{ sql: string; params: Array<string | number> }> = [
    {
      sql: `UPDATE community_requests SET status = ?, updated_at = ?, acted_by = ?, decision_token = ?
            WHERE id = ? AND status = 'pending'`,
      params: [nextStatus, now, user.id, token, requestId],
    },
  ];
  if (accepted) {
    statements.push({
      sql: `INSERT OR IGNORE INTO community_members (community_id, user_id, role, joined_at)
            SELECT community_id, user_id, 'member', ? FROM community_requests
            WHERE id = ? AND status = 'accepted' AND decision_token = ?`,
      params: [now, requestId, token],
    });
  }
  const result = await db.batch(statements);
  if (!result[0]?.changes) return NextResponse.json({ ok: false, message: "Already answered" });
  if (accepted) await syncCommunityMemberCount(db, request.community_id);

  const notificationType = request.request_type === "invite" ? "circle_invite" : "circle_join_request";
  if (request.request_type === "invite") {
    await db.run(
      "UPDATE notifications SET request_status = 'answered', is_read = 1 WHERE user_id = ? AND type = ? AND entity_id = ? AND request_status = 'pending'",
      user.id,
      notificationType,
      requestId
    );
    const inviter = await db.get<{ actor_id: string }>(
      "SELECT actor_id FROM notifications WHERE user_id = ? AND type = ? AND entity_id = ? ORDER BY created_at DESC LIMIT 1",
      user.id,
      notificationType,
      requestId
    );
    if (accepted && inviter?.actor_id) {
      await createNotification({
        userId: inviter.actor_id,
        actorId: user.id,
        type: "circle_member_joined",
        entityId: request.community_id,
        message: `${user.display_name || user.username} accepted your invitation to ${circle.name}.`,
        pushUrl: "/?circles=1",
      });
    }
  } else {
    if (nextStatus === "cancelled") {
      await db.run(
        "UPDATE notifications SET request_status = 'answered', is_read = 1 WHERE type = ? AND entity_id = ? AND request_status = 'pending'",
        notificationType,
        requestId
      );
    } else {
      const managers = await db.all<{ user_id: string }>(
        `SELECT user_id FROM community_members WHERE community_id = ? AND role IN ('owner', 'admin', 'moderator')
         UNION SELECT owner_id FROM communities WHERE id = ? LIMIT 50`,
        request.community_id,
        request.community_id
      );
      await Promise.allSettled(managers.map((manager) =>
        db.run(
          "UPDATE notifications SET request_status = 'answered', is_read = 1 WHERE user_id = ? AND type = ? AND entity_id = ? AND request_status = 'pending'",
          manager.user_id,
          notificationType,
          requestId
        )
      ));
      await createNotification({
        userId: request.user_id,
        actorId: user.id,
        type: accepted ? "circle_join_accepted" : "circle_join_declined",
        entityId: request.community_id,
        message: accepted ? `Your request to join ${circle.name} was approved.` : `Your request to join ${circle.name} was declined.`,
        pushUrl: "/?circles=1",
      });
    }
  }
  await logAudit(user.id, `circle.request_${nextStatus}`, "community_request", requestId, request.community_id);
  return NextResponse.json({ ok: true, accepted, status: nextStatus, community_id: request.community_id });
}

export async function GET(_req: Request, context: Ctx) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { requestId } = await context.params;
  const db = await getDb();
  const request = await db.get<{
    id: string;
    community_id: string;
    user_id: string;
    request_type: "join" | "invite";
    status: string;
  }>(
    "SELECT id, community_id, user_id, request_type, status FROM community_requests WHERE id = ?",
    requestId
  );
  if (!request || request.request_type !== "join") {
    return NextResponse.json({ error: "Circle join request not found" }, { status: 404 });
  }
  const access = await getCircleSnapshot(db, request.community_id, user.id);
  if (!access || !canManageCircle(access.role)) {
    return NextResponse.json({ error: "Only Circle moderators and admins can review join requests." }, { status: 403 });
  }
  return NextResponse.json({
    request: {
      id: request.id,
      community_id: request.community_id,
      request_type: request.request_type,
      status: request.status,
    },
  });
}

export async function POST(req: Request, context: Ctx) {
  return answer(req, context, true);
}

export async function DELETE(req: Request, context: Ctx) {
  return answer(req, context, false);
}
