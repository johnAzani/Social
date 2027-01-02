import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { getCircleSnapshot } from "@/lib/circles";
import { MEDIA_KINDS, kindOfMime } from "@/lib/media-format";
import { normalizeLqip } from "@/lib/lqip";

/**
 * The Circle's own media gallery (owner directive, 2027-01-02: circle
 * media belongs inside the Circle, not on the author's personal
 * profile — the personal gallery now excludes it).
 *
 * Readability mirrors the Circle feed / `canViewCirclePost` exactly:
 * members (owner included) see every post's media; a public Circle is
 * readable by anyone, signed in or not; a hybrid Circle shows
 * non-members only media from explicitly public posts; a private
 * Circle refuses non-members outright. Archived Circles and unknown
 * ids are a clean 404. Flagged or moderator-hidden posts never
 * contribute a tile — the same quarantine the personal gallery applies.
 *
 * Newest first, (created_at, id) cursor-paged like the personal
 * gallery, so a page never shifts when a new upload lands mid-scroll.
 */

const PAGE = 24;

type Row = {
  id: string;
  mime_type: string;
  lqip: string;
  size_bytes: number;
  purpose: string;
  filename: string;
  created_at: number;
  duration_ms: number;
  post_id: string | null;
};

export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  const { id } = await context.params;
  const db = await getDb();

  const snap = await getCircleSnapshot(db, id, user?.id);
  if (!snap || snap.archived_at > 0) return NextResponse.json({ error: "Circle not found" }, { status: 404 });
  if (snap.visibility === "private" && !snap.is_member) {
    return NextResponse.json({ error: "Only Circle members can see this Circle's media." }, { status: 403 });
  }

  const url = new URL(req.url);
  const kind = (url.searchParams.get("kind") || "").toLowerCase();
  const cursor = url.searchParams.get("cursor") || "";

  const where: string[] = [
    "p.community_id = ?",
    "COALESCE(p.flagged_at, 0) = 0",
    "COALESCE(p.circle_hidden_at, 0) = 0",
  ];
  const whereParams: (string | number)[] = [id];
  if (snap.visibility === "hybrid" && !snap.is_member) {
    where.push("COALESCE(p.community_visibility, 'public') = 'public'");
  }
  if (MEDIA_KINDS.includes(kind as (typeof MEDIA_KINDS)[number])) {
    if (kind === "file") {
      where.push("m.mime_type NOT LIKE 'image/%' AND m.mime_type NOT LIKE 'video/%' AND m.mime_type NOT LIKE 'audio/%'");
    } else {
      where.push("m.mime_type LIKE ?");
      whereParams.push(`${kind}/%`);
    }
  }
  if (cursor) {
    const [ts, mid] = cursor.split("|");
    const at = Number(ts);
    if (Number.isFinite(at) && mid) {
      where.push("(m.created_at < ? OR (m.created_at = ? AND m.id < ?))");
      whereParams.push(at, at, mid);
    }
  }

  // Binding order is textual: the post_id subquery's ? (the Circle id)
  // comes first, then the WHERE params, then LIMIT.
  const rows = await db.all<Row>(
    `SELECT m.id, m.mime_type,
            CASE WHEN m.mime_type LIKE 'video/%' THEN COALESCE(m.lqip, '') ELSE '' END as lqip,
            m.size_bytes, COALESCE(m.purpose, '') as purpose, m.filename, m.created_at,
            COALESCE(m.duration_ms, 0) as duration_ms,
            (SELECT p2.id FROM posts p2
              WHERE (p2.media_url = '/api/media/' || m.id
                     OR p2.id IN (SELECT pm.post_id FROM post_media pm WHERE pm.media_url = '/api/media/' || m.id))
                AND p2.community_id = ? AND COALESCE(p2.flagged_at, 0) = 0 AND COALESCE(p2.circle_hidden_at, 0) = 0
              ORDER BY p2.created_at DESC LIMIT 1) as post_id
     FROM media_assets m
     JOIN posts p ON (p.media_url = '/api/media/' || m.id
                      OR p.id IN (SELECT pm.post_id FROM post_media pm WHERE pm.media_url = '/api/media/' || m.id))
     WHERE ${where.join(" AND ")}
     GROUP BY m.id
     ORDER BY m.created_at DESC, m.id DESC
     LIMIT ?`,
    id,
    ...whereParams,
    PAGE + 1
  );

  const page = rows.slice(0, PAGE);
  const next = rows.length > PAGE ? page[page.length - 1] : null;
  return NextResponse.json({
    items: page.map((r) => ({
      id: r.id,
      url: `/api/media/${r.id}`,
      kind: kindOfMime(r.mime_type),
      mime_type: r.mime_type,
      lqip: normalizeLqip(r.lqip),
      filename: r.filename,
      size_bytes: Number(r.size_bytes || 0),
      duration_ms: Number(r.duration_ms || 0),
      purpose: (r.purpose || "").toLowerCase(),
      created_at: Number(r.created_at || 0),
      post_id: r.post_id || null,
    })),
    next_cursor: next ? `${next.created_at}|${next.id}` : null,
  });
}
