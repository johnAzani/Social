import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { MEDIA_KINDS, kindOfMime, surfaceLabel } from "@/lib/media-format";
import { normalizeLqip } from "@/lib/lqip";
import { kickMediaSweep } from "@/lib/media-cleanup";

/**
 * Everything one person has uploaded, newest first, cursor-paged.
 *
 * The ledger already exists — every upload through /api/media/upload writes a
 * media_assets row with its uploader, surface (`purpose`), mime, size, duration
 * and timestamp — but until now nobody could see their own side of it: the only
 * reader was the admin storage monitor. This is the owner's view, and a
 * deliberately narrower public view.
 *
 * WHO SEES WHAT, and why the line sits where it does:
 *
 * - The owner sees every byte they have uploaded, including chat attachments,
 *   store deliverables and voice notes, each flagged so the UI can say "Only
 *   you" rather than implying the item is on show. Orphans are flagged too: a
 *   photo whose post was deleted, a story that expired, a profile picture that
 *   was replaced. Storage is real whether or not the thing referencing it still
 *   is, and pretending otherwise is how "why is my 10 GB gone" starts.
 *
 * - Everybody else sees only media they may read RIGHT NOW: a post that still
 *   exists and passes its Circle/account audience, a live story whose follower
 *   and close-friends rules admit them, or the profile's current avatar/cover.
 *   That excludes, on purpose:
 *     * `chat` and `store` — /api/media/:id already gates the bytes, so listing
 *       their ids here would hand out metadata (filename, size, when) that the
 *       byte gate was built to protect;
 *     * voice notes recorded in a chat — these carry `purpose='voice'`, which
 *       the byte gate does NOT gate, so the only thing standing between a
 *       private voice note and the open web is this query;
 *     * expired stories, deleted posts, superseded profile photos — the owner
 *       took them down, or time did; a gallery must not resurrect them;
 *     * ad creatives — a pending or rejected creative is not public just
 *       because it was uploaded;
 *     * Circle-post media — it lives in the Circle's own Media tab
 *       (GET /api/communities/:id/media), not the personal gallery, for
 *       the owner too (owner directive, 2027-01-02). An asset a personal
 *       post also uses stays.
 *
 * - A private account's gallery is for its accepted followers, mirroring the
 *   rule the feed applies to its posts (`is_private`), including the anonymous
 *   case. A blocked viewer and a suspended owner get nothing, with the reason
 *   named in the response: an empty grid that does not say why is the silence
 *   this repo keeps paying for.
 */

/** One page of a grid: enough to fill several screens, small enough that the
 * lazy-loaded thumbnails it implies stay inside a phone's budget. */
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
  in_post: number;
  in_live_story: number;
  in_story: number;
  in_message: number;
  is_current_avatar: number;
  is_current_cover: number;
  in_ad: number;
  in_ad_creative: number;
  in_store: number;
};

/** Attached to a chat message — the test that makes a `voice` asset private. */
const IN_MESSAGE = `EXISTS (SELECT 1 FROM messages msg WHERE msg.media_url = '/api/media/' || m.id)`;
/** A surface whose bytes /api/media/:id already gates, plus anything living in a chat.
 * No placeholders: the purpose test is a literal list and the message test is a join. */
const PRIVATE_EXPR = `(lower(COALESCE(m.purpose, '')) IN ('chat', 'store') OR ${IN_MESSAGE})`;
/** The asset lives in a post on one side of the Circle line. Personal
 * profile ≠ Circle shelf (owner directive, 2027-01-02): an upload whose
 * only post-home is a Circle post belongs to the Circle's own Media tab
 * (GET /api/communities/:id/media), not this personal gallery — for the
 * owner and visitors alike. An asset also used by a personal post stays. */
const IN_CIRCLE_POST = `EXISTS (SELECT 1 FROM posts p WHERE (p.media_url = '/api/media/' || m.id OR p.id IN (SELECT pm.post_id FROM post_media pm WHERE pm.media_url = '/api/media/' || m.id)) AND p.community_id IS NOT NULL)`;
const IN_PERSONAL_POST = `EXISTS (SELECT 1 FROM posts p WHERE (p.media_url = '/api/media/' || m.id OR p.id IN (SELECT pm.post_id FROM post_media pm WHERE pm.media_url = '/api/media/' || m.id)) AND p.community_id IS NULL)`;
/** Readable right now: an accessible post, an unexpired story the viewer may see,
 * or the current profile image. Placeholders include Circle scope and story audience. */
