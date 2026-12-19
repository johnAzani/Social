import { getDb } from "./db";
import { PUBLIC_ORIGIN } from "./brand";
import { hiResAvatar } from "./avatar";

/**
 * What a push notification looks like: whose face it carries, and what picture
 * it opens to.
 *
 * The request was plain — "I want the push notifications to have the profile
 * photo of the sender, it can have the post video or photo" — and the app was
 * already half way there: the client's own local alerts pass `senderAvatar`,
 * and `sendWebPush` accepted an `image`. But the *server* push, which is the one
 * that arrives when the app is closed and therefore the only one that matters
 * for a person who left, hardcoded the brand icon:
 *
 *     icon: "/icons/icon-192.png"
 *
 * So every like, comment, follow and message arrived wearing the same logo. The
 * tray could not say who knocked without being read — which is the whole job of
 * a notification.
 *
 * Three rules this file exists to keep, each one a way a rich notification goes
 * wrong in production:
 *
 *  1. **A push image must be a URL the phone can fetch with no session.** The
 *     service worker asks Chrome to load it, and FCM's own fetcher asks it, and
 *     neither carries a cookie. `/api/media/{id}` serves `post`, `story`,
 *     `avatar`, `cover` and `ad` assets to anybody with the id, but `store` and
 *     `chat` assets are gated on purpose — so a chat photo must never become a
 *     push image. It would not leak (the gate holds); it would just render as
 *     nothing, and a notification with a hole where the picture should be looks
 *     broken rather than modest. Chat pushes get the sender's face and no big
 *     picture, which is what a messaging app does.
 *  2. **A video is not a picture.** Chrome decodes `image` as a raster; handing
 *     it an MP4 URL yields no image at all. There is no server-side poster frame
 *     (this repo deliberately ships no image library — thumbnails are made on
 *     the phone at pick time), so a video post gets the author's face and the
 *     body says what it is. Inventing a blurred placeholder would promise a
 *     preview and deliver fog.
 *  3. **Never inline bytes.** `post_media.lqip` is a data URL up to 1600
 *     characters; a Web Push payload is encrypted, size-limited by the push
 *     service and paid for on a metered radio. `data:` is refused here, not
 *     truncated later.
 *
 * Everything is best-effort: a database hiccup returns `{}` and the push still
 * goes out wearing the brand icon. A notification that arrives late-looking is
 * better than one that never arrives because its decoration failed.
 */

export type PushVisuals = {
  /** The sender's face, absolute, or nothing (the brand icon is the fallback). */
  icon?: string;
  /** The post's own picture, absolute, or nothing. Never a gated or video asset. */
  image?: string;
};

/** Notification event types whose `entityId` is a post this person may see. */
const POST_ENTITY_TYPES = new Set([
  "like",
  "repost",
  "comment",
  "post_flagged",
  "comeback_follow",
  "comeback_trending",
]);

/**
 * Absolute and phone-fetchable, or the empty string.
 *
 * Relative paths are resolved against the public origin because FCM's fetcher
 * has no idea what our origin is, and a service worker on a cached shell may be
 * running from a different host than the one that served the API.
 */
export function absoluteMediaUrl(raw: unknown): string {
  const t = String(raw ?? "").trim();
  if (!t) return "";
  // Rule 3: no inlined bytes, whatever they are.
  if (t.startsWith("data:")) return "";
  if (t.startsWith("https://")) return t;
  // A plain http:// asset on an https app is mixed content the phone refuses.
  if (t.startsWith("http://")) return "";
  // Protocol-relative must be tested BEFORE the rooted-path branch: `//host/x`
  // starts with "/" too, and gluing our origin onto it produces
  // `https://elsku.com//host/x` — a URL that resolves to nothing on our own
  // domain, which is a dead image with our name on it.
  if (t.startsWith("//")) return "";
  if (t.startsWith("/")) return `${PUBLIC_ORIGIN}${t}`;
  // Anything else (a scheme we do not know, a protocol-relative URL) is refused
  // rather than guessed at: a wrong host in a notification is a dead image.
  return "";
}

/** The sender's face at notification size, or "". */
export async function actorIconUrl(actorId?: string | null): Promise<string> {
  const id = String(actorId || "").trim();
  if (!id) return "";
  try {
    const db = await getDb();
    const row = await db.get<{ avatar_url?: string }>("SELECT avatar_url FROM users WHERE id = ?", id);
    // 192px is the tray's large-icon size: sharp on a phone, and a fraction of
    // the 1024px rendition the profile viewer asks for. `hiResAvatar` only
    // rewrites Google's lh3 URLs; our own assets pass through untouched.
    return absoluteMediaUrl(hiResAvatar(String(row?.avatar_url || ""), 192));
  } catch {
    return "";
  }
}

/**
 * The picture a post should show in the tray: the first image of a multi-post,
 * else the legacy single `media_url` — and only when it really is an image.
 */
export async function postImageUrl(postId?: string | null): Promise<string> {
  const id = String(postId || "").trim();
  if (!id) return "";
  try {
    const db = await getDb();
    const multi = await db.get<{ media_url?: string; mime?: string }>(
      `SELECT media_url, mime FROM post_media
        WHERE post_id = ? AND mime LIKE 'image/%'
        ORDER BY position ASC LIMIT 1`,
      id
    );
    if (multi?.media_url) return absoluteMediaUrl(multi.media_url);
    const single = await db.get<{ media_url?: string; media_mime?: string }>(
      "SELECT media_url, media_mime FROM posts WHERE id = ?",
      id
    );
    // Rule 2: a video's URL is not a picture, so it is not offered as one.
    if (single?.media_url && String(single.media_mime || "").startsWith("image/")) {
      return absoluteMediaUrl(single.media_url);
    }
    return "";
  } catch {
    return "";
  }
}

/**
 * Resolve both visuals for one notification. Never throws, never blocks: the
 * caller is a request path that has already decided to notify.
 */
export async function visualsFor(params: {
  actorId?: string | null;
  type: string;
  entityId?: string | null;
}): Promise<PushVisuals> {
  const out: PushVisuals = {};
  const icon = await actorIconUrl(params.actorId);
  if (icon) out.icon = icon;
  if (params.entityId && POST_ENTITY_TYPES.has(String(params.type || ""))) {
    const image = await postImageUrl(params.entityId);
    if (image) out.image = image;
  }
  return out;
}
