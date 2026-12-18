/**
 * One shape for every post's media, old and new.
 *
 * Carousels live in `post_media` (slides in the author's order); posts from
 * before carousels — and single-media posts forever — keep their media in the
 * `posts.media_*` columns. The render layer must never branch on "old vs new",
 * so every post row leaves the server carrying a `media` array: the stored
 * slides when they exist, otherwise the legacy columns synthesised into
 * exactly one slide.
 */

export type PostSlide = {
  position: number;
  url: string;
  mime: string;
  width: number;
  height: number;
  bg_color: string;
  lqip: string;
};

export type MediaBearing = {
  id: string;
  media_url?: string | null;
  media_mime?: string | null;
  media_width?: number | null;
  media_height?: number | null;
  media_bg_color?: string | null;
  media_lqip?: string | null;
};

type DbAll = {
  // Parameterised loosely on purpose: the concrete client types its params as
  // SqlParam[], and this helper only ever forwards post ids.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  all: (sql: string, ...params: any[]) => Promise<Record<string, unknown>[]>;
};

export async function attachMediaLists<T extends MediaBearing>(
  db: DbAll,
  rows: T[]
): Promise<(T & { media: PostSlide[] })[]> {
  const ids = rows.filter((r) => r.media_url).map((r) => r.id);
  const byPost = new Map<string, PostSlide[]>();
  if (ids.length > 0) {
    const placeholders = ids.map(() => "?").join(", ");
    const slides = await db.all(
      `SELECT post_id, position, media_url, mime, width, height, bg_color, lqip
       FROM post_media WHERE post_id IN (${placeholders})
       ORDER BY post_id, position`,
      ...ids
    );
    for (const s of slides) {
      const pid = String(s.post_id);
      const list = byPost.get(pid) || [];
      list.push({
        position: Number(s.position || 0),
        url: String(s.media_url || ""),
        mime: String(s.mime || ""),
        width: Number(s.width || 0),
        height: Number(s.height || 0),
        bg_color: String(s.bg_color || ""),
        lqip: String(s.lqip || ""),
      });
      byPost.set(pid, list);
    }
  }
  return rows.map((r) => {
    const stored = byPost.get(r.id);
    if (stored && stored.length > 0) return { ...r, media: stored };
    const media: PostSlide[] = r.media_url
      ? [
          {
            position: 0,
            url: String(r.media_url),
            mime: String(r.media_mime || ""),
            width: Number(r.media_width || 0),
            height: Number(r.media_height || 0),
            bg_color: String(r.media_bg_color || ""),
            lqip: String(r.media_lqip || ""),
          },
        ]
      : [];
    return { ...r, media };
  });
}

/** A carousel holds seven slides: enough for a story, not enough for an album. */
export const MAX_CAROUSEL_SLIDES = 7;