// A post under a moderator's flag is not public right now, whatever its author
// can still see on their own profile — so its photo is not reachable through
// the media route either. Quarantine that leaks the image and hides the caption
// is not quarantine.
const PUBLIC_NOW = `(
  EXISTS (
    SELECT 1 FROM posts p LEFT JOIN communities c ON c.id = p.community_id
    WHERE (p.media_url = '/api/media/' || m.id
           OR p.id IN (SELECT pm.post_id FROM post_media pm WHERE pm.media_url = '/api/media/' || m.id))
      AND COALESCE(p.flagged_at, 0) = 0 AND COALESCE(p.circle_hidden_at, 0) = 0
      AND (p.community_id IS NULL OR (
        c.id IS NOT NULL AND COALESCE(c.archived_at, 0) = 0
        AND (
          COALESCE(c.visibility, CASE WHEN COALESCE(c.is_private, 0) = 1 THEN 'private' ELSE 'public' END) = 'public'
          OR c.owner_id = ?
          OR EXISTS (SELECT 1 FROM community_members cm WHERE cm.community_id = c.id AND cm.user_id = ?)
          OR (COALESCE(c.visibility, 'public') = 'hybrid' AND COALESCE(p.community_visibility, 'public') = 'public')
        )
      ))
  )
  OR EXISTS (
    SELECT 1 FROM stories s JOIN users su ON su.id = s.author_id
    WHERE s.media_url = '/api/media/' || m.id AND s.expires_at > ? AND COALESCE(su.is_suspended, 0) = 0
      AND (s.author_id = ? OR EXISTS (
        SELECT 1 FROM follows f_story WHERE f_story.follower_id = ? AND f_story.following_id = s.author_id
      ))
      AND (s.author_id = ? OR COALESCE(s.audience, 'all') = 'all' OR (
        s.audience = 'close' AND EXISTS (
          SELECT 1 FROM close_friends cf_story WHERE cf_story.user_id = s.author_id AND cf_story.friend_id = ?
        )
      ))
  )
  OR EXISTS (SELECT 1 FROM users u WHERE u.id = m.uploader_id
             AND (u.avatar_url = '/api/media/' || m.id OR u.cover_url = '/api/media/' || m.id))
)`;

