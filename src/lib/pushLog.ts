import { getDb } from "./db";

export type PushConfigStatus = "configured" | "missing" | "invalid";

/**
 * Delivery log for push notifications (web + FCM).
 * Exists because every delivery path is best-effort and silent — without this
 * there is no way to tell "not configured" apart from "rejected by the push service".
 * Small app, low volume; old rows are pruned opportunistically.
 */

export async function logPushEvent(
  kind: "web" | "fcm",
  userIds: string[] | string,
  status: number,
  detail = ""
): Promise<void> {
  try {
    const ids = (Array.isArray(userIds) ? userIds : [userIds]).filter(Boolean).slice(0, 25);
    if (ids.length === 0) return;
    const db = await getDb();
    await db.run(
      `CREATE TABLE IF NOT EXISTS push_delivery_log (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        status INTEGER NOT NULL,
        detail TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL
      )`
    );
    const now = Date.now();
    for (const uid of ids) {
      await db.run(
        "INSERT INTO push_delivery_log (id, user_id, kind, status, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        `pdl_${now}_${Math.random().toString(36).slice(2, 10)}_${uid.slice(0, 8)}`,
        uid,
        kind,
        status,
        String(detail || "").slice(0, 140),
        now
      );
    }
    if (Math.random() < 0.05) {
      await db.run("DELETE FROM push_delivery_log WHERE created_at < ?", now - 7 * 24 * 3600 * 1000).catch(() => {});
    }
  } catch {
    // logging must never break delivery
  }
}

export async function getPushSelfDiagnostics(userId: string): Promise<{
  webSubs: Array<{ endpoint: string; created_at: number }>;
  fcmTokens: Array<{ id: string; created_at: number }>;
  attempts: Array<{ kind: string; status: number; detail: string; created_at: number }>;
}> {
  const db = await getDb();
  const safeAll = async <T>(sql: string, ...params: (string | number)[]): Promise<T[]> => {
    try {
      return await db.all<T>(sql, ...params);
    } catch {
      return [] as T[];
    }
  };
  const webSubs = await safeAll<{ endpoint: string; created_at: number }>(
    "SELECT endpoint, created_at FROM push_subscriptions WHERE user_id = ?",
    userId
  );
  const fcmTokens = await safeAll<{ id: string; created_at: number }>(
    "SELECT id, created_at FROM push_tokens WHERE user_id = ?",
    userId
  );
  const attempts = await safeAll<{ kind: string; status: number; detail: string; created_at: number }>(
    "SELECT kind, status, detail, created_at FROM push_delivery_log WHERE user_id = ? ORDER BY created_at DESC LIMIT 15",
    userId
  );
  return { webSubs, fcmTokens, attempts };
}
