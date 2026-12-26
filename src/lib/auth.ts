import crypto from "node:crypto";
import { cookies } from "next/headers";
import { getDb, newId } from "./db";
import { notifyPrefsFromRow, pushAllowedFor } from "./notify-prefs";
import { BRAND_NAME, BRAND_SLUG } from "./brand";

/**
 * Frozen on purpose — see `FROZEN_IDENTIFIERS.sessionCookie` in `./brand`. This
 * cookie is already sitting in every signed-in user's browser; renaming it
 * would sign the entire user base out in one deploy.
 */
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
  /** Private ad-targeting demographics (never public). */
  gender: string;
  birth_date: string;
  /** Ad-targeting consent + personalisation switch (private). */
  personalized_ads: number;
  /** Browser-GPS consent: 0 off (default), 1 on. Re-checked server-side. */
  share_precise_location: number;
  ad_consent_at: number;
  ad_consent_version: string;
  avatar_url: string;
  cover_url: string;
  role: "user" | "moderator" | "admin";
  is_verified: number;
  /** Paid Pro badge expiry (ms). 0 or in the past = not Pro. */
  pro_until?: number;
  /** Which terms+privacy version this account accepted ("" = never). */
  policy_accepted_version?: string;
  policy_accepted_at?: number;
  is_private: number;
  is_suspended: number;
  data_saver: number;
  /** Account-level notification pause (0/1). */
  notify_enabled?: number;
  notify_social?: number;
  notify_messages?: number;
  notify_money?: number;
  notify_marketing?: number;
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
            COALESCE(u.gender, '') as gender, COALESCE(u.birth_date, '') as birth_date,
            COALESCE(u.personalized_ads, 1) as personalized_ads, COALESCE(u.ad_consent_at, 0) as ad_consent_at, COALESCE(u.ad_consent_version, '') as ad_consent_version,
            u.avatar_url, u.cover_url, u.role, u.is_verified, u.is_private, u.is_suspended,
            COALESCE(u.pro_until, 0) as pro_until,
            COALESCE(u.policy_accepted_version, '') as policy_accepted_version,
            COALESCE(u.policy_accepted_at, 0) as policy_accepted_at,
            u.data_saver, u.created_at,
            COALESCE(u.notify_enabled, 1) as notify_enabled,
            COALESCE(u.notify_social, 1) as notify_social,
            COALESCE(u.notify_messages, 1) as notify_messages,
            COALESCE(u.notify_money, 1) as notify_money,
            COALESCE(u.notify_marketing, 0) as notify_marketing
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ?`,
    hashToken(rawToken),
    now
  );

  if (!row || row.is_suspended) return null;
  return row;
}

/**
 * Write an in-app notification, then push it if the recipient allows that category.
 *
 * The row is always written. The Bell is a record of what happened, and a preference
 * is about being *interrupted*, not about being allowed to know — muting "likes" must
 * not delete the likes a person already received.
 *
 * Push eligibility is decided in `notify-prefs.ts` so chat push and withdrawal notices
 * (which do not come through here) obey the same switch. Reading the preference is
 * best-effort: if the lookup fails we push, because the alternative is silently
 * muting everyone during a database hiccup.
 */
export async function createNotification(params: {
  userId: string;
  actorId?: string;
  type: string;
  entityId?: string;
  message: string;
  /** Only set for notifications that ask a question (a follow or group request). */
  requestStatus?: string;
  /**
   * Push presentation overrides. The defaults are the brand name as title and
   * a generic `${BRAND_SLUG}-act-<type>` tag, which is right for social events
   * but wrong for chat: a message push must carry the sender in the title, the
   * preview as the body, and a `elsku-chat-<conversation>-<message>` tag. The
   * tag is per MESSAGE on purpose — the phone tray replaces notifications that
   * share a tag, so a per-conversation tag collapsed a burst of messages into
   * one alert showing only the last. The client's chat poll alerts with the
   * same per-message tag, so its alert and the push alert for one message
   * replace each other instead of stacking (see ElskuApp's chat poll).
   */
  pushTitle?: string;
  pushBody?: string;
  pushTag?: string;
  /** Tap destination. Defaults to a per-type deep link (see deepLinkFor). */
  pushUrl?: string;
}) {
  if (params.actorId && params.userId === params.actorId) return;
  const db = await getDb();
  // Minted once, used twice: the bell row and the push tag. The tag used to be
  // per TYPE (`elsku-act-like`), which meant (a) the tray replaced each like
  // with the next one — three likes, one alert — and (b) it never matched the
  // per-notification tag the client's activity poll alerts with, so the same
  // event raised two alerts when push and the poll both fired. Per-id tags fix
  // both: every event keeps its tray entry, and push + poll dedupe into one.
  const ntfId = newId("ntf");
  await db.run(
    `INSERT INTO notifications (id, user_id, actor_id, type, entity_id, message, created_at, request_status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ntfId,
    params.userId,
    params.actorId || null,
    params.type,
    params.entityId || "",
    params.message,
    Date.now(),
    params.requestStatus || ""
  );
  if (!(await shouldPush(params.userId, params.type))) return;
  const pushTitle = params.pushTitle || BRAND_NAME;
  const pushBody = params.pushBody || params.message || "New activity on Elsku";
  const pushTag = params.pushTag || `${BRAND_SLUG}-act-${ntfId}`;
  // Tapping a notification should land ON the thing, not on the home feed.
  // Derived per type so every caller gets it for free; a caller with a more
  // precise target (a particular chat message) can pass pushUrl.
  const pushUrl = params.pushUrl || (await deepLinkFor(params.type, params.entityId || "", params.actorId));
  // Whose face it wears, and what picture it opens to. Resolved here rather than
  // by each caller so every notification in the app gets it for free, and
  // best-effort so a decoration that fails still leaves the notification itself
  // intact (see push-visuals.ts for the three rules it keeps).
  let visuals: { icon?: string; image?: string } = {};
  try {
    const { visualsFor } = await import("./push-visuals");
    visuals = await visualsFor({ actorId: params.actorId, type: params.type, entityId: params.entityId });
  } catch {}
  // Best-effort native + browser push (no-op until FCM_SERVICE_ACCOUNT / VAPID keys are configured)
  try {
    const { sendFcmPush } = await import("./fcm");
    await sendFcmPush([params.userId], pushTitle, pushBody, {
      type: params.type,
      url: pushUrl,
      tag: pushTag,
      ...(visuals.icon ? { icon: visuals.icon } : {}),
      ...(visuals.image ? { image: visuals.image } : {}),
    });
  } catch {}
  try {
    const { sendWebPush } = await import("./webpush");
    await sendWebPush([params.userId], pushTitle, pushBody, {
      tag: pushTag,
      url: pushUrl,
      ...(visuals.icon ? { icon: visuals.icon } : {}),
      ...(visuals.image ? { image: visuals.image } : {}),
    });
  } catch {}
}