export async function GET(req: Request, context: { params: Promise<{ username: string }> }) {
  const { username } = await context.params;
  const me = await getCurrentUser();
  const db = await getDb();
  const now = Date.now();

  const owner = await db.get<{ id: string; is_private: number; is_suspended: number }>(
    `SELECT id, COALESCE(is_private, 0) as is_private, COALESCE(is_suspended, 0) as is_suspended
     FROM users WHERE username = ?`,
    username.toLowerCase()
  );
  if (!owner) return NextResponse.json({ error: "User not found" }, { status: 404 });

  const isSelf = Boolean(me && me.id === owner.id);

  const empty = (restricted: string | null, scope: "self" | "public") =>
    NextResponse.json({
      scope,
      restricted,
      items: [],
      totals: { items: 0, bytes: 0, by_kind: MEDIA_KINDS.map((k) => ({ kind: k, items: 0, bytes: 0 })) },
      next_cursor: null,
    });

  if (!isSelf) {
    const blocked = Boolean(
      me &&
        (await db.get(
          `SELECT 1 FROM blocked_users
           WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)
           LIMIT 1`,
          owner.id,
          me.id,
          me.id,
          owner.id
        ))
    );
    if (blocked) return empty("blocked", "public");
    if (owner.is_suspended) return empty("suspended", "public");
    if (owner.is_private) {
      const following = Boolean(
        me && (await db.get("SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?", me.id, owner.id))
      );
      if (!following) return empty("private", "public");
    }
  }

  const url = new URL(req.url);
  const kind = (url.searchParams.get("kind") || "").toLowerCase();
  const surface = (url.searchParams.get("surface") || "").toLowerCase();
  const visibility = (url.searchParams.get("visibility") || "").toLowerCase();
  const cursor = url.searchParams.get("cursor") || "";

  // ── Base: whose uploads, and which of them this viewer may see at all.
  // Kept separate from the chips so the totals can describe the whole visible
  // collection while a filter narrows one page of it.
  // Looking at your own uploads is the moment orphans matter, so it is also the
  // moment they get collected: a replaced avatar, an expired story, a
  // soft-deleted message — anything unreferenced for over a day. Throttled to
  // one indexed pass per isolate per minute, awaited so the totals below cannot
  // count files this request is about to free, and the unattended cron covers
  // galleries nobody opens. Visitors' views kick nothing: the storage is not
  // theirs to sweep.
  if (isSelf) await kickMediaSweep();

  // Circle-post media leaves the personal gallery (see IN_CIRCLE_POST):
  // shown only when a personal post also uses the asset, or no post does
  // (avatars, stories, orphans — those are personal surfaces). Binds no
  // parameters (m.id correlation only), so both param lists stay as-is.
  const baseWhere: string[] = ["m.uploader_id = ?", `(NOT ${IN_CIRCLE_POST} OR ${IN_PERSONAL_POST})`];
  const baseParams: (string | number)[] = [owner.id];
  if (isSelf) {
    if (visibility === "private") baseWhere.push(PRIVATE_EXPR);
    else if (visibility === "public") baseWhere.push(`NOT ${PRIVATE_EXPR}`);
    // PRIVATE_EXPR binds nothing, so neither branch adds a parameter.
  } else {
    baseWhere.push(`NOT ${PRIVATE_EXPR}`, PUBLIC_NOW);
    baseParams.push(
      me?.id || "",
      me?.id || "", // Circle owner + membership
      now,
      me?.id || "",
      me?.id || "", // story author + follower access
      me?.id || "",
      me?.id || ""  // story author + close-friend access
    );
  }
  const baseWhereSql = baseWhere.join(" AND ");

  // ── Totals over the whole visible set.
  const totalsRow = await db.get<{ items: number; bytes: number }>(
    `SELECT COUNT(*) as items, COALESCE(SUM(m.size_bytes), 0) as bytes FROM media_assets m WHERE ${baseWhereSql}`,
    ...baseParams
  );
  const byKind = await db.all<{ kind: string; items: number; bytes: number }>(
    `SELECT CASE
        WHEN m.mime_type LIKE 'image/%' THEN 'image'
        WHEN m.mime_type LIKE 'video/%' THEN 'video'
        WHEN m.mime_type LIKE 'audio/%' THEN 'audio'
        ELSE 'file'
      END as kind,
      COUNT(*) as items, COALESCE(SUM(m.size_bytes), 0) as bytes
     FROM media_assets m WHERE ${baseWhereSql} GROUP BY kind`,
    ...baseParams
  );

  // ── Page: base + chips + cursor.
  const pageWhere = [...baseWhere];
  const pageParams = [...baseParams];
  if (MEDIA_KINDS.includes(kind as (typeof MEDIA_KINDS)[number])) {
    if (kind === "file") {
      pageWhere.push(
        `m.mime_type NOT LIKE 'image/%' AND m.mime_type NOT LIKE 'video/%' AND m.mime_type NOT LIKE 'audio/%'`
      );
    } else {
      pageWhere.push(`m.mime_type LIKE ?`);
      pageParams.push(`${kind}/%`);
    }
  }
  if (surface) {
    pageWhere.push(`lower(COALESCE(m.purpose, '')) = ?`);
    pageParams.push(surface);
  }
  if (cursor) {
    // (created_at, id) descending: a page never shifts when a new upload lands
    // mid-scroll, which is the same guarantee the ranked feed makes.
    const [ts, id] = cursor.split("|");
    const at = Number(ts);
    if (Number.isFinite(at) && id) {
      pageWhere.push(`(m.created_at < ? OR (m.created_at = ? AND m.id < ?))`);
      pageParams.push(at, at, id);
    }
  }

  const rows = await db.all<Row>(
    `SELECT m.id, m.mime_type,
            CASE WHEN m.mime_type LIKE 'video/%' THEN COALESCE(m.lqip, '') ELSE '' END as lqip,
            m.size_bytes, COALESCE(m.purpose, '') as purpose, m.filename,
            m.created_at, COALESCE(m.duration_ms, 0) as duration_ms,
            EXISTS (SELECT 1 FROM posts p WHERE p.media_url = '/api/media/' || m.id) as in_post,
            EXISTS (
              SELECT 1 FROM stories s JOIN users su ON su.id = s.author_id
              WHERE s.media_url = '/api/media/' || m.id AND s.expires_at > ? AND COALESCE(su.is_suspended, 0) = 0
                AND (s.author_id = ? OR EXISTS (
                  SELECT 1 FROM follows f_story WHERE f_story.follower_id = ? AND f_story.following_id = s.author_id
                ))
                AND (s.author_id = ? OR COALESCE(s.audience, 'all') = 'all' OR (
                  s.audience = 'close' AND EXISTS (
                    SELECT 1 FROM close_friends cf_story WHERE cf_story.user_id = s.author_id AND cf_story.friend_id = ?
                  )
                ))
            ) as in_live_story,
            EXISTS (SELECT 1 FROM stories s WHERE s.media_url = '/api/media/' || m.id) as in_story,
            ${IN_MESSAGE} as in_message,
            EXISTS (SELECT 1 FROM users u WHERE u.id = m.uploader_id AND u.avatar_url = '/api/media/' || m.id) as is_current_avatar,
            EXISTS (SELECT 1 FROM users u WHERE u.id = m.uploader_id AND u.cover_url = '/api/media/' || m.id) as is_current_cover,
            EXISTS (SELECT 1 FROM ad_campaigns a WHERE a.creative_url = '/api/media/' || m.id) as in_ad,
            EXISTS (SELECT 1 FROM ad_creatives ac WHERE ac.creative_url = '/api/media/' || m.id) as in_ad_creative,
            EXISTS (SELECT 1 FROM store_products sp WHERE sp.file_media_id = m.id) as in_store
     FROM media_assets m
     WHERE ${pageWhere.join(" AND ")}
     ORDER BY m.created_at DESC, m.id DESC
     LIMIT ?`,
    now,
    me?.id || "",
    me?.id || "", // story author + follower access
    me?.id || "",
    me?.id || "", // story author + close-friend access
    ...pageParams,
    PAGE + 1
  );

  const page = rows.slice(0, PAGE);
  const next = rows.length > PAGE ? page[page.length - 1] : null;

  const items = page.map((r) => {
    const purpose = (r.purpose || "").toLowerCase();
    // Private to the owner: a gated surface, or anything that lives in a chat.
    // For everybody else these rows were excluded in SQL, so the flag is false.
    const isPrivate = isSelf && (purpose === "chat" || purpose === "store" || Boolean(r.in_message));
    // Attached to nothing at all: a deleted post, a replaced profile picture, a
    // creative whose campaign has gone. Only meaningful to the owner, and only
    // worth a badge when nothing else already explains the tile — an expired
    // story says so itself, so `in_story` (live or not) suppresses this one.
    const detached =
      !r.in_post &&
      !r.in_story &&
      !r.is_current_avatar &&
      !r.is_current_cover &&
      !r.in_ad &&
      !r.in_ad_creative &&
      !r.in_store &&
      !r.in_message;
    return {
      id: r.id,
      url: `/api/media/${r.id}`,
      kind: kindOfMime(r.mime_type),
      mime_type: r.mime_type,
      lqip: normalizeLqip(r.lqip),
      filename: r.filename,
      size_bytes: Number(r.size_bytes || 0),
      duration_ms: Number(r.duration_ms || 0),
      purpose,
      surface: surfaceLabel(purpose),
      created_at: Number(r.created_at || 0),
      private: isPrivate,
      expired_story: Boolean(r.in_story) && !Boolean(r.in_live_story),
      detached: Boolean(detached),
    };
  });

  const kindCounts = new Map(byKind.map((k) => [k.kind, k]));
  return NextResponse.json({
    scope: isSelf ? "self" : "public",
    restricted: null,
    items,
    totals: {
      items: Number(totalsRow?.items || 0),
      bytes: Number(totalsRow?.bytes || 0),
      by_kind: MEDIA_KINDS.map((k) => ({
        kind: k,
        items: Number(kindCounts.get(k)?.items || 0),
        bytes: Number(kindCounts.get(k)?.bytes || 0),
      })),
    },
    next_cursor: next ? `${next.created_at}|${next.id}` : null,
  });
}
