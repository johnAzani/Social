/**
 * Minimal error tracking, stored in D1.
 *
 * The app previously only did `console.warn`, so a 500 was invisible until a
 * user reported it. This records failures where the admin console can surface
 * them.
 *
 * Deliberately boring in three ways:
 *  - Fire-and-forget: logging must never throw into a request path.
 *  - Grouped: errors are collapsed by a *normalised* message (ids, numbers and
 *    quoted values replaced), so "user usr_9f2a not found" and "user usr_1c7b not
 *    found" are one row with a hit counter rather than two rows nobody reads.
 *  - Resolvable: an operator can mark a group resolved; if it happens again the
 *    logger reopens it instead of silently starting a second row.
 *
 * Nothing here captures request bodies, passwords or tokens — messages and a
 * short stack head only.
 */
import { ringPush } from "./serverRing";

export type ErrorSource = "request" | "server" | "client";

/**
 * Collapse the parts of a message that differ on every occurrence but mean the
 * same thing: hex ids, UUIDs, long numbers, quoted strings and absolute paths.
 *
 * Stored instead of a hash so the admin console can show *why* two errors were
 * grouped. Runs before the 500-char truncation.
 */
export function fingerprintOf(message: string): string {
  return String(message || "unknown")
    .toLowerCase()
    .replace(/\b[0-9a-f]{8,}\b/g, "<id>")            // hex ids / hashes
    .replace(/\b[a-z]{2,4}_[0-9a-z]{6,}\b/g, "<id>")  // prefixed ids: usr_9f2a…
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, "<uuid>")
    .replace(/\d{3,}/g, "<n>")                        // counts, offsets, timestamps
    .replace(/"[^"]{0,80}"/g, '"<str>"')              // quoted values
    .replace(/'[^']{0,80}'/g, "'<str>'")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);
}

export async function logError(params: {
  source: ErrorSource;
  message: string;
  detail?: string;
  method?: string;
  path?: string;
  userId?: string;
}): Promise<void> {
  // The ring FIRST, the database second: when the database is the thing that
  // is failing, an error log that lives in the database dies with the victim
  // — every stamped 500-cluster arrived with "the server logged nothing",
  // because this function's first await was the failure itself (§38).
  ringPush(
    `error:${String(params.source || "server")}`,
    `${String(params.method || "").toUpperCase()} ${String(params.path || "")} ${String(params.message || "").slice(0, 200)}`
  );
  try {
    // Imported lazily: the database layer pulls in node:crypto, and the
    // instrumentation hook is also compiled for the edge runtime where that
    // import breaks the build. Nothing is loaded unless an error occurs.
    const { getDb, newId } = await import("./db");
    const db = await getDb();
    const now = Date.now();
    const message = String(params.message || "Unknown error").slice(0, 500);
    const detail = String(params.detail || "").slice(0, 1500);
    const method = String(params.method || "").toUpperCase().slice(0, 10);
    const path = String(params.path || "").slice(0, 200);
    const fingerprint = fingerprintOf(message);

    // Group repeats within the last 24 hours into one row + hit count. A
    // resolved group is reopened rather than duplicated — "it came back" is
    // information an operator needs.
    const existing = await db.get<{ id: string; status: string }>(
      `SELECT id, status FROM error_events
       WHERE source = ? AND fingerprint = ? AND path = ?
         AND created_at > ?
       LIMIT 1`,
      params.source,
      fingerprint,
      path,
      now - 24 * 60 * 60 * 1000
    );

    if (existing) {
      await db.run(
        `UPDATE error_events
         SET hits = hits + 1, last_seen_at = ?, status = 'open'
         WHERE id = ?`,
        now,
        existing.id
      );
      return;
    }

    await db.run(
      `INSERT INTO error_events
         (id, source, message, detail, method, path, user_id, hits, fingerprint, status, last_seen_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, 'open', ?, ?)`,
      newId("err"),
      params.source,
      message,
      detail,
      method,
      path,
      params.userId || "",
      fingerprint,
      now,
      now
    );
  } catch (err) {
    // Logging must never break the thing it is logging — but the failure to
    // log is itself worth a line in the ring, or the mute episode stays mute.
    ringPush("error-log-db-unreachable", String((err as Error)?.message || err).slice(0, 200));
  }
}
