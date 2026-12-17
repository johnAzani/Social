// Moderation by quarantine, not by deletion.
//
// A moderator who deletes somebody's post from a console exercises the largest
// power the platform has, and exercises it silently: the author's speech is
// gone and the only record is an audit row nobody but staff can read. This file
// implements the smaller, slower, more honest act that replaces it.
//
//   1. FLAG    the post leaves every audience surface immediately — the feed,
//              Following, For You, a visitor's view of the author's profile,
//              the post count, search, trending tags, Discover's affinity
//              maths, community counts, the media grid, Insights, the sitemap,
//              the SSR share page, a direct GET, its comments and every
//              interaction with it.
//   2. ASK     it survives in exactly one place: the author's own profile,
//              where a notice names the reason and the deadline, and the delete
//              is one tap away. They are also notified, so the ask reaches them
//              when they are not looking at that profile.
//   3. CLOCK   one week from flagged_at, the post is deleted whether or not the
//              author acted. Nothing about that depends on a moderator
//              remembering to come back.
//
// The week is the point of the design. Quarantine without a deadline is a
// suspension of the post that nobody is accountable for ending; a deadline
// without quarantine is a warning that leaves the content up while the author
// argues with it. Together they mean: the audience is protected now, the author
// keeps agency over their own words for seven days, and the platform's decision
// becomes final on a date it states out loud.

import { getDb } from "./db";
import { logAudit } from "./auth";
import { deleteUnreferencedMedia, mediaIdsFromUrls } from "./media-cleanup";

/** One week from the day it was flagged — not from the day anyone noticed. */
export const FLAG_GRACE_MS = 7 * 24 * 60 * 60 * 1000;

/** When a flag becomes a deletion. Pure, so the client and server cannot drift. */
export function flagDeadline(flaggedAt: number): number {
  return Number(flaggedAt || 0) + FLAG_GRACE_MS;
}

/** Is this flag past its week? Shared by the sweep and any surface that asks. */
export function flagExpired(flaggedAt: number, now = Date.now()): boolean {
  const at = Number(flaggedAt || 0);
  return at > 0 && at <= now - FLAG_GRACE_MS;
}

export interface PurgeResult {
  removed: number;
  ids: string[];
  /** True when the throttle skipped this call rather than doing the work. */
  skipped?: boolean;
}

/**
 * Delete every post whose flag is past its week.
 *
 * Deliberately the same function the request path and the unattended cron
 * endpoint call, so there is no second implementation to drift — the posture
 * the payment sweeps already set. The delete is a plain `DELETE FROM posts` and
 * foreign keys (`PRAGMA foreign_keys = ON`) take the comments, likes, reposts
 * and bookmarks with it, exactly as an author's own delete does.
 *
 * Every removal is audited with a null actor: the platform did this because a
 * clock ran out, and an audit row that named the moderator who flagged it a
 * week earlier would misattribute the decision. The flag itself is attributed
 * separately, at the moment it is raised (`flagged_by`).
 */
export async function purgeExpiredFlags(options: { force?: boolean; limit?: number } = {}): Promise<PurgeResult> {
  const result: PurgeResult = { removed: 0, ids: [] };
  try {
    const db = await getDb();
    const now = Date.now();
    const cutoff = now - FLAG_GRACE_MS;
    const limit = options.limit ?? 50;
    const rows = await db.all<{ id: string; flagged_at: number; author_id: string; media_url: string | null }>(
      `SELECT id, flagged_at, author_id, media_url FROM posts
       WHERE flagged_at > 0 AND flagged_at <= ?
       ORDER BY flagged_at ASC
       LIMIT ?`,
      cutoff,
      limit
    );
    const freedUrls: string[] = [];
    for (const row of rows || []) {
      await db.run("DELETE FROM posts WHERE id = ?", row.id);
      freedUrls.push(String(row.media_url || ""));
      result.ids.push(String(row.id));
      result.removed += 1;
      await logAudit(
        null,
        "post.flag_purge",
        "post",
        String(row.id),
        `flagged_at=${Number(row.flagged_at)} deadline=${flagDeadline(Number(row.flagged_at))} author=${row.author_id}`
      );
    }
    if (result.removed > 0) {
      console.log(`[elsku] flag purge: removed ${result.removed} post(s) past their week`);
      // An automatic deletion is still a deletion: the post's upload goes with
      // it, under the same "nothing references it any more" rule the author's
      // own delete uses.
      await deleteUnreferencedMedia(mediaIdsFromUrls(freedUrls));
    }
  } catch (err) {
    // A sweep that throws must never take a request down with it. The next kick
    // (or the cron) picks the same rows up; nothing is lost by waiting.
    console.error("[elsku] flag purge failed", err);
  }
  return result;
}

/**
 * Fire-and-forget sweep for ordinary request paths.
 *
 * Awaited by the caller — unlike the payment kick, this one is cheap enough to
 * wait for, and a read path that does not wait could serve a post whose week
 * expired a moment ago. The process-wide window keeps it off the hot path: one
 * indexed SELECT per isolate per minute, and almost always zero rows. Several
 * isolates purging at once is harmless — `DELETE ... WHERE id = ?` on a row that
 * is already gone changes nothing.
 */
let lastKick = 0;
let inFlight: Promise<PurgeResult> | null = null;
const KICK_INTERVAL_MS = 60_000;

export async function kickFlagPurge(): Promise<PurgeResult> {
  const now = Date.now();
  if (inFlight) return inFlight;
  if (now - lastKick < KICK_INTERVAL_MS) return { removed: 0, ids: [], skipped: true };
  lastKick = now;
  inFlight = purgeExpiredFlags().finally(() => {
    inFlight = null;
  });
  return inFlight;
}
