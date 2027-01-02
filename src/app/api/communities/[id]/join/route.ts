import { NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";
import { createNotification, getCurrentUser, logAudit } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { getCircleSnapshot } from "@/lib/circles";
import { syncCommunityMemberCount } from "@/lib/communityMemberCount";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, context: Ctx) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await context.params;
  const body = await req.json().catch(() => ({}));
  const action = body?.action === "leave" ? "leave" : "join";
  const db = await getDb();
  const circle = await db.get<{ id: string; name: string; archived_at: number }>(
    "SELECT id, name, COALESCE(archived_at, 0) as archived_at FROM communities WHERE id = ?",
    id
  );
  if (!circle || Number(circle.archived_at) > 0) return NextResponse.json({ error: "Circle not found" }, { status: 404 });
  const access = await getCircleSnapshot(db, id, user.id);
  if (!access) return NextResponse.json({ error: "Circle not found" }, { status: 404 });

  if (action === "leave") {
    if (access.role === "owner") return NextResponse.json({ error: "Transfer Circle ownership before leaving." }, { status: 409 });
    if (!access.is_member) {
      if (access.pending_request) {
        await db.run("UPDATE community_requests SET status = 'cancelled', updated_at = ? WHERE id = ? AND user_id = ? AND status = 'pending'", Date.now(), access.pending_request, user.id);
        return NextResponse.json({ joined: false, request_cancelled: true });
      }
      return NextResponse.json({ joined: false, already_left: true });
    }
    await db.run("DELETE FROM community_members WHERE community_id = ? AND user_id = ?", id, user.id);
    await syncCommunityMemberCount(db, id);
    await logAudit(user.id, "circle.leave", "community", id);
    return NextResponse.json({ joined: false });
  }

  if (access.is_member) return NextResponse.json({ joined: true, already_member: true });
  const banned = await db.get("SELECT 1 FROM community_bans WHERE community_id = ? AND user_id = ?", id, user.id);
  if (banned) return NextResponse.json({ error: "You cannot join this Circle." }, { status: 403 });
  if (Number(circle.archived_at) > 0) return NextResponse.json({ error: "This Circle is archived." }, { status: 410 });

  if (access.pending_invite) {
    return NextResponse.json({ error: "Accept your Circle invitation from Notifications to join." }, { status: 409, headers: { "Cache-Control": "no-store" } });
  }

  if (access.join_policy === "invite") {
    return NextResponse.json({ error: "This Circle is invite-only." }, { status: 403 });
  }

  if (access.join_policy === "open") {
    const now = Date.now();
    await db.run(
      "INSERT OR IGNORE INTO community_members (community_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)",
      id,
      user.id,
      now
    );
    await syncCommunityMemberCount(db, id);
    await logAudit(user.id, "circle.join", "community", id);
    return NextResponse.json({ joined: true });
  }

  const limit = await rateLimit(`circle-request:${id}:${user.id}`, 3, 24 * 60 * 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "You have sent several requests to this Circle recently. Please wait before trying again.", retry_after: limit.retryAfterSeconds },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
    );
  }
  const pending = await db.get<{ id: string }>(
    "SELECT id FROM community_requests WHERE community_id = ? AND user_id = ? AND request_type = 'join' AND status = 'pending'",
    id,
    user.id
  );
  if (pending) return NextResponse.json({ joined: false, requested: true, request_id: pending.id });

  const requestId = newId("crq");
  const now = Date.now();
  try {
    await db.run(
      `INSERT INTO community_requests (id, community_id, user_id, request_type, status, created_at, updated_at)
       VALUES (?, ?, ?, 'join', 'pending', ?, ?)`,
      requestId,
      id,
      user.id,
      now,
      now
    );
  } catch {
    const raced = await db.get<{ id: string }>(
      "SELECT id FROM community_requests WHERE community_id = ? AND user_id = ? AND request_type = 'join' AND status = 'pending'",
      id,
      user.id
    );
    if (raced) return NextResponse.json({ joined: false, requested: true, request_id: raced.id });
    throw new Error("Could not save the Circle request");
  }

  const managers = await db.all<{ user_id: string }>(
    `SELECT user_id FROM community_members WHERE community_id = ? AND role IN ('owner', 'admin', 'moderator')
     UNION SELECT owner_id FROM communities WHERE id = ? LIMIT 50`,
    id,
    id
  );
  await Promise.allSettled(
    managers
      .map((row) => row.user_id)
      .filter((recipient) => recipient !== user.id)
      .map((recipient) =>
        createNotification({
          userId: recipient,
          actorId: user.id,
          type: "circle_join_request",
          entityId: requestId,
          message: `${user.display_name || user.username} asked to join ${circle.name}.`,
          requestStatus: "pending",
          pushUrl: `/?circles=1&circleRequest=${encodeURIComponent(requestId)}`,
        })
      )
  );
  await logAudit(user.id, "circle.request_join", "community", id);
  return NextResponse.json({ joined: false, requested: true, request_id: requestId }, { status: 202 });
}
