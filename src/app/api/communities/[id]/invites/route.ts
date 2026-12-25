import { NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";
import { createNotification, getCurrentUser, logAudit } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { canManageCircle, getCircleSnapshot } from "@/lib/circles";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, context: Ctx) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await context.params;
  const body = await req.json().catch(() => ({})) as { usernames?: unknown; username?: unknown };
  const raw: unknown[] = Array.isArray(body.usernames) ? body.usernames : [body.username];
  const usernames: string[] = Array.from(new Set(raw
    .filter((value: unknown): value is string => typeof value === "string")
    .map((value) => value.trim().toLowerCase().replace(/^@/, ""))
    .filter(Boolean)));
  if (usernames.length === 0 || usernames.length > 25) {
    return NextResponse.json({ error: "Choose between 1 and 25 people to invite." }, { status: 400 });
  }

  const db = await getDb();
  const access = await getCircleSnapshot(db, id, user.id);
  if (!access || access.archived_at > 0) return NextResponse.json({ error: "Circle not found" }, { status: 404 });
  if (!canManageCircle(access.role)) return NextResponse.json({ error: "Only Circle moderators and admins can invite members." }, { status: 403 });

  const limit = await rateLimit(`circle-invite:${user.id}`, 40, 60 * 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "You've sent several Circle invitations recently. Try again later.", retry_after: limit.retryAfterSeconds },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
    );
  }

  const circle = await db.get<{ name: string }>("SELECT name FROM communities WHERE id = ?", id);
  const invited: string[] = [];
  const skipped: Array<{ username: string; reason: string }> = [];
  const now = Date.now();
  for (const username of usernames) {
    if (username === user.username.toLowerCase()) {
      skipped.push({ username, reason: "You are already a member." });
      continue;
    }
    const target = await db.get<{ id: string; username: string; display_name: string }>(
      "SELECT id, username, display_name FROM users WHERE lower(username) = ? AND is_suspended = 0",
      username
    );
    if (!target) {
      skipped.push({ username, reason: "Account not found." });
      continue;
    }
    const blocked = await db.get(
      `SELECT 1 FROM blocked_users WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)`,
      user.id,
      target.id,
      target.id,
      user.id
    );
    if (blocked) {
      skipped.push({ username, reason: "This person cannot be invited." });
      continue;
    }
    const banned = await db.get("SELECT 1 FROM community_bans WHERE community_id = ? AND user_id = ?", id, target.id);
    if (banned) {
      skipped.push({ username: target.username, reason: "This person is blocked from the Circle." });
      continue;
    }
    const member = await db.get("SELECT 1 FROM community_members WHERE community_id = ? AND user_id = ?", id, target.id);
    if (member || target.id === access.owner_id) {
      skipped.push({ username: target.username, reason: "Already a member." });
      continue;
    }
    const existing = await db.get<{ id: string }>(
      "SELECT id FROM community_requests WHERE community_id = ? AND user_id = ? AND request_type = 'invite' AND status = 'pending'",
      id,
      target.id
    );
    if (existing) {
      skipped.push({ username: target.username, reason: "Invitation already pending." });
      continue;
    }

    const requestId = newId("crq");
    try {
      await db.run(
        `INSERT INTO community_requests (id, community_id, user_id, request_type, status, created_at, updated_at)
         VALUES (?, ?, ?, 'invite', 'pending', ?, ?)`,
        requestId,
        id,
        target.id,
        now,
        now
      );
    } catch {
      skipped.push({ username: target.username, reason: "Invitation already pending." });
      continue;
    }
    await createNotification({
      userId: target.id,
      actorId: user.id,
      type: "circle_invite",
      entityId: requestId,
      message: `${user.display_name || user.username} invited you to join ${circle?.name || "a Circle"}.`,
      requestStatus: "pending",
      pushUrl: "/?circles=1",
    });
    invited.push(target.username);
  }

  await logAudit(user.id, "circle.invite", "community", id, `invited=${invited.length}`);
  return NextResponse.json({ invited, skipped }, { status: 201 });
}
