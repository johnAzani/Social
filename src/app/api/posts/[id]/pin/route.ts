import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser, logAudit } from "@/lib/auth";
import { canViewCirclePost } from "@/lib/circles";

/**
 * Pin or unpin a Circle post — the Circle owner's curation of their own room.
 *
 * A pinned post leads the Circle feed (most recently pinned first) until it
 * is unpinned. Nothing leaves anyone's feed and nobody is notified, so this
 * is arrangement, not moderation — which is why it lives in the post's
 * options sheet beside Edit. The client gate (`can_pin`, computed in the
 * feed/detail responses) is only a door; ownership is re-checked here.
 *
 * Owner's request, 2026-12-30: "I want circle owners to be able to pin a
 * circle post." Scope decided with the owner: any post in their Circle.
 */
export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await context.params;
  const body = await req.json().catch(() => ({}));
  const db = await getDb();

  const post = await db.get<{
    id: string;
    author_id: string;
    flagged_at: number;
    community_id: string | null;
    community_visibility: string;
    is_pinned: number;
  }>(
    "SELECT id, author_id, community_id, COALESCE(community_visibility, 'public') as community_visibility, COALESCE(flagged_at, 0) as flagged_at, COALESCE(is_pinned, 0) as is_pinned FROM posts WHERE id = ?",
    id
  );
  if (!post || !(await canViewCirclePost(db, post.community_id, post.community_visibility, user.id, id))) {
    return NextResponse.json({ error: "Post not found" }, { status: 404 });
  }
  // A flagged post is quarantined to its author. Pinning must not become a
  // second door back onto a surface — the same rule `interact` enforces.
  if (Number(post.flagged_at) > 0 && post.author_id !== user.id) {
    return NextResponse.json({ error: "Post not found" }, { status: 404 });
  }
  if (!post.community_id) {
    return NextResponse.json({ error: "Only Circle posts can be pinned." }, { status: 400 });
  }
  const circle = await db.get<{ owner_id: string; archived_at: number | null }>(
    "SELECT owner_id, archived_at FROM communities WHERE id = ?",
    post.community_id
  );
  if (!circle) {
    return NextResponse.json({ error: "Post not found" }, { status: 404 });
  }
  if (circle.owner_id !== user.id) {
    return NextResponse.json({ error: "Only the Circle owner can pin posts." }, { status: 403 });
  }
  if (Number(circle.archived_at || 0) > 0) {
    return NextResponse.json({ error: "This Circle is archived." }, { status: 400 });
  }

  const pinned = body.pinned === undefined ? Number(post.is_pinned || 0) !== 1 : Boolean(body.pinned);
  const pinnedAt = pinned ? Date.now() : 0;
  await db.run("UPDATE posts SET is_pinned = ?, pinned_at = ? WHERE id = ?", pinned ? 1 : 0, pinnedAt, id);
  await logAudit(user.id, pinned ? "post.pin" : "post.unpin", "post", id);
  return NextResponse.json({ ok: true, pinned, pinned_at: pinnedAt });
}
