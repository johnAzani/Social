import crypto from "node:crypto";
import { cookies } from "next/headers";
import { getDb, newId } from "./db";

export const SESSION_COOKIE = "kora_session";
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 14; // 14 days

export interface AuthUser {
  id: string;
  username: string;
  email: string;
  display_name: string;
  bio: string;
  location: string;
  website: string;
  avatar_url: string;
  cover_url: string;
  role: "user" | "moderator" | "admin";
  is_verified: number;
  is_private: number;
  is_suspended: number;
  data_saver: number;
  created_at: number;
}

export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export async function createSession(userId: string, userAgent = ""): Promise<string> {
  const db = await getDb();
  const rawToken = crypto.randomBytes(32).toString("hex");
  const tokenHash = hashToken(rawToken);
  const now = Date.now();
  const expiresAt = now + SESSION_TTL_MS;

  await db.run(
    `INSERT INTO sessions (id, user_id, token_hash, user_agent, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    newId("ses"),
    userId,
    tokenHash,
    userAgent.slice(0, 200),
    expiresAt,
    now
  );

  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE, rawToken, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
    secure: process.env.NODE_ENV === "production",
  });

  return rawToken;
}

export async function destroySession(): Promise<void> {
  const cookieStore = await cookies();
  const rawToken = cookieStore.get(SESSION_COOKIE)?.value;
  if (rawToken) {
    const db = await getDb();
    await db.run("DELETE FROM sessions WHERE token_hash = ?", hashToken(rawToken));
  }
  cookieStore.delete(SESSION_COOKIE);
}

export async function getCurrentUser(): Promise<AuthUser | null> {
  const cookieStore = await cookies();
  const rawToken = cookieStore.get(SESSION_COOKIE)?.value;
  if (!rawToken) return null;

  const db = await getDb();
  const now = Date.now();
  const row = await db.get<AuthUser>(
    `SELECT u.id, u.username, u.email, u.display_name, u.bio, u.location, u.website,
            u.avatar_url, u.cover_url, u.role, u.is_verified, u.is_private, u.is_suspended,
            u.data_saver, u.created_at
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ?`,
    hashToken(rawToken),
    now
  );

  if (!row || row.is_suspended) return null;
  return row;
}

const rateBuckets = new Map<string, number[]>();

export function checkRateLimit(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  const timestamps = (rateBuckets.get(key) || []).filter((t) => now - t < windowMs);
  if (timestamps.length >= maxRequests) {
    rateBuckets.set(key, timestamps);
    return false;
  }
  timestamps.push(now);
  rateBuckets.set(key, timestamps);
  return true;
}

export async function createNotification(params: {
  userId: string;
  actorId?: string;
  type: string;
  entityId?: string;
  message: string;
}) {
  if (params.actorId && params.userId === params.actorId) return;
  const db = await getDb();
  await db.run(
    `INSERT INTO notifications (id, user_id, actor_id, type, entity_id, message, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    newId("ntf"),
    params.userId,
    params.actorId || null,
    params.type,
    params.entityId || "",
    params.message,
    Date.now()
  );
  // Best-effort native + browser push (no-op until FCM_SERVICE_ACCOUNT / VAPID keys are configured)
  try {
    const { sendFcmPush } = await import("./fcm");
    await sendFcmPush([params.userId], "Kora", params.message, { type: params.type, url: "/" });
  } catch {}
  try {
    const { sendWebPush } = await import("./webpush");
    await sendWebPush([params.userId], "Kora", params.message, { tag: `kora-act-${params.type}`, url: "/" });
  } catch {}
}

export async function logAudit(actorId: string | null, action: string, targetType = "", targetId = "", details = "") {
  const db = await getDb();
  await db.run(
    `INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, details, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    newId("aud"),
    actorId,
    action,
    targetType,
    targetId,
    details,
    Date.now()
  );
}
