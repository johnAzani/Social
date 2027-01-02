import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser, logAudit } from "@/lib/auth";
import { canAdminCircle, getCircleSnapshot, normalizeCircleJoinPolicy, normalizeCircleVisibility, validateCircleImageUrl } from "@/lib/circles";
import { syncCommunityMemberCount } from "@/lib/communityMemberCount";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, context: Ctx) {
  const { id } = await context.params;
  const user = await getCurrentUser();
  const db = await getDb();
  const access = await getCircleSnapshot(db, id, user?.id);
  if (!access) return NextResponse.json({ error: "Circle not found" }, { status: 404 });

  const knownToViewer = access.visibility !== "private" || access.is_member || Boolean(access.pending_invite || access.pending_request);
  if (!knownToViewer || (access.archived_at > 0 && !access.is_member)) {
    return NextResponse.json({ error: "Circle not found" }, { status: 404 });
  }

  const circle = await db.get<Record<string, unknown>>(
    `SELECT c.id, c.slug, c.name, c.description, c.category, c.rules, c.avatar_url, c.cover_url,
            c.owner_id, c.created_at, COALESCE(c.archived_at, 0) as archived_at,
            COALESCE(c.visibility, CASE WHEN COALESCE(c.is_private, 0) = 1 THEN 'private' ELSE 'public' END) as visibility,
            COALESCE(c.join_policy, CASE WHEN COALESCE(c.is_private, 0) = 1 THEN 'approval' ELSE 'open' END) as join_policy,
            u.username as owner_username, u.display_name as owner_name, u.avatar_url as owner_avatar,
            (SELECT COUNT(*) FROM community_members cm WHERE cm.community_id = c.id) as member_count,
            (SELECT COUNT(*) FROM posts p WHERE p.community_id = c.id AND COALESCE(p.flagged_at, 0) = 0 AND COALESCE(p.circle_hidden_at, 0) = 0
              AND (COALESCE(c.visibility, CASE WHEN COALESCE(c.is_private, 0) = 1 THEN 'private' ELSE 'public' END) = 'public' OR c.owner_id = ?
                   OR EXISTS (SELECT 1 FROM community_members cm2 WHERE cm2.community_id = c.id AND cm2.user_id = ?)
                   OR (COALESCE(c.visibility, CASE WHEN COALESCE(c.is_private, 0) = 1 THEN 'private' ELSE 'public' END) = 'hybrid' AND COALESCE(p.community_visibility, 'public') = 'public'))
            ) as post_count,
            (SELECT COUNT(*) FROM community_requests cr WHERE cr.community_id = c.id AND cr.request_type = 'join' AND cr.status = 'pending') as pending_request_count
     FROM communities c JOIN users u ON u.id = c.owner_id WHERE c.id = ?`,
    user?.id || "",
    user?.id || "",
    id
  );
  if (!circle) return NextResponse.json({ error: "Circle not found" }, { status: 404 });
  return NextResponse.json({
    circle: {
      ...circle,
      visibility: access.visibility,
      join_policy: access.join_policy,
      is_member: access.is_member,
      member_role: access.role || "",
      pending_request: access.pending_request,
      pending_invite: access.pending_invite,
      can_view_member_posts: access.is_member,
      can_manage: canAdminCircle(access.role),
    },
  });
}

