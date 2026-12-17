import { NextResponse } from "next/server";
import { normalizeLqip } from "@/lib/lqip";
import { normalizeHexColor } from "@/lib/dominant-color";
import { getDb, newId } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { logEvent } from "@/lib/analytics";
import { MAX_CONTENT_CHARS, tooLongError } from "@/lib/content-limits";

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const postLimit = await rateLimit(`post:${user.id}`, 15, 60_000);
  if (!postLimit.allowed) {
    return NextResponse.json(
      { error: "Posting too fast. Please wait a moment.", retry_after: postLimit.retryAfterSeconds },
      { status: 429, headers: { "Retry-After": String(postLimit.retryAfterSeconds) } }
    );
  }

  const body = await req.json();
  const content = String(body.content || "").trim();
  if (content.length > MAX_CONTENT_CHARS) {
    return NextResponse.json({ error: tooLongError(content.length) }, { status: 400 });
  }
  const postType = String(body.post_type || "text");
  const mediaUrl = String(body.media_url || "").trim().slice(0, 300);
  const mediaMime = String(body.media_mime || "").trim().slice(0, 80);
  const mediaAlt = String(body.media_alt || "").trim().slice(0, 200);
  const communityId = body.community_id ? String(body.community_id) : null;
  const pollOptions: string[] = Array.isArray(body.poll_options)
    ? body.poll_options.map((o: unknown) => String(o || "").trim()).filter(Boolean).slice(0, 4)
    : [];

  if (!content && !mediaUrl && pollOptions.length < 2) {
    return NextResponse.json({ error: "Post must have text, media, or a poll." }, { status: 400 });
  }

  const db = await getDb();
  const id = newId("pst");
  const now = Date.now();
  const finalType = pollOptions.length >= 2 ? "poll" : postType;
  const cfCountry = (req.headers.get("cf-ipcountry") || "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 2);
  let postCountry = cfCountry;
  if (!postCountry) {
    const uRow = await db.get<{ country_code?: string }>("SELECT country_code FROM users WHERE id = ?", user.id);
    postCountry = (uRow?.country_code || "").toUpperCase();
  } else {
    await db.run("UPDATE users SET country_code = ? WHERE id = ? AND (country_code = '' OR country_code IS NULL)", postCountry, user.id);
  }

  // Reserved media geometry: the post inherits its media's pixel dimensions
  // from the ASSET row (server-read), never from the request body — so every
  // feed can reserve the exact box before a byte arrives, and a client cannot
  // lie its way into somebody else's layout.
  let mediaWidth = 0;
  let mediaHeight = 0;
  let mediaBgColor = "";
  let mediaLqip = "";
  const assetId = /\/api\/media\/([\w-]+)$/.exec(mediaUrl)?.[1];
  if (assetId) {
    const dims = await db.get<{ width?: number; height?: number; bg_color?: string; lqip?: string }>(
      "SELECT width, height, bg_color, lqip FROM media_assets WHERE id = ?",
      assetId
    );
    mediaWidth = Number(dims?.width || 0);
    mediaHeight = Number(dims?.height || 0);
    mediaBgColor = normalizeHexColor(dims?.bg_color);
    mediaLqip = normalizeLqip(dims?.lqip);
  }

  await db.run(
    `INSERT INTO posts (id, author_id, community_id, content, post_type, media_url, media_mime, media_alt, media_width, media_height, media_bg_color, media_lqip, country_code, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    user.id,
    communityId,
    content,
    finalType,
    mediaUrl,
    mediaMime,
    mediaAlt,
    mediaWidth,
    mediaHeight,
    mediaBgColor,
    mediaLqip,
    postCountry,
    now,
    now
  );

  if (pollOptions.length >= 2) {
    const pollId = newId("pol");
    await db.run(
      "INSERT INTO polls (id, post_id, question, expires_at) VALUES (?, ?, ?, ?)",
      pollId,
      id,
      content || "Community Poll",
      now + 86400000 * 3
    );
    for (let idx = 0; idx < pollOptions.length; idx++) {
      await db.run(
        "INSERT INTO poll_options (id, poll_id, label, position) VALUES (?, ?, ?, ?)",
        newId("opt"),
        pollId,
        pollOptions[idx].slice(0, 80),
        idx
      );
    }
  }

  const tags = Array.from(new Set((content.match(/#[a-zA-Z0-9_]{2,30}/g) || []).map((t) => t.slice(1).toLowerCase())));
  for (const tag of tags) {
    let existing = await db.get<{ id: string }>("SELECT id FROM hashtags WHERE tag = ?", tag);
    if (!existing) {
      const hid = newId("tag");
      await db.run("INSERT INTO hashtags (id, tag, post_count) VALUES (?, ?, 1)", hid, tag);
      existing = { id: hid };
    } else {
      await db.run("UPDATE hashtags SET post_count = post_count + 1 WHERE id = ?", existing.id);
    }
    await db.run("INSERT OR IGNORE INTO post_hashtags (post_id, hashtag_id) VALUES (?, ?)", id, existing.id);
  }

  void logEvent(user.id, "post_created");
  return NextResponse.json({ id, created_at: now }, { status: 201 });
}
