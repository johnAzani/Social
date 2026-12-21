import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { normalizeLqip } from "@/lib/lqip";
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

type StoryRow = {
  id: string;
  author_id: string;
  content: string;
  overlay_text: string;
  media_url: string;
  media_mime: string;
  media_width: number;
  media_height: number;
  media_lqip: string;
  bg_color: string;
  audience: string;
  text_x: number;
  text_y: number;
  text_scale: number;
  text_color: string;
  text_font: string;
  text_italic: number;
  text_outline: number;
  text_align: string;
  text_background: number;
  text_background_color: string;
  text_glow: number;
  text_rotation: number;
  media_x: number;
  media_y: number;
  media_scale: number;
  media_rotation: number;
  expires_at: number;
  created_at: number;
};

// PATCH /api/stories/[id] — edit my own status (text, background colour, media)
export async function PATCH(req: Request, context: { params: Promise<{ id: string }> }) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await context.params;
  const db = await getDb();

  const story = await db.get<StoryRow>("SELECT * FROM stories WHERE id = ?", id);
  if (!story) return NextResponse.json({ error: "Status not found" }, { status: 404 });
  if (story.author_id !== me.id) {
    return NextResponse.json({ error: "You can only edit your own status" }, { status: 403 });
  }
  if (story.expires_at <= Date.now()) {
    return NextResponse.json({ error: "This status has already expired" }, { status: 410 });
  }

  const body = await req.json().catch(() => ({}));
  const has = (k: string) => Object.prototype.hasOwnProperty.call(body, k);

  const content = has("content") ? String(body.content ?? "").trim().slice(0, 300) : story.content;
  const overlayText = has("overlay_text") ? String(body.overlay_text ?? "").trim().slice(0, 300) : story.overlay_text;
  const mediaUrl = has("media_url") ? String(body.media_url ?? "").trim().slice(0, 300) : story.media_url;
  const mediaMime = has("media_mime") ? String(body.media_mime ?? "").trim().slice(0, 80) : story.media_mime;
  const bgColor = has("bg_color") ? String(body.bg_color ?? "#00a884").slice(0, 20) : story.bg_color;
  // Same rule as POST: a privacy choice is validated, never coerced — an
  // unknown audience is a 400 the caller sees, not a silent widening.
  const audience = has("audience") ? String(body.audience ?? "all") : story.audience;
  if (audience !== "all" && audience !== "close") {
    return NextResponse.json({ error: "audience must be 'all' or 'close'" }, { status: 400 });
  }
  const textLayout = normalizeStoryTextLayout(body, {
    text_x: story.text_x,
    text_y: story.text_y,
    text_scale: story.text_scale,
  });
  if (!textLayout) {
    return NextResponse.json({ error: "text_x, text_y and text_scale must be finite numbers" }, { status: 400 });
  }
  const textColor = has("text_color")
    ? normalizeStoryTextColor(body.text_color)
    : normalizeStoryTextColor(story.text_color) ?? DEFAULT_STORY_TEXT_COLOR;
  if (!textColor) {
    return NextResponse.json({ error: "text_color must be a six-digit hex color" }, { status: 400 });
  }
  const textBackgroundColor = has("text_background_color")
    ? normalizeStoryTextColor(body.text_background_color)
    : normalizeStoryTextColor(story.text_background_color) ?? DEFAULT_STORY_TEXT_BACKGROUND_COLOR;
  if (!textBackgroundColor) {
    return NextResponse.json({ error: "text_background_color must be a six-digit hex color" }, { status: 400 });
  }
  const textFont = has("text_font")
    ? normalizeStoryTextFont(body.text_font)
    : normalizeStoryTextFont(story.text_font) ?? DEFAULT_STORY_TEXT_FONT;
  if (!textFont) {
    return NextResponse.json({ error: "text_font is not supported" }, { status: 400 });
  }
  const textFormat = normalizeStoryTextFormat({
    text_italic: has("text_italic") ? body.text_italic : story.text_italic,
    text_outline: has("text_outline") ? body.text_outline : story.text_outline,
    text_align: has("text_align") ? body.text_align : story.text_align,
    text_background: has("text_background") ? body.text_background : story.text_background,
    text_glow: has("text_glow") ? body.text_glow : story.text_glow,
  });
  if (!textFormat) {
    return NextResponse.json({ error: "text formatting is not supported" }, { status: 400 });
  }
  const textRotation = normalizeStoryRotation(has("text_rotation") ? body.text_rotation : story.text_rotation);
  if (textRotation === null) {
    return NextResponse.json({ error: "text_rotation must be a finite number" }, { status: 400 });
  }
  const mediaRotation = normalizeStoryRotation(has("media_rotation") ? body.media_rotation : story.media_rotation);
  if (mediaRotation === null) {
    return NextResponse.json({ error: "media_rotation must be a finite number" }, { status: 400 });
  }
  const mediaLayout = normalizeStoryMediaLayout(body, {
    media_x: story.media_x,
    media_y: story.media_y,
    media_scale: story.media_scale,
  });
  if (!mediaLayout) {
    return NextResponse.json({ error: "media_x, media_y and media_scale must be finite numbers" }, { status: 400 });
  }

  // A replacement asset carries its own geometry and first-frame thumbnail.
  // Re-read the authoritative asset when the editor sends media_url (it does
  // on a normal save too, which also repairs any stale story copy); never let a
  // client choose the preview that the home rail will paint.
  let mediaWidth = Number(story.media_width) || 0;
  let mediaHeight = Number(story.media_height) || 0;
  let mediaLqip = normalizeLqip(story.media_lqip);
  if (has("media_url")) {
    const assetId = /\/api\/media\/([\w-]+)$/.exec(mediaUrl)?.[1];
    const asset = assetId
      ? await db.get<{ width?: number; height?: number; lqip?: string }>(
          "SELECT width, height, lqip FROM media_assets WHERE id = ?",
          assetId
        )
      : null;
    mediaWidth = Math.min(20000, Math.max(0, Math.round(Number(asset?.width) || 0)));
    mediaHeight = Math.min(20000, Math.max(0, Math.round(Number(asset?.height) || 0)));
    mediaLqip = normalizeLqip(asset?.lqip);
  }

  if (!content && !mediaUrl) {
    return NextResponse.json({ error: "Status needs text or media" }, { status: 400 });
  }

  await db.run(
    "UPDATE stories SET content = ?, overlay_text = ?, media_url = ?, media_mime = ?, media_width = ?, media_height = ?, media_lqip = ?, bg_color = ?, audience = ?, text_x = ?, text_y = ?, text_scale = ?, text_color = ?, text_font = ?, text_italic = ?, text_outline = ?, text_align = ?, text_background = ?, text_background_color = ?, text_glow = ?, text_rotation = ?, media_x = ?, media_y = ?, media_scale = ?, media_rotation = ? WHERE id = ?",
    content,
    overlayText,
    mediaUrl,
    mediaMime,
    mediaWidth,
    mediaHeight,
    mediaLqip,
    bgColor,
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
    id
  );

  const updated = await db.get<StoryRow>("SELECT * FROM stories WHERE id = ?", id);
  return NextResponse.json({ story: updated });
}

// DELETE /api/stories/[id] — delete my own status immediately
export async function DELETE(_req: Request, context: { params: Promise<{ id: string }> }) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await context.params;
  const db = await getDb();

  const story = await db.get<StoryRow>("SELECT * FROM stories WHERE id = ?", id);
  if (!story) return NextResponse.json({ error: "Status not found" }, { status: 404 });
  if (story.author_id !== me.id) {
    return NextResponse.json({ error: "You can only delete your own status" }, { status: 403 });
  }

  await db.run("DELETE FROM story_views WHERE story_id = ?", id);
  await db.run("DELETE FROM stories WHERE id = ?", id);

  return NextResponse.json({ ok: true, id });
}
