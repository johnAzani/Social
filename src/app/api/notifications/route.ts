import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ notifications: [], unread_count: 0 });

  const db = await getDb();
  // `request_status` is selected explicitly rather than through `n.*` so an older
  // database (one that has not run the additive migration yet) still answers instead of
  // throwing: `COALESCE` on a column that exists is free, and a 500 on the Activity tab
  // would be far worse than the buttons simply not appearing.
  const notifications = await db.all(
    `SELECT n.id, n.user_id, n.actor_id, n.type, n.entity_id, n.message, n.is_read, n.created_at,
            COALESCE(n.request_status, '') as request_status,
            u.username as actor_username, u.display_name as actor_name, u.avatar_url as actor_avatar,
            u.is_verified as actor_verified,
            CASE WHEN EXISTS (
              SELECT 1 FROM follows f
              WHERE f.follower_id = n.user_id AND f.following_id = n.actor_id
            ) THEN 1 ELSE 0 END as actor_is_followed,
            -- The picture that belongs with this bell row, so the phone alert the
            -- client raises for it can wear the same face and the same photo the
            -- server push does. Post-shaped rows only, images only: a video URL
            -- is not a picture, and a chat or store asset is gated on purpose
            -- (see push-visuals.ts). Correlated and bounded by the existing
            -- idx_post_media_post index; 50 rows, one index seek each.
            CASE WHEN n.type IN ('like','repost','comment','post_flagged','comeback_follow','comeback_trending')
                 THEN COALESCE(
                   (SELECT pm.media_url FROM post_media pm
                     WHERE pm.post_id = n.entity_id AND pm.mime LIKE 'image/%'
                     ORDER BY pm.position ASC LIMIT 1),
                   (SELECT CASE WHEN p.media_mime LIKE 'image/%' THEN p.media_url ELSE NULL END
                      FROM posts p WHERE p.id = n.entity_id)
                 )
                 ELSE NULL END as entity_image
     FROM notifications n
     LEFT JOIN users u ON u.id = n.actor_id
     WHERE n.user_id = ? AND n.type != 'message'
     ORDER BY n.created_at DESC
     LIMIT 50`,
    user.id
  );
  const unreadRow = await db.get<{ c: number }>(
    "SELECT COUNT(*) as c FROM notifications WHERE user_id = ? AND type != 'message' AND is_read = 0",
    user.id
  );

  return NextResponse.json({ notifications, unread_count: Number(unreadRow?.c || 0) });
}

export async function PATCH(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = (await req.json().catch(() => null)) as { id?: unknown; before?: unknown } | null;
  const db = await getDb();
  if (body && Object.prototype.hasOwnProperty.call(body, "id")) {
    const notificationId = typeof body.id === "string" ? body.id.trim() : "";
    if (!notificationId || notificationId.length > 128) {
      return NextResponse.json({ error: "Invalid notification id" }, { status: 400 });
    }
    // A row click clears only that person's notification; message unread state
    // belongs to the conversation read cursor, not this Activity badge.
    await db.run(
      "UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ? AND type != 'message'",
      notificationId,
      user.id
    );
    return NextResponse.json({ ok: true });
  }

  if (body && Object.prototype.hasOwnProperty.call(body, "before")) {
    const before = Number(body.before);
    if (!Number.isFinite(before) || before <= 0) {
      return NextResponse.json({ error: "Invalid notification cutoff" }, { status: 400 });
    }
    // Opening Activity acknowledges the notifications that existed at the tap.
    // A notification arriving after it stays unread and can raise the badge anew.
    await db.run(
      "UPDATE notifications SET is_read = 1 WHERE user_id = ? AND type != 'message' AND is_read = 0 AND created_at <= ?",
      user.id,
      Math.floor(before)
    );
    return NextResponse.json({ ok: true });
  }

  // Backward-compatible mark-all action for existing clients.
  await db.run("UPDATE notifications SET is_read = 1 WHERE user_id = ?", user.id);
  return NextResponse.json({ ok: true });
}
