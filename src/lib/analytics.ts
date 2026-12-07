import { getDb, newId } from "./db";

/**
 * The complete set of product events Kora records.
 *
 * One list, imported by both the server helpers and `POST /api/analytics`, so the
 * whitelist and the emitters can never drift apart. Anything not named here is
 * rejected — the table must not become arbitrary key-value storage.
 *
 * The funnel (signup → post → follow → message → purchase) is derived from
 * these, so the names are the contract: changing one changes the admin view.
 */
export const EVENTS = [
  "app_open",
  "signup_complete",
  "post_created",
  "comment_created",
  "follow_created",
  "story_created",
  "message_sent",
  "store_created",
  "product_created",
  "purchase_completed",
  "pro_purchased",
  "tip_sent",
  "report_created",
  // A browser-side crash. Detail lives in error_events (src/app/api/client-errors);
  // this counts the fact that it happened.
  "client_error",
] as const;

export type EventName = (typeof EVENTS)[number];

export function isEventName(value: string): value is EventName {
  return (EVENTS as readonly string[]).includes(value);
}

/** A failed event write, reported once per process so a broken table is visible. */
let writeFailureLogged = false;
let cleanupScheduled = false;

function noteWriteFailure(err: unknown): void {
  if (writeFailureLogged) return;
  writeFailureLogged = true;
  // Imported lazily so analytics stays cheap on the happy path.
  void import("./error-log").then(({ logError }) =>
    logError({
      source: "server",
      message: `analytics write failed: ${err instanceof Error ? err.message : String(err)}`,
      detail: "Every subsequent failure is suppressed for this process.",
      path: "logEvent",
    })
  );
}

/**
 * Drop events older than 180 days, occasionally and never on the request path.
 *
 * Without this the table grows forever on a free-tier database. 180 days keeps a
 * full half-year funnel intact, which is well past the point where daily counts
 * are still interesting.
 */
function maybeCleanup(): void {
  if (cleanupScheduled) return;
  cleanupScheduled = true;
  if (Math.random() > 0.005) return;
  void (async () => {
    try {
      const db = await getDb();
      await db.run(
        "DELETE FROM analytics_events WHERE created_at < ?",
        Date.now() - 180 * 24 * 60 * 60 * 1000
      );
    } catch {
      // housekeeping must never affect anything
    }
  })();
}

/**
 * Server-side product events.
 *
 * Client-side `track()` covers UI actions, but the server is the only place that
 * knows something actually *happened* (a post was really created, a purchase
 * really settled). These fire from the endpoints themselves, so the funnel is
 * not measuring whether a tab stayed open long enough to send a beacon.
 */
export async function logEvent(
  userId: string,
  event: EventName,
  platform = "server"
): Promise<void> {
  try {
    const db = await getDb();
    await db.run(
      "INSERT INTO analytics_events (id, user_id, event, platform, created_at) VALUES (?, ?, ?, ?, ?)",
      newId("evt"),
      userId,
      event,
      platform,
      Date.now()
    );
    maybeCleanup();
  } catch (err) {
    // never affects the action being recorded, but never silent either
    noteWriteFailure(err);
  }
}
