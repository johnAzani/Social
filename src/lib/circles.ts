import type { DbClient } from "@/lib/db";

export type CircleVisibility = "public" | "private" | "hybrid";
export type CircleJoinPolicy = "open" | "approval" | "invite";
export type CircleRole = "owner" | "admin" | "moderator" | "member";

export interface CircleSnapshot {
  id: string;
  owner_id: string;
  visibility: CircleVisibility;
  join_policy: CircleJoinPolicy;
  archived_at: number;
  role: CircleRole | null;
  is_member: boolean;
  pending_request: string;
  pending_invite: string;
}

export function normalizeCircleVisibility(value: unknown, legacyPrivate = false): CircleVisibility {
  const raw = String(value || "").toLowerCase();
  if (raw === "private" || raw === "hybrid" || raw === "public") return raw;
  return legacyPrivate ? "private" : "public";
}

export function normalizeCircleJoinPolicy(value: unknown, visibility: CircleVisibility): CircleJoinPolicy {
  // A hidden private Circle cannot receive discovery-based join requests, so
  // its only coherent join path is an invitation accepted by the recipient.
  if (visibility === "private") return "invite";
  const raw = String(value || "").toLowerCase();
  if (raw === "approval" || raw === "invite" || raw === "open") return raw;
  return visibility === "public" ? "open" : "approval";
}

export function canManageCircle(role: CircleRole | string | null | undefined): boolean {
  return role === "owner" || role === "admin" || role === "moderator";
}

export function canAdminCircle(role: CircleRole | string | null | undefined): boolean {
  return role === "owner" || role === "admin";
}

/** Circle images must be Elsku uploads created by the person making the change.
 * An existing value may be retained as-is, which keeps ownership transfers from
 * blocking unrelated edits when the previous owner uploaded the image. */
export async function validateCircleImageUrl(
  db: DbClient,
  raw: unknown,
  userId: string,
  purpose: "avatar" | "cover",
  existingUrl = ""
): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  const url = String(raw ?? "").trim().slice(0, 300);
  if (!url || url === existingUrl) return { ok: true, url };
  const mediaId = /^\/api\/media\/([A-Za-z0-9_-]{1,128})$/.exec(url)?.[1];
  if (!mediaId) {
    return { ok: false, error: `Choose a Circle ${purpose === "avatar" ? "profile photo" : "cover photo"} uploaded to Elsku.` };
  }
  const asset = await db.get<{ uploader_id: string; purpose: string }>(
    "SELECT uploader_id, purpose FROM media_assets WHERE id = ?",
    mediaId
  );
  if (!asset || asset.uploader_id !== userId || asset.purpose !== purpose) {
    return { ok: false, error: `That Circle ${purpose === "avatar" ? "profile photo" : "cover photo"} is not an image you uploaded for that surface.` };
  }
  return { ok: true, url };
}

/**
 * Resolve one Circle's access state on the server. Owner ownership is treated as
 * membership even for legacy rows where the creator's community_members insert
 * was missing; it never grants anyone else access.
 */
export async function getCircleSnapshot(
  db: DbClient,
  circleId: string,
  userId: string | null | undefined
): Promise<CircleSnapshot | null> {
  const circle = await db.get<{
    id: string;
    owner_id: string;
    visibility?: string;
    is_private?: number;
    join_policy?: string;
    archived_at?: number;
  }>(
    `SELECT id, owner_id, COALESCE(visibility, CASE WHEN COALESCE(is_private, 0) = 1 THEN 'private' ELSE 'public' END) as visibility,
            COALESCE(is_private, 0) as is_private, COALESCE(join_policy, '') as join_policy,
            COALESCE(archived_at, 0) as archived_at
     FROM communities WHERE id = ?`,
    circleId
  );
  if (!circle) return null;

  const member = userId
    ? await db.get<{ role: string }>(
        "SELECT role FROM community_members WHERE community_id = ? AND user_id = ?",
        circleId,
        userId
      )
    : undefined;
  const role = (member?.role as CircleRole | undefined) || (userId && circle.owner_id === userId ? "owner" : null);
  const visibility = normalizeCircleVisibility(circle.visibility, Number(circle.is_private || 0) === 1);
  const pending = userId
    ? await db.get<{ request_type: string; id: string }>(
        "SELECT id, request_type FROM community_requests WHERE community_id = ? AND user_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 1",
        circleId,
        userId
      )
    : undefined;

  return {
    id: circle.id,
    owner_id: circle.owner_id,
    visibility,
    join_policy: normalizeCircleJoinPolicy(circle.join_policy, visibility),
    archived_at: Number(circle.archived_at || 0),
    role,
    is_member: Boolean(role),
    pending_request: pending?.request_type === "join" ? pending.id : "",
    pending_invite: pending?.request_type === "invite" ? pending.id : "",
  };
}

/** Circle content is readable by members, by everyone in public circles, and
 * by everyone for explicitly public posts in hybrid circles. */
