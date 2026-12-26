import { NextResponse } from "next/server";
import { getCloudflareBindings, getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { getPostMediaAccess } from "@/lib/circles";
import { canViewStoryMedia } from "@/lib/story-media-access";
import { can, effectivePermissions } from "@/lib/staff";
import { logError } from "@/lib/error-log";
import { readR2Object, type R2ishBucket } from "@/lib/r2-read";

/**
 * Serves an uploaded asset.
 *
 * Visibility rules:
 *  - Post-backed media inherits the post's author, Circle, moderation, and
 *    membership visibility; story media inherits its follower/close-friends
 *    audience. Circle images are authorized against Circle visibility on every
 *    read; current user avatars/covers remain independent profile surfaces.
 *  - `store` assets are PAID deliverables. Only the seller who owns the file
 *    and buyers with an order for a product using it may read it. The bytes are
 *    never publicly cacheable, so the gate actually holds.
 *  - `chat` assets belong to a private conversation and require a signed-in
 *    member of a conversation where that file was actually sent.
 */
export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const db = await getDb();
  const asset = await db.get<{
    uploader_id: string;
    mime_type: string;
    storage_path: string;
    purpose: string;
    filename: string;
    content_hash: string;
    size_bytes: number;
  }>(
    "SELECT uploader_id, mime_type, storage_path, purpose, filename, COALESCE(content_hash, '') as content_hash, size_bytes FROM media_assets WHERE id = ?",
    id
  );

  if (!asset) {
    return NextResponse.json({ error: "Media not found" }, { status: 404 });
  }

  const purpose = (asset.purpose || "").toLowerCase();
  const gated = purpose === "store" || purpose === "chat";
  const user = await getCurrentUser();

  if (gated) {
    if (!user) {
      return NextResponse.json({ error: "Sign in to view this file" }, { status: 401 });
    }

    let allowed = user.id === asset.uploader_id;
    if (!allowed) {
      // Staff reach a gated file only through the capability that needs it:
      // support reading a chat, finance settling a store dispute.
      const perms = await effectivePermissions(user);
      allowed = purpose === "chat" ? can(perms, "chats.view") : can(perms, "money.settle");
    }

    if (!allowed && purpose === "store") {
      // Buyer of any product that delivers this very file. An order row only
      // exists once payment has settled, so its presence is the entitlement.
      const order = await db.get(
        `SELECT 1 FROM store_orders o
         JOIN store_products p ON p.id = o.product_id
         WHERE p.file_media_id = ? AND o.buyer_id = ?
         LIMIT 1`,
        id,
        user.id
      );
      allowed = Boolean(order);
    }

    if (!allowed && purpose === "chat") {
      // Member of a conversation where this file was actually sent.
      const member = await db.get(
        `SELECT 1 FROM messages m
         JOIN conversation_members cm ON cm.conversation_id = m.conversation_id
         WHERE m.media_url = ? AND cm.user_id = ?
         LIMIT 1`,
        `/api/media/${id}`,
        user.id
      );
      allowed = Boolean(member);
    }

    if (!allowed) {
      return NextResponse.json(
        { error: purpose === "store" ? "Buy this product to download the file" : "You don't have access to this file" },
        { status: 403 }
      );
    }
  }

  const mediaUrl = `/api/media/${id}`;
  const postAccess = await getPostMediaAccess(db, mediaUrl, user?.id);
  const surfaceRefs = await db.get<{ has_story: number; profile_image: number }>(
    `SELECT
       CASE WHEN EXISTS (SELECT 1 FROM stories s WHERE s.media_url = ?) THEN 1 ELSE 0 END as has_story,
       CASE WHEN EXISTS (SELECT 1 FROM users u WHERE u.avatar_url = ? OR u.cover_url = ?) THEN 1 ELSE 0 END as profile_image`,
    mediaUrl,
    mediaUrl,
    mediaUrl
  );
  const circleImageRefs = await db.get<{ has_reference: number; readable_reference: number }>(
    `SELECT
       CASE WHEN EXISTS (
         SELECT 1 FROM communities c WHERE c.avatar_url = ? OR c.cover_url = ?
       ) THEN 1 ELSE 0 END as has_reference,
       CASE WHEN EXISTS (
         SELECT 1 FROM communities c
         WHERE (c.avatar_url = ? OR c.cover_url = ?)
           AND (
             c.owner_id = ?
             OR EXISTS (SELECT 1 FROM community_members cm WHERE cm.community_id = c.id AND cm.user_id = ?)
             OR (COALESCE(c.archived_at, 0) = 0
                 AND COALESCE(c.visibility, CASE WHEN COALESCE(c.is_private, 0) = 1 THEN 'private' ELSE 'public' END) IN ('public', 'hybrid'))
           )
       ) THEN 1 ELSE 0 END as readable_reference`,
    mediaUrl,
    mediaUrl,
    mediaUrl,
    mediaUrl,
    user?.id || "",
    user?.id || ""
  );
  const hasStoryReference = Number(surfaceRefs?.has_story || 0) > 0;
  const profileImageSurface = Number(surfaceRefs?.profile_image || 0) > 0;
  const hasCircleImageReference = Number(circleImageRefs?.has_reference || 0) > 0;
  const readableCircleImageSurface = Number(circleImageRefs?.readable_reference || 0) > 0;
  const readableStorySurface = hasStoryReference && await canViewStoryMedia(db, mediaUrl, user?.id);
  const readablePostSurface = postAccess.hasPostReference && postAccess.allowed;
  const hasReadableSurface = readablePostSurface || readableStorySurface || profileImageSurface || readableCircleImageSurface;
  if ((postAccess.hasPostReference || hasStoryReference || hasCircleImageReference) && !hasReadableSurface) {
    return NextResponse.json({ error: "Media not found" }, { status: 404 });
  }
  // Circle and story access can change when membership, archive state,
  // close-friends lists, moderation, or the story's 24-hour window changes.
  // Those bytes never enter a shared/browser cache.
  const circleScopedMedia = (postAccess.hasCircleReference || hasCircleImageReference) && !profileImageSurface;
  const privatePostMedia =
    postAccess.hasPostReference && postAccess.allowed && !postAccess.publiclyAccessible && !profileImageSurface;
  const storyScopedMedia =
    hasStoryReference && readableStorySurface && !profileImageSurface &&
    (!postAccess.hasPostReference || !postAccess.publiclyAccessible);
  const accessScopedMedia = circleScopedMedia || privatePostMedia || storyScopedMedia;

  const headers: Record<string, string> = {
    "Content-Type": asset.mime_type,
    // Ordinary public content is immutable and CDN/browser cached for a year.
    // Circle, private-profile, and story-scoped media is re-authorized on every
    // request so access changes take effect immediately.
    "Cache-Control": accessScopedMedia
      ? "private, no-store"
      : gated
        ? "private, max-age=3600, must-revalidate, no-transform"
        : "public, max-age=31536000, immutable",
    "X-Content-Type-Options": "nosniff",
    // Stored files are attachments, never active content rendered on our origin.
    "Content-Disposition": `inline; filename="${asset.filename.replace(/[^\w.\-]/g, "_")}"`,
    "Cross-Origin-Resource-Policy": "same-site",
  };

  // Strong validator from the bytes themselves, so it cannot collide across
  // re-uploads the way a timestamp can. Assets uploaded before hashes existed
  // fall back to a stable per-asset value (weaker, but still revalidatable).
  const etag = `"${asset.content_hash || `id-${id}`}"`;
  headers["ETag"] = etag;

  const ifNoneMatch = req.headers.get("if-none-match") || "";
  if (ifNoneMatch && ifNoneMatch.split(",").some((tag) => tag.trim() === etag || tag.trim() === `W/${etag}`)) {
    // Access was already decided above, so a 304 here never leaks a gated file.
    return new NextResponse(null, { status: 304, headers });
  }

  // ── Range: the request a video player actually makes ────────────────────
  // A media pipeline does not download a clip sequentially and hope: it asks
  // for the byte ranges holding the MP4's metadata atom — often at the TAIL of
  // a phone recording — and a server that answers every range with 200 and the
  // whole body leaves the element waiting on a download it may never finish
  // on a radio. "The video is not playing", from a phone whose feed box sat
  // wearing its blur placeholder twenty seconds in, was exactly that wait.
  // So: Accept-Ranges on every answer, 206 with exact Content-Range and
  // Content-Length for satisfiable ranges, 416 with `bytes */size` for
  // impossible ones. A ranged answer allocates only the slice it serves; a
  // whole GET buffers the object exactly as this route always has, because a
  // stream body would go out chunked and drop the Content-Length a player
  // needs to trust the server.
  const total = Number(asset.size_bytes) || 0;
  let range: { start: number; end: number } | null = null;
  let unsatisfiable = false;
  const rangeHeader = req.headers.get("range");
  if (total > 0 && rangeHeader) {
    const m = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
    if (m && (m[1] || m[2])) {
      if (!m[1]) {
        // Suffix form: the last N bytes — the moov atom's usual address.
        const tail = Number(m[2]);
        range = { start: Math.max(0, total - tail), end: total - 1 };
      } else {
        const start = Number(m[1]);
        const end = m[2] ? Math.min(Number(m[2]), total - 1) : total - 1;
        if (start >= total || start > end) unsatisfiable = true;
        else range = { start, end };
      }
    }
  }
  if (unsatisfiable) {
    return new NextResponse(null, {
      status: 416,
      headers: { ...headers, "Accept-Ranges": "bytes", "Content-Range": `bytes */${total}` },
    });
  }
  if (total > 0) {
    headers["Accept-Ranges"] = "bytes";
    headers["Content-Length"] = String(range ? range.end - range.start + 1 : total);
    if (range) headers["Content-Range"] = `bytes ${range.start}-${range.end}/${total}`;
  }
  const status = range ? 206 : 200;

  if (asset.storage_path.startsWith("r2://")) {
    const { MEDIA_BUCKET } = await getCloudflareBindings();
    if (!MEDIA_BUCKET) return NextResponse.json({ error: "R2 storage unavailable" }, { status: 500 });
    const key = asset.storage_path.slice("r2://".length);
    // The real R2 binding honours the range option and returns only the asked
    // slice; the local miniflare shim does the same. A ranged request therefore
    // allocates the slice, never the file. A whole GET buffers the object exactly
    // as this route always has — a stream body would go out chunked and lose the
    // Content-Length this contract promises, and the old behaviour is the ceiling,
    // not the floor: nothing allocates more than it did before ranges existed.
    const read = await readR2Object(MEDIA_BUCKET as unknown as R2ishBucket, key, range ?? undefined);
    if (read.ok === false && read.missing) {
      return NextResponse.json({ error: "Media not found" }, { status: 404 });
    }
    if (read.ok === false) {
      // Measured in production: `head:500 cr=null ar=null, tail:500 cr=null
      // ar=null, nocache:206` for one clip, and 206/206/206 for the same clip
      // thirty seconds later. A transient upstream read used to escape this
      // handler as a bare 500 — the one status that tells a player "do not ask
      // again", on the two requests a player makes first. So: one retry inside
      // readR2Object, then 503 with Retry-After (an honest "ask again"), the
      // range contract's own header still on the answer, and the failure
      // written to the error ledger instead of vanishing.
      void logError({
        source: "request",
        message: `media read failed after ${read.attempts} attempt(s) for ${id}: ${read.error}`,
        path: `/api/media/${id}`,
      });
      return NextResponse.json(
        { error: "Media storage is busy — ask again" },
        { status: 503, headers: { ...headers, "Retry-After": "1" } }
      );
    }
    return new NextResponse(read.data, { status, headers });
  }

  const fs = await import("node:fs");
  if (!fs.existsSync(asset.storage_path)) {
    return NextResponse.json({ error: "Media not found" }, { status: 404 });
  }
  // Local/dev storage answers with a buffered slice: a stream body would go
  // out chunked and Node would strip the Content-Length this contract
  // promises. Production serves from R2 above, streamed, where HTTP/2 and
  // Content-Range carry the size instead.
  const data = fs.readFileSync(asset.storage_path);
  return new NextResponse(range ? data.subarray(range.start, range.end + 1) : data, { status, headers });
}
