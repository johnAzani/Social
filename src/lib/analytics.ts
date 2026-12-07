import { getDb, newId } from "./db";

/**
 * Server-side product events.
 *
 * Client-side `track()` covers UI actions, but the server is the only place that
 * knows something actually *happened* (a post was really created, a purchase
 * really settled). These fire from the endpoints themselves.
 */
export async function logEvent(userId: string, event: string, platform = "server"): Promise<void> {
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
  } catch {
    // never affects the action being recorded
  }
}
