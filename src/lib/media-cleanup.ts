// Deleting a post deletes its media.
//
// A post's photograph used to outlive the post by forever. Every deletion path —
// the author's own delete, a moderator's removal, the week-up flag purge —
// removed the `posts` row and let foreign keys take the comments and likes, but
// the upload itself stayed: the `media_assets` row, and behind it the bytes in
// R2, referenced by nothing, still counting against the uploader's storage.
// The gallery had a name for the corpse ("Not in use") and a tooltip that said,
// straight-faced, that it still counts toward your storage. Every deleted post,
// replaced avatar and expired story added to the pile and nothing took it away.
//
// One rule decides everything here:
//
//   a media row goes when NOTHING left on Elsku references it — no post, no
//   LIVE story, no undeleted message, no current avatar, cover or Circle
//   photo, no ad campaign or creative, no store product. (The Circle term
//   arrived 2026-12-30: without it the sweep ate every Circle avatar a day
//   after upload and the Circle page showed a broken image.)
//
// That rule is what makes cascading safe. A photo two posts share survives the
// first post's deletion; the picture that is still somebody's avatar survives
// every post delete on the platform; a voice note sitting in a chat is
// untouched. And because the check runs AFTER the post row is gone, the deleted
// post can never vouch for its own media.
//
// Two mechanisms feed on it:
//
//   deleteUnreferencedMedia(ids) — the cascade, called by each deletion path
//     with the media ids the dying rows referenced.
//   purgeDetachedMedia()        — the sweep, for orphans no event owns: a
//     replaced avatar, an expired story, a soft-deleted message. It waits a day
//     before touching anything, because an upload is unreferenced for the
//     minutes between picking a photo and publishing the post, and a cleanup
//     that eats a composition in progress is data loss with good intentions.
//
// Rows and bytes go together: the row first, then the R2 object, in the same
// order account deletion already uses — a failure between the two leaves an
// invisible orphan object, never a broken file for somebody still referencing
// it.

import { getCloudflareBindings, getDb } from "./db";

const MEDIA_URL_PREFIX = "/api/media/";

/** `posts.media_url` and friends store "/api/media/<id>"; pull the ids out. */
export function mediaIdsFromUrls(urls: Array<string | null | undefined>): string[] {
  const ids: string[] = [];
  for (const raw of urls) {
    const url = String(raw || "");
    if (url.startsWith(MEDIA_URL_PREFIX)) {
      const id = url.slice(MEDIA_URL_PREFIX.length);
      if (id) ids.push(id);
    }
  }
  return Array.from(new Set(ids));
}

/**
 * Can anything still on Elsku show this file to anyone?
 *
 * Only LIVE stories count: an expired story cannot render its media, so an
 * expired story's photo is storage, not content. Only UNDELETED messages count,
 * for the same reason in chat's softer idiom. A sold store product counts like
 * any other reference — the buyer owns that deliverable, which is also why
 * account deletion refuses to touch those bytes.
 */
async function isReferenced(
  db: Awaited<ReturnType<typeof getDb>>,
  mediaId: string,
  now: number
): Promise<boolean> {
  const url = `${MEDIA_URL_PREFIX}${mediaId}`;
  // EXISTS terms in one expression, not a UNION ALL chain: SQLite caps the
  // number of terms in a compound SELECT, and seven branches per probe per
  // sweep candidate is exactly how you find that cap at 2am. One round trip,
  // short-circuiting ORs, no cap to find.
  const row = await db.get<{ one: number }>(
    `SELECT
       EXISTS(SELECT 1 FROM posts WHERE media_url = ?)
       OR EXISTS(SELECT 1 FROM post_media WHERE media_url = ?)
       OR EXISTS(SELECT 1 FROM stories WHERE media_url = ? AND expires_at > ?)
       OR EXISTS(SELECT 1 FROM messages WHERE media_url = ? AND COALESCE(is_deleted, 0) = 0)
       OR EXISTS(SELECT 1 FROM users WHERE avatar_url = ? OR cover_url = ?)
       OR EXISTS(SELECT 1 FROM communities WHERE avatar_url = ? OR cover_url = ?)
       OR EXISTS(SELECT 1 FROM ad_campaigns WHERE creative_url = ?)
       OR EXISTS(SELECT 1 FROM ad_creatives WHERE creative_url = ?)
       OR EXISTS(SELECT 1 FROM store_products WHERE file_media_id = ?)
     AS one`,
    // One bind per placeholder, IN PLACEHOLDER ORDER: posts, post_media,
    // stories(url, now), messages, users(avatar, cover),
    // communities(avatar, cover), ad_campaigns, ad_creatives, store_products. Drift here once threw "wrong number of
    // bindings" per probe and every deletion silently kept its bytes.
    url,
    url,
    url,
    now,
    url,
    url,
    url,
    url,
    url,
    url,
    url,
    mediaId
  );
  return Number(row?.one || 0) === 1;
}

