import { getCloudflareBindings, getDb } from "./db";
import { parseSecretJson } from "./secret";
import { logPushEvent, type PushConfigStatus } from "./pushLog";

/**
 * Server-side FCM (HTTP v1) push delivery.
 * Reads the Firebase service account from the FCM_SERVICE_ACCOUNT secret
 * (JSON string) set on the Cloudflare Worker. No-op until it is configured,
 * so builds and other environments keep working.
 */

type ServiceAccount = {
  project_id: string;
  client_email: string;
  private_key: string;
};

async function readServiceAccountRaw(): Promise<string> {
  const bindings = (await getCloudflareBindings()) as Record<string, unknown>;
  return String((bindings.FCM_SERVICE_ACCOUNT as string) || process.env.FCM_SERVICE_ACCOUNT || "").trim();
}

async function getServiceAccount(): Promise<ServiceAccount | null> {
  const raw = await readServiceAccountRaw();
  if (!raw) return null;
  const sa = parseSecretJson<ServiceAccount>(raw);
  if (!sa || !sa.project_id || !sa.client_email || !sa.private_key) return null;
  return sa;
}

/**
 * Where the OAuth token exchange and the FCM v1 send are pointed.
 *
 * Overridable only through the environment, and only when the value is a bare
 * origin-prefixed URL. That is not an arbitrary-SSRF escape hatch: the host is
 * fixed to loopback, which is what the test suite needs (a local stub that
 * records what would have been sent) and what a Worker cannot reach anyway.
 * Everything else falls back to the real Google endpoints.
 */
const GOOGLE_OAUTH = "https://oauth2.googleapis.com/token";
const FCM_BASE = "https://fcm.googleapis.com";

function endpointOverrides(): { oauth: string; fcmBase: string } {
  const oauth = String(process.env.FCM_OAUTH_URL || "").trim();
  const base = String(process.env.FCM_BASE_URL || "").trim();
  const isLoopback = (u: string) => /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(u);
  return {
    oauth: isLoopback(oauth) ? oauth : GOOGLE_OAUTH,
    fcmBase: isLoopback(base) ? base.replace(/\/$/, "") : FCM_BASE,
  };
}

export async function fcmStatus(): Promise<PushConfigStatus> {
  const raw = await readServiceAccountRaw();
  if (!raw) return "missing";
  const sa = parseSecretJson<ServiceAccount>(raw);
  return sa && sa.project_id && sa.client_email && sa.private_key ? "configured" : "invalid";
}

function base64UrlEncode(input: Uint8Array | string): string {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const clean = base64.replace(/\s+/g, "");
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function pemToDer(pem: string): Uint8Array<ArrayBuffer> {
  const body = pem
    .replace(/-----BEGIN PRIVATE KEY-----/g, "")
    .replace(/-----END PRIVATE KEY-----/g, "")
    .trim();
  return base64ToBytes(body);
}

async function getAccessToken(sa: ServiceAccount): Promise<string | null> {
  try {
    const { oauth } = endpointOverrides();
    const now = Math.floor(Date.now() / 1000);
    const header = { alg: "RS256", typ: "JWT" };
    const claims = {
      iss: sa.client_email,
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud: oauth,
      iat: now,
      exp: now + 3600,
    };
    const unsigned = `${base64UrlEncode(JSON.stringify(header))}.${base64UrlEncode(JSON.stringify(claims))}`;
    const subtle = (globalThis as unknown as { crypto: { subtle: SubtleCrypto } }).crypto.subtle;
    const key = await subtle.importKey(
      "pkcs8",
      pemToDer(sa.private_key),
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["sign"]
    );
    const sig = await subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned));
    const jwt = `${unsigned}.${base64UrlEncode(new Uint8Array(sig))}`;
    const res = await fetch(oauth, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${jwt}`,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { access_token?: string };
    return data.access_token || null;
  } catch {
    return null;
  }
}

/**
 * Deliver an FCM notification to every registered device of the given users.
 * Deletes stale tokens automatically. Never throws.
 */
export async function sendFcmPush(
  userIds: string[],
  title: string,
  body: string,
  data: Record<string, string> = {}
): Promise<void> {
  try {
    const ids = Array.from(new Set(userIds.filter(Boolean)));
    if (ids.length === 0) return;
    const sa = await getServiceAccount();
    if (!sa) {
      await logPushEvent("fcm", ids, 0, "fcm_not_configured");
      return;
    }

    const db = await getDb();
    const placeholders = ids.map(() => "?").join(", ");
    const rows = await db.all<{ id: string; user_id: string; token: string }>(
      `SELECT id, user_id, token FROM push_tokens WHERE user_id IN (${placeholders})`,
      ...ids
    );
    if (!rows.length) {
      await logPushEvent("fcm", ids, 0, "no_tokens");
      return;
    }

    const accessToken = await getAccessToken(sa);
    if (!accessToken) {
      await logPushEvent("fcm", ids, 0, "oauth_token_failed");
      return;
    }

    const { fcmBase } = endpointOverrides();
    const url = `${fcmBase}/v1/projects/${sa.project_id}/messages:send`;
    for (const row of rows) {
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            message: {
              token: row.token,
              // `notification.image` is what the Android tray renders as the big
              // picture, and it must be an absolute https URL: FCM's own fetcher
              // retrieves it, with no cookie and no idea what our origin is. The
              // same URL rides in `data` so a client that builds its own
              // notification (the APK's WebView path) can decorate it too.
              notification: { title, body: body || title, ...(data.image ? { image: data.image } : {}) },
              data: { url: "/", tag: "elsku-push", ...data },
              android: {
                priority: "high",
                notification: {
                  channel_id: "elsku_alerts",
                  sound: "default",
                  ...(data.image ? { image: data.image } : {}),
                  // Same replacement rule as web push and the client's local
                  // alerts: the tray replaces notifications sharing a tag, so
                  // the tag must identify the EVENT (per message / per bell
                  // row), never the conversation or the event type.
                  tag: String(data.tag || "elsku-push"),
                },
              },
            },
          }),
        });
        let detail = "ok";
        if (!res.ok) {
          const text = await res.text().catch(() => "");
          detail = text.slice(0, 120) || `http_${res.status}`;
          if (res.status === 404 || text.includes("UNREGISTERED") || text.includes("NOT_FOUND")) {
            await db.run("DELETE FROM push_tokens WHERE id = ?", row.id);
          }
        }
        await logPushEvent("fcm", row.user_id, res.status, detail);
      } catch (err) {
        // ignore individual delivery failures, but log them
        await logPushEvent("fcm", row.user_id, -1, String(err instanceof Error ? err.message : err).slice(0, 120));
      }
    }
  } catch {
    // never let push delivery break the request path
  }
}
