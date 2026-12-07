/**
 * Minimal error tracking, stored in D1.
 *
 * The app previously only did `console.warn`, so a 500 was invisible until a
 * user reported it. This records failures where the admin console can surface
 * them.
 *
 * Deliberately boring in two ways:
 *  - Fire-and-forget: logging must never throw into a request path.
 *  - De-duplicated: identical (source, message) pairs collapse into one row with
 *    a hit counter instead of a row per occurrence, so a broken endpoint hit a
 *    thousand times costs one row, not a thousand.
 *
 * Nothing here captures request bodies or tokens — messages and stack heads only.
 */
export type ErrorSource = "request" | "server" | "client";

export async function logError(params: {
  source: ErrorSource;
  message: string;
  detail?: string;
  method?: string;
  path?: string;
  userId?: string;
}): Promise<void> {
  try {
    // Imported lazily: the database layer pulls in node:crypto, and the
    // instrumentation hook is also compiled for the edge runtime where that
    // import breaks the build. Nothing is loaded unless an error occurs.
    const { getDb, newId } = await import("./db");
    const db = await getDb();
    const now = Date.now();
    const message = String(params.message || "Unknown error").slice(0, 500);
    const detail = String(params.detail || "").slice(0, 1500);
    const method = String(params.method || "").slice(0, 10);
    const path = String(params.path || "").slice(0, 200);

    // Collapse repeats within the last hour into one row + hit count.
    const existing = await db.get<{ id: string }>(
      `SELECT id FROM error_events
       WHERE source = ? AND message = ? AND path = ? AND created_at > ?
       LIMIT 1`,
      params.source,
      message,
      path,
      now - 60 * 60 * 1000
    );

    if (existing) {
      await db.run(
        "UPDATE error_events SET hits = hits + 1, created_at = ? WHERE id = ?",
        now,
        existing.id
      );
      return;
    }

    await db.run(
      `INSERT INTO error_events (id, source, message, detail, method, path, user_id, hits, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`,
      newId("err"),
      params.source,
      message,
      detail,
      method,
      path,
      params.userId || "",
      now
    );
  } catch {
    // Logging must never break the thing it is logging.
  }
}