/** The R2 half of a deletion, in account-deletion's exact idiom. */
export async function deleteMediaBytes(rows: Array<{ storage_path?: string | null }>): Promise<number> {
  const { MEDIA_BUCKET } = await getCloudflareBindings();
  if (!MEDIA_BUCKET) return 0; // local dev has no bucket: the row is the truth there
  // The R2 binding type in @opennextjs/cloudflare omits delete() even though the
  // runtime bucket has it; go through the interface directly.
  const bucket = MEDIA_BUCKET as unknown as { delete(key: string): Promise<void> };
  let deleted = 0;
  for (const row of rows) {
    const path = String(row.storage_path || "");
    if (!path.startsWith("r2://")) continue;
    try {
      await bucket.delete(path.slice("r2://".length));
      deleted += 1;
    } catch {
      // An orphan object is recoverable by the next sweep of the bucket; a
      // thrown delete here would stop the rows behind it from being freed.
    }
  }
  return deleted;
}

export interface CascadeResult {
  deleted: string[];
  kept: string[];
  objectsDeleted: number;
}

/**
 * Delete whichever of these media rows nothing references any more.
 *
 * Called AFTER the referring row is gone, so the dying post/message/conversation
 * cannot vouch for its own upload. Anything still referenced — a second post, a
 * live story, an avatar — is left exactly where it is and reported in `kept`.
 */
export async function deleteUnreferencedMedia(mediaIds: string[]): Promise<CascadeResult> {
  const result: CascadeResult = { deleted: [], kept: [], objectsDeleted: 0 };
  const ids = Array.from(new Set(mediaIds.filter(Boolean)));
  if (ids.length === 0) return result;
  try {
    const db = await getDb();
    const now = Date.now();
    const doomed: Array<{ id: string; storage_path: string | null }> = [];
    for (const id of ids) {
      if (await isReferenced(db, id, now)) {
        result.kept.push(id);
        continue;
      }
      const row = await db.get<{ id: string; storage_path: string | null }>(
        "SELECT id, storage_path FROM media_assets WHERE id = ?",
        id
      );
      if (row) doomed.push({ id: String(row.id), storage_path: row.storage_path });
    }
    for (const row of doomed) {
      await db.run("DELETE FROM media_assets WHERE id = ?", row.id);
      result.deleted.push(row.id);
    }
    if (doomed.length > 0) {
      result.objectsDeleted = await deleteMediaBytes(doomed);
      console.log(`[elsku] media cascade: freed ${result.deleted.length} unreferenced upload(s)`);
    }
  } catch (err) {
    // Storage housekeeping must never fail the deletion it follows. The row is
    // already gone; the next sweep can finish the job.
    console.error("[elsku] media cascade failed", err);
  }
  return result;
}

/** A day: long enough to never eat a photo mid-composition, short enough that
 *  "deleted" and "gone from storage" stop being different weeks. */
export const DETACHED_MEDIA_GRACE_MS = 24 * 60 * 60 * 1000;

/**
 * Sweep orphans no deletion event owns: replaced avatars and covers, expired
 * stories, soft-deleted messages. Age-gated by the grace above; reference-gated
 * by the same rule as the cascade, so the sweep can never take a file anybody
 * can still see.
 */
export async function purgeDetachedMedia(options: { limit?: number } = {}): Promise<{ deleted: number; ids: string[] }> {
  const out = { deleted: 0, ids: [] as string[] };
  try {
    const db = await getDb();
    const now = Date.now();
    const cutoff = now - DETACHED_MEDIA_GRACE_MS;
    const limit = options.limit ?? 100;
    const candidates = await db.all<{ id: string; storage_path: string | null }>(
      `SELECT id, storage_path FROM media_assets WHERE created_at <= ? ORDER BY created_at ASC LIMIT ?`,
      cutoff,
      limit
    );
    const doomed: Array<{ id: string; storage_path: string | null }> = [];
    for (const row of candidates || []) {
      if (!(await isReferenced(db, String(row.id), now))) {
        doomed.push({ id: String(row.id), storage_path: row.storage_path });
      }
    }
    for (const row of doomed) {
      await db.run("DELETE FROM media_assets WHERE id = ?", row.id);
      out.ids.push(row.id);
      out.deleted += 1;
    }
    if (doomed.length > 0) {
      await deleteMediaBytes(doomed);
      console.log(`[elsku] media sweep: freed ${out.deleted} detached upload(s) past the grace day`);
    }
  } catch (err) {
    console.error("[elsku] media sweep failed", err);
  }
  return out;
}

/**
 * Fire-and-forget sweep for the gallery read path, in the same posture as the
 * payment and flag kicks: awaited by the caller (it is one indexed select when
 * there is nothing to do), throttled per isolate, and never able to fail a
 * request. The unattended cron runs purgeDetachedMedia for the quiet hours.
 */
let lastKick = 0;
let inFlight: Promise<{ deleted: number; ids: string[] }> | null = null;
const KICK_INTERVAL_MS = 60_000;

export async function kickMediaSweep(): Promise<{ deleted: number; ids: string[] }> {
  const now = Date.now();
  if (inFlight) return inFlight;
  if (now - lastKick < KICK_INTERVAL_MS) return { deleted: 0, ids: [] };
  lastKick = now;
  inFlight = purgeDetachedMedia().finally(() => {
    inFlight = null;
  });
  return inFlight;
}