/**
 * Where a tap on a push should land, derived from the event itself.
 *
 * A notification that opens the home feed makes the reader hunt for the thing
 * they were just told about; the deep link is the difference between "the app
 * told me" and "the app took me there". The client understands each of these
 * params on load and over the service-worker click channel (see ElskuApp's
 * deep-link routing), and every one of them degrades to the home feed if the
 * target is gone (deleted post, left conversation).
 */
async function deepLinkFor(type: string, entityId: string, actorId?: string): Promise<string> {
  if (!entityId && !(type === "follow" || type === "follow_request")) return "/";
  if (
    type === "message" ||
    type === "group_invite" ||
    type.startsWith("group_game") ||
    type.startsWith("group_poll")
  ) {
    return entityId ? `/?chat=${entityId}` : "/";
  }
  if (type === "like" || type === "repost" || type === "comment") {
    return entityId ? `/?post=${entityId}` : "/";
  }
  if (type === "post_flagged") {
    // Not `/?post=`: a flagged post is the author's to deal with on their own
    // profile, where the notice names the reason and the deadline and the
    // delete is one tap away. Tapping the notification should land them in the
    // place they were asked to go, not on the post by itself.
    if (!entityId) return "/";
    try {
      const db = await getDb();
      const row = await db.get<{ username: string }>(
        `SELECT u.username FROM posts p JOIN users u ON u.id = p.author_id WHERE p.id = ?`,
        entityId
      );
      return row?.username ? `/?u=${row.username}` : "/";
    } catch {
      return "/";
    }
  }
  if (type.startsWith("event_")) {
    return entityId ? `/?event=${entityId}` : "/";
  }
  if (type === "follow" || type === "follow_request") {
    if (!actorId) return "/";
    try {
      const db = await getDb();
      const row = await db.get<{ username: string }>("SELECT username FROM users WHERE id = ?", actorId);
      return row?.username ? `/?u=${row.username}` : "/";
    } catch {
      return "/";
    }
  }
  return "/";
}

/**
 * Does this account want a push for this event type?
 *
 * One round-trip, one definition. Every push path calls this — including the two that
 * used to bypass `createNotification` (chat messages and withdrawal notices) — so the
 * Settings switches and the actual delivery cannot disagree.
 */
export async function shouldPush(userId: string, type: string): Promise<boolean> {
  try {
    const db = await getDb();
    const row = await db.get<Record<string, unknown>>(
      `SELECT notify_enabled, notify_social, notify_messages, notify_money, notify_marketing
       FROM users WHERE id = ?`,
      userId
    );
    return pushAllowedFor(notifyPrefsFromRow(row || null), type);
  } catch {
    // Unknown state is not a reason to go silent on the user's behalf.
    return true;
  }
}

/**
 * Narrow a list of recipients to those who want a push of this type.
 *
 * Chat has many recipients per message, so asking one row at a time would fan out into
 * N queries on the send path. One `IN (…)` is enough. Recipients with no row (deleted
 * account mid-send) are dropped rather than pushed to.
 */
export async function pushRecipients(userIds: string[], type: string): Promise<string[]> {
  const unique = Array.from(new Set(userIds.filter(Boolean)));
  if (unique.length === 0) return [];
  try {
    const db = await getDb();
    const rows = await db.all<Record<string, unknown>>(
      `SELECT id, notify_enabled, notify_social, notify_messages, notify_money, notify_marketing
       FROM users WHERE id IN (${unique.map(() => "?").join(",")})`,
      ...unique
    );
    const allowed = new Set(
      rows.filter((r) => pushAllowedFor(notifyPrefsFromRow(r), type)).map((r) => String(r.id))
    );
    return unique.filter((id) => allowed.has(id));
  } catch {
    return unique;
  }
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