export async function PATCH(req: Request, context: Ctx) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await context.params;
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid Circle update" }, { status: 400 });

  const db = await getDb();
  const access = await getCircleSnapshot(db, id, user.id);
  if (!access) return NextResponse.json({ error: "Circle not found" }, { status: 404 });
  if (access.role !== "owner" && !canAdminCircle(access.role)) {
    return NextResponse.json({ error: "Only a Circle owner or admin can change Circle settings." }, { status: 403 });
  }

  if (body.action === "archive" || body.action === "restore") {
    if (access.role !== "owner") return NextResponse.json({ error: "Only the Circle owner can archive or restore it." }, { status: 403 });
    const archivedAt = body.action === "archive" ? Date.now() : 0;
    await db.run("UPDATE communities SET archived_at = ? WHERE id = ? AND owner_id = ?", archivedAt, id, user.id);
    await logAudit(user.id, body.action === "archive" ? "circle.archive" : "circle.restore", "community", id);
    return NextResponse.json({ ok: true, archived_at: archivedAt });
  }

  if (body.transfer_owner_to) {
    if (access.role !== "owner") return NextResponse.json({ error: "Only the Circle owner can transfer ownership." }, { status: 403 });
    const targetId = String(body.transfer_owner_to || "").trim();
    if (!targetId || targetId === user.id) return NextResponse.json({ error: "Choose another current Circle member." }, { status: 400 });
    const target = await db.get("SELECT 1 FROM community_members WHERE community_id = ? AND user_id = ?", id, targetId);
    if (!target) return NextResponse.json({ error: "The new owner must already be a Circle member." }, { status: 400 });
    const now = Date.now();
    const result = await db.batch([
      {
        sql: "UPDATE communities SET owner_id = ? WHERE id = ? AND owner_id = ?",
        params: [targetId, id, user.id],
      },
      {
        sql: `INSERT INTO community_members (community_id, user_id, role, joined_at) VALUES (?, ?, 'admin', ?)
              ON CONFLICT(community_id, user_id) DO UPDATE SET role = 'admin'`,
        params: [id, user.id, now],
      },
      {
        sql: "UPDATE community_members SET role = 'owner' WHERE community_id = ? AND user_id = ?",
        params: [id, targetId],
      },
      {
        sql: "UPDATE community_requests SET updated_at = ? WHERE community_id = ? AND status = 'pending'",
        params: [now, id],
      },
    ]);
    if (!result[0]?.changes) return NextResponse.json({ error: "Circle ownership changed; refresh and try again." }, { status: 409 });
    await syncCommunityMemberCount(db, id);
    await logAudit(user.id, "circle.owner_transfer", "community", id, targetId);
    return NextResponse.json({ ok: true, owner_id: targetId });
  }

  const currentImages = await db.get<{ avatar_url: string; cover_url: string }>(
    "SELECT COALESCE(avatar_url, '') as avatar_url, COALESCE(cover_url, '') as cover_url FROM communities WHERE id = ?",
    id
  );
  const nextVisibility = Object.prototype.hasOwnProperty.call(body, "visibility")
    ? normalizeCircleVisibility(body.visibility)
    : access.visibility;
  const updates: string[] = [];
  const params: Array<string | number> = [];
  if (Object.prototype.hasOwnProperty.call(body, "name")) {
    const name = String(body.name || "").trim().slice(0, 60);
    if (name.length < 3) return NextResponse.json({ error: "Circle name must be at least 3 characters." }, { status: 400 });
    updates.push("name = ?");
    params.push(name);
  }
  if (Object.prototype.hasOwnProperty.call(body, "description")) {
    updates.push("description = ?");
    params.push(String(body.description || "").trim().slice(0, 600));
  }
  if (Object.prototype.hasOwnProperty.call(body, "category")) {
    updates.push("category = ?");
    params.push(String(body.category || "General").trim().slice(0, 40) || "General");
  }
  if (Object.prototype.hasOwnProperty.call(body, "rules")) {
    updates.push("rules = ?");
    params.push(String(body.rules || "").trim().slice(0, 2000));
  }
  if (Object.prototype.hasOwnProperty.call(body, "avatar_url")) {
    const image = await validateCircleImageUrl(db, body.avatar_url, user.id, "avatar", currentImages?.avatar_url || "");
    if (!image.ok) return NextResponse.json({ error: image.error }, { status: 400 });
    updates.push("avatar_url = ?");
    params.push(image.url);
  }
  if (Object.prototype.hasOwnProperty.call(body, "cover_url")) {
    const image = await validateCircleImageUrl(db, body.cover_url, user.id, "cover", currentImages?.cover_url || "");
    if (!image.ok) return NextResponse.json({ error: image.error }, { status: 400 });
    updates.push("cover_url = ?");
    params.push(image.url);
  }
  if (Object.prototype.hasOwnProperty.call(body, "visibility")) {
    if (access.role !== "owner") return NextResponse.json({ error: "Only the Circle owner can change its visibility." }, { status: 403 });
    updates.push("visibility = ?", "is_private = ?");
    params.push(nextVisibility, nextVisibility === "private" ? 1 : 0);
    if (!Object.prototype.hasOwnProperty.call(body, "join_policy")) {
      updates.push("join_policy = ?");
      params.push(normalizeCircleJoinPolicy("", nextVisibility));
    }
  }
  if (Object.prototype.hasOwnProperty.call(body, "join_policy")) {
    if (access.role !== "owner") return NextResponse.json({ error: "Only the Circle owner can change how members join." }, { status: 403 });
    updates.push("join_policy = ?");
    params.push(normalizeCircleJoinPolicy(body.join_policy, nextVisibility));
  }
  if (updates.length === 0) return NextResponse.json({ error: "Nothing to update" }, { status: 400 });
  params.push(id);
  try {
    await db.run(`UPDATE communities SET ${updates.join(", ")} WHERE id = ?`, ...params);
  } catch (error) {
    const message = String((error as Error)?.message || error);
    if (/unique|constraint/i.test(message)) return NextResponse.json({ error: "A Circle with that name already exists." }, { status: 409 });
    throw error;
  }
  await logAudit(user.id, "circle.update", "community", id);
  return NextResponse.json({ ok: true });
}
