import { getDb } from "./db";

/**
 * Shared, durable rate limiting.
 *
 * The old limiter kept a `Map<string, number[]>` in module memory. On Cloudflare
 * Workers that memory belongs to a single isolate: it dies with the isolate and
 * is never shared, so a limit of "5 per 5 minutes" was really "5 per isolate
 * lifetime" — effectively no limit at all for anything that costs money (OTP
 * email/SMS, uploads) or invites abuse.
 *
 * This one keeps counters in D1, which every isolate sees.
 *
 * Implementation notes:
 *  - Fixed windows (`window_start` is derived from the clock) rather than a
 *    sliding log: one row per key instead of an array that grows per request.
 *  - The increment is a single atomic upsert, so two concurrent requests can't
 *    both read "4 so far" and both proceed.
 *  - Windows are aligned to the clock (not to the first request), so the row can
 *    be reset with a plain UPSERT instead of a read-modify-write.
 *  - If the limiter itself fails (D1 hiccup), we FAIL OPEN with a logged warning.
 *    Losing a rate limit is bad; refusing every upload, post and purchase
 *    because a counter table is unavailable is worse.
 */

export type RateLimitResult = {
  allowed: boolean;
  /** Attempts left in the current window (never negative). */
  remaining: number;
  /** Seconds until the window resets — handy for a Retry-After header. */
  retryAfterSeconds: number;
};

let cleanupScheduled = false;

/** Opportunistically drop expired windows; cheap and only runs occasionally. */
async function maybeCleanup(maxRowsPerRun = 200): Promise<void> {
  if (cleanupScheduled) return;
  cleanupScheduled = true;
  // Only ~1 in 50 calls does the sweep, and never blocking the request path.
  if (Math.random() > 0.02) return;
  try {
    const db = await getDb();
    await db.run("DELETE FROM rate_limits WHERE window_start < ?", Date.now() - 24 * 60 * 60 * 1000);
  } catch {
    // Never let housekeeping affect a request.
  }
}

export async function rateLimit(key: string, maxRequests: number, windowMs: number): Promise<RateLimitResult> {
  const now = Date.now();
  const windowStart = now - (now % windowMs);
  const retryAfterSeconds = Math.max(1, Math.ceil((windowStart + windowMs - now) / 1000));

  try {
    const db = await getDb();

    // Atomic: start a fresh window, or bump the current one. The RETURNING clause
    // hands back the post-increment count in the same statement.
    const row = await db.get<{ count: number }>(
      `INSERT INTO rate_limits (key, count, window_start, updated_at)
       VALUES (?, 1, ?, ?)
       ON CONFLICT(key) DO UPDATE SET
         count = CASE WHEN rate_limits.window_start < ? THEN 1 ELSE rate_limits.count + 1 END,
         window_start = CASE WHEN rate_limits.window_start < ? THEN ? ELSE rate_limits.window_start END,
         updated_at = ?
       RETURNING count`,
      key,
      windowStart,
      now,
      windowStart,
      windowStart,
      windowStart,
      now
    );

    const used = Number(row?.count || 1);
    void maybeCleanup();

    return {
      allowed: used <= maxRequests,
      remaining: Math.max(0, maxRequests - used),
      retryAfterSeconds,
    };
  } catch (err) {
    // FAIL OPEN — see the note above. A broken counter must not take the app down.
    console.error(`[kora] rate limit unavailable for "${key}" — allowing request`, err);
    return { allowed: true, remaining: maxRequests, retryAfterSeconds };
  }
}