export async function canViewCirclePost(
  db: DbClient,
  circleId: string | null | undefined,
  postVisibility: unknown,
  userId: string | null | undefined,
  postId?: string | null
): Promise<boolean> {
  if (postId) {
    const post = await db.get<{ circle_hidden_at: number }>(
      "SELECT COALESCE(circle_hidden_at, 0) as circle_hidden_at FROM posts WHERE id = ?",
      postId
    );
    if (!post || Number(post.circle_hidden_at) > 0) return false;
  }
  if (!circleId) return true;
  const snapshot = await getCircleSnapshot(db, circleId, userId);
  if (!snapshot || snapshot.archived_at > 0) return false;
  if (snapshot.is_member) return true;
  if (snapshot.visibility === "public") return true;
  return snapshot.visibility === "hybrid" && String(postVisibility || "public") === "public";
}

/** Public share pages have no signed-in viewer, so only public Circle content
 * (and a hybrid Circle's explicitly public post) can be rendered there. */
export function isPublicCirclePost(visibility: unknown, postVisibility: unknown): boolean {
  const circleVisibility = normalizeCircleVisibility(visibility);
  return circleVisibility === "public" || (circleVisibility === "hybrid" && String(postVisibility || "public") === "public");
}

export interface PostReadContext {
  id: string;
  author_id: string;
  community_id: string | null;
  community_visibility: string;
  flagged_at?: number;
  author_is_private?: number;
  author_is_suspended?: number;
}

/**
 * Shared read gate for post-backed secondary surfaces (media, ad context,
 * playback counters). It mirrors the direct-post/feed rules: suspension,
 * quarantine, private-account following, and Circle membership/audience.
 */
export async function canViewPost(
  db: DbClient,
  post: PostReadContext,
  userId: string | null | undefined
): Promise<boolean> {
  if (Number(post.author_is_suspended || 0) > 0) return false;
  if (Number(post.flagged_at || 0) > 0 && post.author_id !== userId) return false;
  if (Number(post.author_is_private || 0) > 0 && post.author_id !== userId) {
    if (!userId) return false;
    const follows = await db.get(
      "SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?",
      userId,
      post.author_id
    );
    if (!follows) return false;
  }
  if (userId && post.author_id !== userId) {
    const blocked = await db.get(
      "SELECT 1 FROM blocked_users WHERE blocker_id = ? AND blocked_id = ?",
      userId,
      post.author_id
    );
    if (blocked) return false;
  }
  return canViewCirclePost(db, post.community_id, post.community_visibility, userId, post.id);
}

export interface PostMediaAccess {
  hasPostReference: boolean;
  hasCircleReference: boolean;
  allowed: boolean;
  publiclyAccessible: boolean;
}

/**
 * Media URLs are stable identifiers, not permission grants. A post image (or
 * carousel slide) inherits the access policy of its post, including Circle
 * membership, archive state, moderator soft-hides, and the post quarantine.
 * Shared assets are available when at least one still-readable post reference
 * is available to this viewer.
 */
export async function getPostMediaAccess(
  db: DbClient,
  mediaUrl: string,
  userId: string | null | undefined
): Promise<PostMediaAccess> {
  const posts = await db.all<{
    id: string;
    author_id: string;
    community_id: string | null;
    community_visibility: string;
    circle_visibility: string;
    flagged_at: number;
    author_is_private: number;
    author_is_suspended: number;
  }>(
    `SELECT DISTINCT p.id, p.author_id, p.community_id,
            COALESCE(p.community_visibility, 'public') as community_visibility,
            COALESCE(c.visibility, CASE WHEN COALESCE(c.is_private, 0) = 1 THEN 'private' ELSE 'public' END) as circle_visibility,
            COALESCE(p.flagged_at, 0) as flagged_at,
            COALESCE(u.is_private, 0) as author_is_private,
            COALESCE(u.is_suspended, 0) as author_is_suspended
     FROM posts p
     LEFT JOIN communities c ON c.id = p.community_id
     LEFT JOIN users u ON u.id = p.author_id
     WHERE p.media_url = ? OR p.id IN (SELECT pm.post_id FROM post_media pm WHERE pm.media_url = ?)`,
    mediaUrl,
    mediaUrl
  );
  if (posts.length === 0) {
    return { hasPostReference: false, hasCircleReference: false, allowed: true, publiclyAccessible: true };
  }

  const hasCircleReference = posts.some((post) => Boolean(post.community_id));
  let allowed = false;
  let publiclyAccessible = false;
  for (const post of posts) {
    if (!(await canViewPost(db, post, userId))) continue;
    allowed = true;
    if (
      Number(post.flagged_at) === 0 &&
      Number(post.author_is_private) === 0 &&
      (!post.community_id || isPublicCirclePost(post.circle_visibility, post.community_visibility))
    ) {
      publiclyAccessible = true;
    }
  }
  return { hasPostReference: true, hasCircleReference, allowed, publiclyAccessible };
}
