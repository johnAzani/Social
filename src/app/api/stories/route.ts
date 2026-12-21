import { NextResponse } from "next/server";
import { normalizeLqip } from "@/lib/lqip";
import { getDb, newId } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { logEvent } from "@/lib/analytics";
import { normalizeStoryTextLayout } from "@/lib/story-text-layout";
import { normalizeStoryMediaLayout } from "@/lib/story-media-layout";
import { normalizeStoryRotation } from "@/lib/story-rotation";
import {
  DEFAULT_STORY_TEXT_BACKGROUND_COLOR,
  DEFAULT_STORY_TEXT_COLOR,
  DEFAULT_STORY_TEXT_FONT,
  normalizeStoryTextColor,
  normalizeStoryTextFont,
  normalizeStoryTextFormat,
} from "@/lib/story-text-style";

export async function GET() {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ stories: [] });

  const db = await getDb();
  const now = Date.now();
  await db.run("DELETE FROM stories WHERE expires_at <= ?", now);

  const stories = await db.all(
    `SELECT s.*, u.username as author_username, u.display_name as author_name, u.avatar_url as author_avatar,
            (SELECT COUNT(*) FROM story_views sv WHERE sv.story_id = s.id) as view_count
     FROM stories s
     JOIN users u ON u.id = s.author_id
     WHERE s.expires_at > ? AND u.is_suspended = 0
       AND (s.author_id = ? OR s.author_id IN (SELECT following_id FROM follows WHERE follower_id = ?))
       AND (s.audience = 'all' OR s.author_id = ? OR EXISTS (
             SELECT 1 FROM close_friends cf WHERE cf.user_id = s.author_id AND cf.friend_id = ?))
     ORDER BY s.created_at DESC`,
    now,
    me.id,
    me.id,
    me.id,
    me.id
  );

  return NextResponse.json({ stories });
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json();
  const content = String(body.content || "").trim().slice(0, 300);
  const overlayText = String(body.overlay_text || "").trim().slice(0, 300);
  const mediaUrl = String(body.media_url || "").trim().slice(0, 300);
  const mediaMime = String(body.media_mime || "").trim().slice(0, 80);
  const bgColor = String(body.bg_color || "#00a884").slice(0, 20);
  // A privacy choice is validated, never coerced: a typo'd audience must be a
  // 400 the caller sees, not a silent widening of who can read the status.
  const audience = body.audience === undefined ? "all" : String(body.audience);
  if (audience !== "all" && audience !== "close") {
    return NextResponse.json({ error: "audience must be 'all' or 'close'" }, { status: 400 });
  }
  const textLayout = normalizeStoryTextLayout(body);
  if (!textLayout) {
    return NextResponse.json({ error: "text_x, text_y and text_scale must be finite numbers" }, { status: 400 });
  }
  const textColor = body.text_color === undefined
    ? DEFAULT_STORY_TEXT_COLOR
    : normalizeStoryTextColor(body.text_color);
  if (!textColor) {
    return NextResponse.json({ error: "text_color must be a six-digit hex color" }, { status: 400 });
  }
  const textBackgroundColor = body.text_background_color === undefined
    ? DEFAULT_STORY_TEXT_BACKGROUND_COLOR
    : normalizeStoryTextColor(body.text_background_color);
  if (!textBackgroundColor) {
    return NextResponse.json({ error: "text_background_color must be a six-digit hex color" }, { status: 400 });
  }
  const textFont = body.text_font === undefined
    ? DEFAULT_STORY_TEXT_FONT
    : normalizeStoryTextFont(body.text_font);
  if (!textFont) {
    return NextResponse.json({ error: "text_font is not supported" }, { status: 400 });
  }
  const textFormat = normalizeStoryTextFormat(body);
  if (!textFormat) {
    return NextResponse.json({ error: "text formatting is not supported" }, { status: 400 });
  }
  const textRotation = normalizeStoryRotation(body.text_rotation);
  if (textRotation === null) {
    return NextResponse.json({ error: "text_rotation must be a finite number" }, { status: 400 });
  }
  const mediaRotation = normalizeStoryRotation(body.media_rotation);
  if (mediaRotation === null) {
    return NextResponse.json({ error: "media_rotation must be a finite number" }, { status: 400 });
  }
  const mediaLayout = normalizeStoryMediaLayout(body);
  if (!mediaLayout) {
    return NextResponse.json({ error: "media_x, media_y and media_scale must be finite numbers" }, { status: 400 });
  }

  if (!content && !mediaUrl) {
    return NextResponse.json({ error: "Story needs text or media" }, { status: 400 });
  }

  const db = await getDb();
  const id = newId("sty");
  const now = Date.now();
  const expiresAt = now + 86400000;

  // The full-screen viewer reserves the status's box from these, so photo or
  // video media cannot pop into size and shove its overlay/caption. Read from
  // the asset, like every other surface: 0×0 falls back to 9:16.
  let mediaWidth = 0;
  let mediaHeight = 0;
  let mediaLqip = "";
  const assetId = /\/api\/media\/([\w-]+)$/.exec(mediaUrl)?.[1];
  if (assetId) {
    const dims = await db.get<{ width?: number; height?: number; lqip?: string }>(
      "SELECT width, height, lqip FROM media_assets WHERE id = ?",
      assetId
    );
    mediaWidth = Number(dims?.width || 0);
    mediaHeight = Number(dims?.height || 0);
    mediaLqip = normalizeLqip(dims?.lqip);
  }

  await db.run(
    `INSERT INTO stories (id, author_id, content, overlay_text, media_url, media_mime, bg_color, media_width, media_height, media_lqip, audience, text_x, text_y, text_scale, text_color, text_font, text_italic, text_outline, text_align, text_background, text_background_color, text_glow, text_rotation, media_x, media_y, media_scale, media_rotation, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    user.id,
    content,
    overlayText,
    mediaUrl,
    mediaMime,
    bgColor,
    mediaWidth,
    mediaHeight,
    mediaLqip,
    audience,
    textLayout.text_x,
    textLayout.text_y,
    textLayout.text_scale,
    textColor,
    textFont,
    Number(textFormat.italic),
    Number(textFormat.outline),
    textFormat.alignment,
    Number(textFormat.background),
    textBackgroundColor,
    Number(textFormat.glow),
    textRotation,
    mediaLayout.media_x,
    mediaLayout.media_y,
    mediaLayout.media_scale,
    mediaRotation,
    expiresAt,
    now
  );

  void logEvent(user.id, "story_created");

  return NextResponse.json({ id, expires_at: expiresAt }, { status: 201 });
}
