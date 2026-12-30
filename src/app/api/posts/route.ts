import { NextResponse } from "next/server";
import { normalizeLqip } from "@/lib/lqip";
import { MAX_CAROUSEL_SLIDES } from "@/lib/post-media";
import { normalizeHexColor } from "@/lib/dominant-color";
import { getDb, newId } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { logEvent } from "@/lib/analytics";
import { MAX_CONTENT_CHARS, tooLongError } from "@/lib/content-limits";
import { getCircleSnapshot } from "@/lib/circles";
import { isCircleTipPreset } from "@/lib/tips";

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
  let mediaUrl = String(body.media_url || "").trim().slice(0, 300);
  let mediaMime = String(body.media_mime || "").trim().slice(0, 80);
  const mediaAlt = String(body.media_alt || "").trim().slice(0, 200);
  const communityId = body.community_id ? String(body.community_id) : null;
  const pollOptions: string[] = Array.isArray(body.poll_options)
    ? body.poll_options.map((o: unknown) => String(o || "").trim()).filter(Boolean).slice(0, 4)
    : [];

  if (!content && !mediaUrl && pollOptions.length < 2) {
    return NextResponse.json({ error: "Post must have text, media, or a poll." }, { status: 400 });
  }

  const db = await getDb();

  let communityVisibility = "public";
  if (communityId) {
    const circle = await getCircleSnapshot(db, communityId, user.id);
    if (!circle || circle.archived_at > 0) return NextResponse.json({ error: "Circle not found" }, { status: 404 });
    if (circle.owner_id !== user.id) {
      return NextResponse.json({ error: "Only the Circle owner can publish to it." }, { status: 403 });
    }
    if (circle.visibility === "private") communityVisibility = "members";
    else if (circle.visibility === "hybrid") {
      communityVisibility = String(body.community_visibility || "members") === "public" ? "public" : "members";
    }
  }

  // An attached tip is a Circle-post jar: preset amounts only, Circle posts
  // only, and the author's tips must be switched on — the same gates the
  // spend route enforces when a reader actually pays it. Nothing moves at
  // publish time; the amount rides on the post for readers to tip against.
  const tipAmountCents = Math.floor(Number(body.tip_amount_cents || 0)) || 0;
  if (tipAmountCents < 0) {
    return NextResponse.json({ error: "Invalid tip amount." }, { status: 400 });
  }
  if (tipAmountCents > 0) {
    if (!communityId) {
      return NextResponse.json({ error: "A tip can only be attached to a Circle post." }, { status: 400 });
    }
    if (!isCircleTipPreset(tipAmountCents)) {
      return NextResponse.json({ error: "Choose one of the preset tip amounts." }, { status: 400 });
    }
    const tipAuthor = await db.get<{ tips_enabled: number }>(
      "SELECT COALESCE(tips_enabled, 0) as tips_enabled FROM users WHERE id = ?",
      user.id
    );
    if (!Number(tipAuthor?.tips_enabled || 0)) {
      return NextResponse.json({ error: "Turn on tips in Settings before attaching one to a post." }, { status: 403 });
    }
  }

  // Idempotency for the offline post queue: a retry whose response died in
  // transit must not publish the same photo twice. With a key, the replay
  // answers with the post already written — exactly-once publishing over an
  // at-least-once transport. Scoped to the author by the partial unique index,
  // so one member's key can never collide with, or swallow, another's; and a
  // request with no key is never treated as a replay.
  const clientId = String(body.client_id || "").trim().slice(0, 64);
  if (clientId) {
    const existing = await db.get<{ id: string; created_at: number }>(
      "SELECT id, created_at FROM posts WHERE author_id = ? AND client_id = ?",
      user.id,
      clientId
    );
    if (existing) {
      return NextResponse.json({ id: existing.id, created_at: existing.created_at, deduped: true }, { status: 200 });
    }
  }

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
  // lie its way into somebody else's layout. A carousel reads every slide the
  // same way: seven body URLs, seven asset rows, seven truths.
  let mediaWidth = 0;
  let mediaHeight = 0;
  let mediaBgColor = "";
  let mediaLqip = "";
  const familyOf = (mime: string) =>
    mime.startsWith("image/") ? "image" : mime.startsWith("video/") ? "video" : mime.startsWith("audio/") ? "audio" : "";
  const bodyUrls = Array.isArray(body.media_urls)
    ? body.media_urls.map((u: unknown) => String(u || "").trim().slice(0, 300)).filter(Boolean)
    : [];
  const mediaUrls = bodyUrls.length > 0 ? bodyUrls : mediaUrl ? [mediaUrl] : [];
  if (mediaUrls.length > MAX_CAROUSEL_SLIDES) {
    return NextResponse.json(
      { error: `A post holds up to seven media files — ${mediaUrls.length} is too many.` },
      { status: 400 }
    );
  }
  type MediaItem = {
    url: string;
    mime: string;
    family: string;
    width: number;
    height: number;
    bg: string;
    lqip: string;
  };
  const items: MediaItem[] = [];
  for (const u of mediaUrls) {
    const aid = /\/api\/media\/([\w-]+)$/.exec(u)?.[1];
    if (!aid) {
      // Not an asset URL (an external reference, say): nothing server-known to
      // read, so the body's mime stands and geometry stays unreserved.
      const mime = String(mediaMime || "").toLowerCase();
      items.push({ url: u, mime, family: familyOf(mime), width: 0, height: 0, bg: "", lqip: "" });
      continue;
    }
    // …and the same row settles WHAT the media is, for the same reason.
    // `post_type` decides which surface serves a post — the Shorts tab filters
    // on ('short','video') — and a client could file a photograph as a Short so
    // the Shorts feed would serve a video player with nothing to play. The
    // asset's MIME was computed from the bytes at upload time; it is the only
    // trustworthy witness here, so it is read alongside the geometry and wins.
    const dims = await db.get<{
      width?: number;
      height?: number;
      bg_color?: string;
      lqip?: string;
      mime_type?: string;
    }>("SELECT width, height, bg_color, lqip, mime_type FROM media_assets WHERE id = ?", aid);
    const assetMime = String(dims?.mime_type || "").toLowerCase();
    items.push({
      url: u,
      mime: assetMime || String(mediaMime || "").toLowerCase(),
      family: familyOf(assetMime),
      width: Number(dims?.width || 0),
      height: Number(dims?.height || 0),
      bg: normalizeHexColor(dims?.bg_color),
      lqip: normalizeLqip(dims?.lqip),
    });
  }
  if (items.length > 0) {
    // Only the three media types are policed. A poll or a text post carrying an
    // attachment is long-standing publishing behaviour — polls have shipped
    // with video attached — and rejecting that would break authors who did
    // nothing wrong. The cases refused here are the ones where the post would
    // render BROKEN on the surface it claims: a photo filed as a Short, a video
    // filed as a photo post, audio filed as either.
    if (items.length > 1) {
      // A carousel is a row of photos. A Short is ONE video and a voice post is
      // ONE audio: those surfaces play a single stream, so a multi-slide version
      // of them would be a promise the player cannot keep.
      if (finalType === "short" || finalType === "video" || finalType === "voice") {
        return NextResponse.json(
          {
            error:
              finalType === "voice"
                ? "A voice post is one audio file, not a carousel."
                : "A Short is one video, not a carousel.",
          },
          { status: 400 }
        );
      }
      if (items.some((i) => i.family !== "image")) {
        return NextResponse.json(
          { error: "Carousels hold photos — post a video on its own as a Short." },
          { status: 400 }
        );
      }
    } else {
      const assetFamily = items[0].family;
      const wantedFamily =
        finalType === "image" ? "image" : finalType === "short" || finalType === "video" ? "video" : finalType === "voice" ? "audio" : "";
      if (wantedFamily && assetFamily && wantedFamily !== assetFamily) {
        return NextResponse.json(
          {
            error:
              wantedFamily === "video"
                ? "A Short needs a video file, but this upload is not a video. Re-upload it as MP4 or WebM."
                : wantedFamily === "image"
                  ? "An image post needs an image file, but this upload is not an image."
                  : "A voice post needs an audio file, but this upload is not audio.",
          },
          { status: 400 }
        );
      }
    }
    // The stored MIME is the truth; whatever the body claimed is discarded —
    // and the first slide becomes the legacy column, so every reader that
    // predates carousels sees exactly what it saw before them.
    mediaMime = items[0].mime.slice(0, 80);
    mediaUrl = items[0].url;
    mediaWidth = items[0].width;
    mediaHeight = items[0].height;
    mediaBgColor = items[0].bg;
    mediaLqip = items[0].lqip;
  }

  const postColumns = "id, author_id, community_id, community_visibility, content, post_type, media_url, media_mime, media_alt, media_width, media_height, media_bg_color, media_lqip, country_code, client_id, created_at, updated_at, tip_amount_cents";
  const postValues = [
    id,
    user.id,
    communityId,
    communityVisibility,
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
    clientId,
    now,
    now,
    tipAmountCents,
  ];
  const placeholders = postValues.map(() => "?").join(", ");
  const inserted = communityId
    ? await db.run(
        `INSERT INTO posts (${postColumns}) SELECT ${placeholders}
         WHERE EXISTS (SELECT 1 FROM communities WHERE id = ? AND owner_id = ? AND COALESCE(archived_at, 0) = 0)`,
        ...postValues,
        communityId,
        user.id
      )
    : await db.run(`INSERT INTO posts (${postColumns}) VALUES (${placeholders})`, ...postValues);
  if (communityId && inserted.changes === 0) {
    const currentCircle = await db.get<{ owner_id: string; archived_at: number }>(
      "SELECT owner_id, COALESCE(archived_at, 0) as archived_at FROM communities WHERE id = ?",
      communityId
    );
    if (!currentCircle || Number(currentCircle.archived_at) > 0) {
      return NextResponse.json({ error: "Circle not found" }, { status: 404 });
    }
    return NextResponse.json(
      { error: currentCircle.owner_id === user.id ? "Circle permissions changed while publishing. Please try again." : "Only the Circle owner can publish to it." },
      { status: currentCircle.owner_id === user.id ? 409 : 403 }
    );
  }

  // The slides, in the author's order. posts.media_url already carries the
  // first one for every legacy reader; this table is what makes it a carousel.
  for (let i = 0; i < items.length; i++) {
    await db.run(
      `INSERT INTO post_media (id, post_id, position, media_url, mime, width, height, bg_color, lqip)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      newId("pmd"),
      id,
      i,
      items[i].url,
      items[i].mime,
      items[i].width,
      items[i].height,
      items[i].bg,
      items[i].lqip
    );
  }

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
