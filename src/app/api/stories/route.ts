import { NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

export async function GET() {
  const db = getDb();
  const now = Date.now();
  // Backend expiration policy: delete expired stories (>24h)
  db.prepare("DELETE FROM stories WHERE expires_at <= ?").run(now);

  const stories = db
    .prepare(
      `SELECT s.*, u.username as author_username, u.display_name as author_name, u.avatar_url as author_avatar,
              (SELECT COUNT(*) FROM story_views sv WHERE sv.story_id = s.id) as view_count
       FROM stories s
       JOIN users u ON u.id = s.author_id
       WHERE s.expires_at > ? AND u.is_suspended = 0
       ORDER BY s.created_at DESC`
    )
    .all(now);

  return NextResponse.json({ stories });
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json();
  const content = String(body.content || "").trim().slice(0, 300);
  const mediaUrl = String(body.media_url || "").trim().slice(0, 300);
  const mediaMime = String(body.media_mime || "").trim().slice(0, 80);
  const bgColor = String(body.bg_color || "#4f46e5").slice(0, 20);

  if (!content && !mediaUrl) {
    return NextResponse.json({ error: "Story needs text or media" }, { status: 400 });
  }

  const db = getDb();
  const id = newId("sty");
  const now = Date.now();
  const expiresAt = now + 86400000; // 24 hours

  db.prepare(
    `INSERT INTO stories (id, author_id, content, media_url, media_mime, bg_color, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, user.id, content, mediaUrl, mediaMime, bgColor, expiresAt, now);

  return NextResponse.json({ id, expires_at: expiresAt }, { status: 201 });
}
