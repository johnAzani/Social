import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { normalizeHexColor } from "@/lib/dominant-color";
import { normalizeLqip } from "@/lib/lqip";

/**
 * The heal for videos that predate frame measurement.
 *
 * "This video is not loading instantly fast." A photo's first paint in the
 * feed is a preview OF the photo — a 24px blur-up measured at pick time and
 * carried in the ledger. Videos posted before the measurement existed have
 * nothing to wear: their reserved box pulses grey, labelled VIDEO, until the
 * clip's own bytes arrive over the radio.
 *
 * The owner's device can close that gap from inside the feed: the first time
 * it decodes a frame on a bare stage, it measures the frame (same canvas, same
 * blur-up) and offers it here. This route fills EVERY empty copy of the
 * placeholder — the asset row and every post, post_media, message and story
 * row that references it — so the next feed paint, on every device and
 * offline included, is a preview of the video instead of a description of it.
 *
 * Four guards, because a heal is a kindness and not a rewrite:
 *   - a session, and the asset's uploader_id must be that session (403 else):
 *     a viewer's radio is not a migration tool;
 *   - every UPDATE fills ONLY rows whose lqip (or whose width) is still empty:
 *     a frame measured later never overwrites one measured sooner;
 *   - the client asks once per stage, and an asset clothed AND sized answers
 *     { healed: false } without touching anything;
 *   - the shape travels on its own: a stage that already wears a blur-up can
 *     still be the wrong shape (the cured picture wore black bands as tall as
 *     itself, because its ledger row predates dimension measurement), so a
 *     dims-only heal is a heal.
 */
export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let body: { url?: unknown; bg?: unknown; lqip?: unknown; width?: unknown; height?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Bad request" }, { status: 400 });
  }
  const lqip = normalizeLqip(body.lqip);
  const bg = normalizeHexColor(body.bg);
  const dim = (v: unknown) => {
    const n = Math.round(Number(v));
    return Number.isFinite(n) && n > 0 ? Math.min(20000, n) : 0;
  };
  const width = dim(body.width);
  const height = dim(body.height);
  if (!lqip && (!width || !height)) {
    return NextResponse.json({ error: "Nothing to heal with" }, { status: 400 });
  }

  const id = /\/api\/media\/([A-Za-z0-9_-]+)/.exec(String(body.url || ""))?.[1];
  if (!id) return NextResponse.json({ error: "Unknown media" }, { status: 400 });

  const db = await getDb();
  const asset = await db.get<{ id: string; uploader_id: string; lqip: string; width: number }>(
    "SELECT id, uploader_id, lqip, COALESCE(width, 0) AS width FROM media_assets WHERE id = ?",
    id
  );
  if (!asset) return NextResponse.json({ error: "Unknown media" }, { status: 404 });
  if (asset.uploader_id !== user.id) {
    return NextResponse.json({ error: "Only the uploader can heal this media" }, { status: 403 });
  }
  const clothed = !!asset.lqip;
  const sized = (Number(asset.width) || 0) > 0;
  if (clothed && sized) return NextResponse.json({ healed: false, reason: "already clothed" });

  const url = `/api/media/${asset.id}`;
  let healedLqip = false;
  let healedDims = false;
  if (lqip && !clothed) {
    healedLqip = true;
    await db.run("UPDATE media_assets SET lqip = ?, bg_color = ? WHERE id = ? AND lqip = ''", lqip, bg, asset.id);
    await db.run(
      "UPDATE posts SET media_lqip = ?, media_bg_color = ? WHERE media_url = ? AND media_lqip = ''",
      lqip,
      bg,
      url
    );
    await db.run(
      "UPDATE post_media SET lqip = ?, bg_color = ? WHERE media_url = ? AND lqip = ''",
      lqip,
      bg,
      url
    );
    await db.run(
      "UPDATE messages SET media_lqip = ?, media_bg_color = ?, updated_at = ? WHERE media_url = ? AND media_lqip = ''",
      lqip,
      bg,
      Date.now(),
      url
    );
    await db.run("UPDATE stories SET media_lqip = ? WHERE media_url = ? AND media_lqip = ''", lqip, url);
  }
  if (width && height && !sized) {
    healedDims = true;
    await db.run("UPDATE media_assets SET width = ?, height = ? WHERE id = ? AND (width = 0 OR width IS NULL)", width, height, asset.id);
    await db.run(
      "UPDATE posts SET media_width = ?, media_height = ? WHERE media_url = ? AND (media_width = 0 OR media_width IS NULL)",
      width,
      height,
      url
    );
    await db.run(
      "UPDATE post_media SET width = ?, height = ? WHERE media_url = ? AND (width = 0 OR width IS NULL)",
      width,
      height,
      url
    );
  }

  return NextResponse.json({ healed: healedLqip || healedDims, lqip: healedLqip, dims: healedDims });
}
