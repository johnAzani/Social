import { NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";
import { getCurrentUser, logAudit } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { normalizeCircleJoinPolicy, normalizeCircleVisibility, validateCircleImageUrl } from "@/lib/circles";
import { syncCommunityMemberCount } from "@/lib/communityMemberCount";

export async function GET(req: Request) {
  const me = await getCurrentUser();
  const db = await getDb();
  const url = new URL(req.url);
  const requestedScope = url.searchParams.get("scope");
  const scope = requestedScope === "mine"
    ? "mine"
    : requestedScope === "all"
      ? "all"
      : requestedScope === "suggested"
        ? "suggested"
        : "discover";
  const query = String(url.searchParams.get("q") || "").trim().slice(0, 80).toLowerCase();
  if (scope === "suggested" && !me) return NextResponse.json({ communities: [] });
  const params: Array<string | number | null> = [];
  // Archived Circles stay visible to existing members/owners so they can be
  // restored; public discovery never shows archived Circles. The combined
  // directory is the union of both scopes, without widening private access.
  let where = scope === "mine" || scope === "all" ? "1 = 1" : "COALESCE(c.archived_at, 0) = 0";

  if (scope === "mine") {
    if (!me) return NextResponse.json({ communities: [] });
    where += ` AND (c.owner_id = ? OR EXISTS (
      SELECT 1 FROM community_members cm WHERE cm.community_id = c.id AND cm.user_id = ?
    ))`;
    params.push(me.id, me.id);
  } else if (scope === "all") {
    where += ` AND (
      (
        COALESCE(c.archived_at, 0) = 0
        AND (
          COALESCE(c.visibility, CASE WHEN COALESCE(c.is_private, 0) = 1 THEN 'private' ELSE 'public' END) IN ('public', 'hybrid')
          OR c.owner_id = ?
          OR EXISTS (SELECT 1 FROM community_members cm WHERE cm.community_id = c.id AND cm.user_id = ?)
          OR EXISTS (SELECT 1 FROM community_requests cr WHERE cr.community_id = c.id AND cr.user_id = ? AND cr.request_type = 'invite' AND cr.status = 'pending')
        )
      )
      OR (
        COALESCE(c.archived_at, 0) <> 0
        AND (c.owner_id = ? OR EXISTS (SELECT 1 FROM community_members cm WHERE cm.community_id = c.id AND cm.user_id = ?))
      )
    )`;
    params.push(me?.id || "", me?.id || "", me?.id || "", me?.id || "", me?.id || "");
  } else if (scope === "suggested") {
    // Feed recommendations are only circles the member can actually join or
    // request to join: never private, already joined/owned, pending, invite-only,
    // archived, or blocked by a Circle ban.
    const viewerId = me?.id || "";
    where += ` AND COALESCE(c.visibility, CASE WHEN COALESCE(c.is_private, 0) = 1 THEN 'private' ELSE 'public' END) IN ('public', 'hybrid')
      AND c.owner_id <> ?
      AND NOT EXISTS (SELECT 1 FROM community_members cm WHERE cm.community_id = c.id AND cm.user_id = ?)
      AND NOT EXISTS (SELECT 1 FROM community_requests cr WHERE cr.community_id = c.id AND cr.user_id = ? AND cr.status = 'pending')
      AND COALESCE(c.join_policy, CASE WHEN COALESCE(c.is_private, 0) = 1 THEN 'invite' ELSE 'open' END) <> 'invite'
      AND NOT EXISTS (SELECT 1 FROM community_bans cb WHERE cb.community_id = c.id AND cb.user_id = ?)`;
    params.push(viewerId, viewerId, viewerId, viewerId);
  } else {
    where += ` AND (
      COALESCE(c.visibility, CASE WHEN COALESCE(c.is_private, 0) = 1 THEN 'private' ELSE 'public' END) IN ('public', 'hybrid')
      OR c.owner_id = ?
      OR EXISTS (SELECT 1 FROM community_members cm WHERE cm.community_id = c.id AND cm.user_id = ?)
      OR EXISTS (SELECT 1 FROM community_requests cr WHERE cr.community_id = c.id AND cr.user_id = ? AND cr.request_type = 'invite' AND cr.status = 'pending')
    )`;
    params.push(me?.id || "", me?.id || "", me?.id || "");
  }
  if (query) {
    where += " AND (lower(c.name) LIKE ? OR lower(c.description) LIKE ? OR lower(c.category) LIKE ? OR lower(c.slug) LIKE ?)";
    const pattern = `%${query.replace(/[%_\\]/g, "\\$&")}%`;
    params.push(pattern, pattern, pattern, pattern);
  }
  // Two-phase suggestions (2027-01-01 audit): the rail keeps six Circles,
  // but the shared SELECT below prices every match (member/post-count
  // subqueries, membership probes) before LIMIT. For suggestions, shortlist
  // ids first using the ordering the rail actually consumes, then run the
  // full SELECT only for those rows — same WHERE, same row shape.
  const SUGGESTED_COMMUNITY_LIMIT = 12;
  if (scope === "suggested") {
    const shortlist = await db.all<{ id: string }>(
      `SELECT c.id FROM communities c WHERE ${where}
        ORDER BY c.member_count DESC, c.created_at DESC
        LIMIT ${SUGGESTED_COMMUNITY_LIMIT}`,
      ...params
    );
    if (shortlist.length === 0) return NextResponse.json({ communities: [] });
    const ids = shortlist.map((row) => row.id);
    where += ` AND c.id IN (${ids.map(() => "?").join(", ")})`;
    params.push(...ids);
  }

  const orderBy = scope === "all"
    ? "is_member DESC, CASE WHEN COALESCE(c.archived_at, 0) = 0 THEN 0 ELSE 1 END ASC, CASE WHEN pending_invite <> '' THEN 0 ELSE 1 END ASC, member_count DESC, c.created_at DESC"
    : "is_member DESC, member_count DESC, c.created_at DESC";

  const rows = await db.all<Record<string, unknown>>(
    `SELECT c.id, c.slug, c.name, c.description, c.category, c.rules, c.avatar_url, c.cover_url,
            c.owner_id, c.created_at, COALESCE(c.archived_at, 0) as archived_at,
            COALESCE(c.visibility, CASE WHEN COALESCE(c.is_private, 0) = 1 THEN 'private' ELSE 'public' END) as visibility,
            COALESCE(c.join_policy, CASE WHEN COALESCE(c.is_private, 0) = 1 THEN 'approval' ELSE 'open' END) as join_policy,
            COALESCE(c.member_count, 0) as member_count,
            (SELECT COUNT(*) FROM posts p
              WHERE p.community_id = c.id AND COALESCE(p.flagged_at, 0) = 0 AND COALESCE(p.circle_hidden_at, 0) = 0
                AND (COALESCE(c.visibility, CASE WHEN COALESCE(c.is_private, 0) = 1 THEN 'private' ELSE 'public' END) = 'public' OR c.owner_id = ?
                     OR EXISTS (SELECT 1 FROM community_members cm2 WHERE cm2.community_id = c.id AND cm2.user_id = ?)
                     OR (COALESCE(c.visibility, CASE WHEN COALESCE(c.is_private, 0) = 1 THEN 'private' ELSE 'public' END) = 'hybrid' AND COALESCE(p.community_visibility, 'public') = 'public'))
            ) as post_count,
            CASE WHEN c.owner_id = ? OR EXISTS (SELECT 1 FROM community_members cm3 WHERE cm3.community_id = c.id AND cm3.user_id = ?) THEN 1 ELSE 0 END as is_member,
            COALESCE((SELECT cm4.role FROM community_members cm4 WHERE cm4.community_id = c.id AND cm4.user_id = ? LIMIT 1),
                     CASE WHEN c.owner_id = ? THEN 'owner' ELSE '' END) as member_role,
            COALESCE((SELECT cr.id FROM community_requests cr WHERE cr.community_id = c.id AND cr.user_id = ? AND cr.request_type = 'join' AND cr.status = 'pending' LIMIT 1), '') as pending_request,
            COALESCE((SELECT cr.id FROM community_requests cr WHERE cr.community_id = c.id AND cr.user_id = ? AND cr.request_type = 'invite' AND cr.status = 'pending' LIMIT 1), '') as pending_invite
     FROM communities c WHERE ${where}
     ORDER BY ${orderBy}
     LIMIT 60`,
    me?.id || "",
    me?.id || "",
    me?.id || "",
    me?.id || "",
    me?.id || "",
    me?.id || "",
    me?.id || "",
    me?.id || "",
    ...params
  );

  return NextResponse.json({ communities: rows });
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  // There is intentionally no lifetime creation cap, payment gate, or
  // verification requirement. A generous hourly ceiling blocks burst spam while
  // letting ordinary members create multiple Circles whenever they need them.
  const limit = await rateLimit(`circle-create:${user.id}`, 10, 60 * 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "You've created several Circles recently. Please wait a little before creating another.", retry_after: limit.retryAfterSeconds },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
    );
  }

  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid Circle details" }, { status: 400 });
  const name = String(body.name || "").trim().slice(0, 60);
  const description = String(body.description || "").trim().slice(0, 600);
  const category = String(body.category || "General").trim().slice(0, 40) || "General";
  const rules = String(body.rules || "").trim().slice(0, 2000);
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
  if (name.length < 3 || !slug) {
    return NextResponse.json({ error: "Circle name must be at least 3 characters." }, { status: 400 });
  }

  const visibility = normalizeCircleVisibility(body.visibility);
  const joinPolicy = normalizeCircleJoinPolicy(body.join_policy, visibility);
  const db = await getDb();
  const avatar = await validateCircleImageUrl(db, body.avatar_url, user.id, "avatar");
  if (!avatar.ok) return NextResponse.json({ error: avatar.error }, { status: 400 });
  const cover = await validateCircleImageUrl(db, body.cover_url, user.id, "cover");
  if (!cover.ok) return NextResponse.json({ error: cover.error }, { status: 400 });
  const exists = await db.get("SELECT id FROM communities WHERE slug = ?", slug);
  if (exists) return NextResponse.json({ error: "A Circle with that name already exists." }, { status: 409 });

  const id = newId("cir");
  const now = Date.now();
  try {
    await db.batch([
      {
        sql: `INSERT INTO communities (id, slug, name, description, category, rules, avatar_url, cover_url, owner_id, is_private, visibility, join_policy, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        params: [id, slug, name, description, category, rules, avatar.url, cover.url, user.id, visibility === "private" ? 1 : 0, visibility, joinPolicy, now],
      },
      {
        sql: "INSERT INTO community_members (community_id, user_id, role, joined_at) VALUES (?, ?, 'owner', ?)",
        params: [id, user.id, now],
      },
    ]);
    await syncCommunityMemberCount(db, id);
  } catch (error) {
    const message = String((error as Error)?.message || error);
    if (/unique|constraint/i.test(message)) return NextResponse.json({ error: "A Circle with that name already exists." }, { status: 409 });
    throw error;
  }
  await logAudit(user.id, "circle.create", "community", id, `${visibility}/${joinPolicy}`);
  return NextResponse.json({ id, slug, visibility, join_policy: joinPolicy }, { status: 201 });
}
