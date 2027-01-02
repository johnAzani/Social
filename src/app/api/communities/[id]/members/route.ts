import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser, logAudit } from "@/lib/auth";
import { canAdminCircle, canManageCircle, getCircleSnapshot, type CircleRole } from "@/lib/circles";
import { syncCommunityMemberCount } from "@/lib/communityMemberCount";

type Ctx = { params: Promise<{ id: string }> };
const VALID_ROLES = new Set<CircleRole>(["admin", "moderator", "member"]);

export async function GET(_req: Request, context: Ctx) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await context.params;
  const db = await getDb();
  const access = await getCircleSnapshot(db, id, user.id);
  if (!access) return NextResponse.json({ error: "Circle not found" }, { status: 404 });
  if (!access.is_member) return NextResponse.json({ error: "Join this Circle to view its member list." }, { status: 403 });

  const members = await db.all<Record<string, unknown>>(
    `SELECT cm.user_id, cm.role, cm.joined_at, u.username, u.display_name, u.avatar_url, u.is_verified
     FROM community_members cm JOIN users u ON u.id = cm.user_id
     WHERE cm.community_id = ?
     ORDER BY CASE cm.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 WHEN 'moderator' THEN 2 ELSE 3 END,
              cm.joined_at ASC
     LIMIT 200`,
    id
  );
  if (!members.some((member) => String(member.user_id) === access.owner_id)) {
    const owner = await db.get<Record<string, unknown>>(
      `SELECT id as user_id, 'owner' as role, 0 as joined_at, username, display_name, avatar_url, is_verified
       FROM users WHERE id = ?`,
      access.owner_id
    );
    if (owner) members.unshift(owner);
  }
  const bans = canAdminCircle(access.role)
    ? await db.all<Record<string, unknown>>(
        `SELECT cb.user_id, cb.reason, cb.created_at, u.username, u.display_name, u.avatar_url
         FROM community_bans cb JOIN users u ON u.id = cb.user_id
         WHERE cb.community_id = ? ORDER BY cb.created_at DESC LIMIT 200`,
        id
      )
    : [];
  return NextResponse.json({ members, bans, my_role: access.role, can_manage: canManageCircle(access.role) });
}

export async function PATCH(req: Request, context: Ctx) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await context.params;
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid member action" }, { status: 400 });
  const targetId = String(body.user_id || "").trim();
  const action = String(body.action || "role");
  if (!targetId) return NextResponse.json({ error: "Choose a Circle member." }, { status: 400 });

  const db = await getDb();
  const access = await getCircleSnapshot(db, id, user.id);
  if (!access || access.archived_at > 0) return NextResponse.json({ error: "Circle not found" }, { status: 404 });
  if (!canManageCircle(access.role)) return NextResponse.json({ error: "Only Circle moderators and admins can manage members." }, { status: 403 });
  if (targetId === access.owner_id) return NextResponse.json({ error: "The Circle owner cannot be changed here. Transfer ownership first." }, { status: 409 });

  const target = await db.get<{ role: string }>(
    "SELECT role FROM community_members WHERE community_id = ? AND user_id = ?",
    id,
    targetId
  );
  const targetRole = target?.role || "";
  if (action === "unban") {
    if (!canAdminCircle(access.role)) return NextResponse.json({ error: "Only Circle owners and admins can lift a ban." }, { status: 403 });
    await db.run("DELETE FROM community_bans WHERE community_id = ? AND user_id = ?", id, targetId);
    await logAudit(user.id, "circle.member_unban", "community", id, targetId);
    return NextResponse.json({ ok: true, unbanned: true });
  }

  if (action === "remove" || action === "ban") {
    if (!targetRole) return NextResponse.json({ error: "That person is not a Circle member." }, { status: 404 });
    if (targetRole === "owner" || (targetRole === "admin" && access.role !== "owner")) {
      return NextResponse.json({ error: "You cannot remove a Circle member with an equal or higher role." }, { status: 403 });
    }
    if (action === "ban" && !canAdminCircle(access.role)) {
      return NextResponse.json({ error: "Only Circle owners and admins can block someone from rejoining." }, { status: 403 });
    }
    if (targetRole === "admin" && access.role !== "owner") return NextResponse.json({ error: "Only the owner can remove an admin." }, { status: 403 });
    if (action === "ban") {
      await db.run(
        `INSERT INTO community_bans (community_id, user_id, actor_id, reason, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(community_id, user_id) DO UPDATE SET actor_id = excluded.actor_id, reason = excluded.reason, created_at = excluded.created_at`,
        id,
        targetId,
        user.id,
        String(body.reason || "").trim().slice(0, 300),
        Date.now()
      );
    }
    await db.run("DELETE FROM community_members WHERE community_id = ? AND user_id = ?", id, targetId);
    await syncCommunityMemberCount(db, id);
    await logAudit(user.id, action === "ban" ? "circle.member_ban" : "circle.member_remove", "community", id, targetId);
    return NextResponse.json({ ok: true, removed: true, banned: action === "ban" });
  }

  if (action !== "role") return NextResponse.json({ error: "Unknown Circle member action." }, { status: 400 });
  if (!canAdminCircle(access.role)) return NextResponse.json({ error: "Only Circle owners and admins can change roles." }, { status: 403 });
  const nextRole = String(body.role || "") as CircleRole;
  if (!VALID_ROLES.has(nextRole)) return NextResponse.json({ error: "Choose a valid Circle role." }, { status: 400 });
  if (!targetRole) return NextResponse.json({ error: "That person is not a Circle member." }, { status: 404 });
  if (targetRole === "admin" && access.role !== "owner") return NextResponse.json({ error: "Only the owner can change an admin's role." }, { status: 403 });
  if (nextRole === "admin" && access.role !== "owner") return NextResponse.json({ error: "Only the owner can appoint an admin." }, { status: 403 });
  await db.run("UPDATE community_members SET role = ? WHERE community_id = ? AND user_id = ?", nextRole, id, targetId);
  await logAudit(user.id, "circle.member_role", "community", id, `${targetId}:${nextRole}`);
  return NextResponse.json({ ok: true, role: nextRole });
}
