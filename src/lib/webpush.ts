import { getCloudflareBindings, getDb } from "./db";
import { BRAND_DOMAIN } from "./brand";
import { parseSecretJson } from "./secret";
import { logPushEvent, type PushConfigStatus } from "./pushLog";

/**
 * Browser Web Push (RFC 8030) with RFC 8291 aes128gcm payload encryption and
 * VAPID (RFC 8292) ES256 authentication, implemented on WebCrypto so it runs
 * on Cloudflare Workers (and in Node 18+ for local dev).
 * No-op until VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY are set on the Worker
 * (VAPID_PRIVATE_KEY is the JSON JWK of a P-256 private key).
 */

type SubscriptionRow = { id: string; user_id: string; endpoint: string; p256dh: string; auth: string };

function base64UrlToBytes(input: string): Uint8Array<ArrayBuffer> {
  const clean = input.replace(/-/g, "+").replace(/_/g, "/");
  const pad = clean.length % 4 === 0 ? "" : "=".repeat(4 - (clean.length % 4));
  const bin = atob(clean + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function hmacSha256(key: Uint8Array<ArrayBuffer>, data: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const subtle = (globalThis as unknown as { crypto: { subtle: SubtleCrypto } }).crypto.subtle;
  const k = await subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await subtle.sign("HMAC", k, data);
  return new Uint8Array(sig);
}

async function readVapidSecrets(): Promise<{ pub: string; privRaw: string }> {
  const bindings = (await getCloudflareBindings()) as Record<string, unknown>;
  const pub = String((bindings.VAPID_PUBLIC_KEY as string) || process.env.VAPID_PUBLIC_KEY || "").trim();
  const privRaw = String((bindings.VAPID_PRIVATE_KEY as string) || process.env.VAPID_PRIVATE_KEY || "").trim();
  return { pub, privRaw };
}

function isP256Jwk(parsed: (JsonWebKey & { d?: string; x?: string; y?: string; crv?: string }) | null): boolean {
  return Boolean(parsed && parsed.d && parsed.x && parsed.y && parsed.crv === "P-256");
}

export async function vapidStatus(): Promise<PushConfigStatus> {
  const { pub, privRaw } = await readVapidSecrets();
  if (!pub && !privRaw) return "missing";
  const parsed = privRaw ? parseSecretJson<JsonWebKey & { d?: string; x?: string; y?: string; crv?: string }>(privRaw) : null;
  return pub && isP256Jwk(parsed) ? "configured" : "invalid";
}

async function getVapid(): Promise<{ publicKey: string; privateJwk: JsonWebKey } | null> {
  try {
    const { pub, privRaw } = await readVapidSecrets();
    if (!pub || !privRaw) return null;
    const parsed = parseSecretJson<JsonWebKey & { d?: string; x?: string; y?: string; crv?: string }>(privRaw);
    if (!isP256Jwk(parsed)) return null;
    return { publicKey: pub, privateJwk: parsed as JsonWebKey };
  } catch {
    return null;
  }
}

async function buildVapidJwt(endpoint: string, vapid: { publicKey: string; privateJwk: JsonWebKey }): Promise<string | null> {
  try {
    const subtle = (globalThis as unknown as { crypto: { subtle: SubtleCrypto } }).crypto.subtle;
    const audience = new URL(endpoint).origin;
    const now = Math.floor(Date.now() / 1000);
    const header = { alg: "ES256", typ: "JWT" };
    const claims = { aud: audience, exp: now + 12 * 3600, sub: `mailto:elsku@${BRAND_DOMAIN}` };
    const enc = new TextEncoder();
    const unsigned = `${bytesToBase64Url(enc.encode(JSON.stringify(header)))}.${bytesToBase64Url(enc.encode(JSON.stringify(claims)))}`;
    const key = await subtle.importKey(
      "jwk",
      { ...vapid.privateJwk, key_ops: ["sign"], ext: true },
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["sign"]
    );
    const sig = await subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(unsigned));
    return `${unsigned}.${bytesToBase64Url(new Uint8Array(sig))}`;
  } catch {
    return null;
  }
}

async function encryptPayload(plaintext: string, uaPublicRaw: Uint8Array<ArrayBuffer>, authSecret: Uint8Array<ArrayBuffer>): Promise<{ body: Uint8Array<ArrayBuffer> } | null> {
  try {
    const subtle = (globalThis as unknown as { crypto: { subtle: SubtleCrypto } }).crypto.subtle;
    const enc = new TextEncoder();

    // Ephemeral sender key pair
    const asKeyPair = await subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
    const asPublicRaw = new Uint8Array(await subtle.exportKey("raw", asKeyPair.publicKey));

    // Import the subscriber's public key
    const uaPublicKey = await subtle.importKey(
      "raw",
      uaPublicRaw,
      { name: "ECDH", namedCurve: "P-256" },
      false,
      []
    );

    const ecdhSecret = new Uint8Array(
      await subtle.deriveBits({ name: "ECDH", public: uaPublicKey }, asKeyPair.privateKey, 256)
    );

    const salt = (globalThis as unknown as { crypto: { getRandomValues: (a: Uint8Array<ArrayBuffer>) => Uint8Array<ArrayBuffer> } }).crypto.getRandomValues(new Uint8Array(16));

    // RFC 8291 §3.4: PRK_key = HMAC-SHA-256(auth_secret, ecdh_secret)
    const prkKey = await hmacSha256(authSecret, ecdhSecret);
    // key_info = "WebPush: info" || 0x00 || ua_public || as_public
    const keyInfo = new Uint8Array(enc.encode("WebPush: info").length + 1 + 65 + 65);
    keyInfo.set(enc.encode("WebPush: info"), 0);
    keyInfo.set([0], enc.encode("WebPush: info").length);
    keyInfo.set(uaPublicRaw, enc.encode("WebPush: info").length + 1);
    keyInfo.set(asPublicRaw, enc.encode("WebPush: info").length + 1 + 65);
    // IKM = HMAC-SHA-256(PRK_key, key_info || 0x01)
    const ikmInput = new Uint8Array(keyInfo.length + 1);
    ikmInput.set(keyInfo, 0);
    ikmInput.set([1], keyInfo.length);
    const ikm = await hmacSha256(prkKey, ikmInput);

    // RFC 8188: PRK = HMAC-SHA-256(salt, IKM)
    const prk = await hmacSha256(salt, ikm);
    // CEK/NONCE infos
    const cekInfo = new Uint8Array(enc.encode("Content-Encoding: aes128gcm").length + 2);
    cekInfo.set(enc.encode("Content-Encoding: aes128gcm"), 0);
    cekInfo.set([0, 1], enc.encode("Content-Encoding: aes128gcm").length);
    const nonceInfo = new Uint8Array(enc.encode("Content-Encoding: nonce").length + 2);
    nonceInfo.set(enc.encode("Content-Encoding: nonce"), 0);
    nonceInfo.set([0, 1], enc.encode("Content-Encoding: nonce").length);
    const cek = (await hmacSha256(prk, cekInfo)).slice(0, 16);
    const nonce = (await hmacSha256(prk, nonceInfo)).slice(0, 12);

    // Single padded record: payload || 0x02
    const payloadBytes = enc.encode(plaintext);
    const padded = new Uint8Array(payloadBytes.length + 1);
    padded.set(payloadBytes, 0);
    padded.set([2], payloadBytes.length);

    const aesKey = await subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
    const ciphertext = new Uint8Array(await subtle.encrypt({ name: "AES-GCM", iv: nonce }, aesKey, padded));

    // Header: salt(16) || rs(4, big-endian) || idlen(1) || as_public(65) || ciphertext
    const rs = 4096;
    const body = new Uint8Array(16 + 4 + 1 + 65 + ciphertext.length);
    body.set(salt, 0);
    body[16] = (rs >>> 24) & 0xff;
    body[17] = (rs >>> 16) & 0xff;
    body[18] = (rs >>> 8) & 0xff;
    body[19] = rs & 0xff;
    body[20] = 65;
    body.set(asPublicRaw, 21);
    body.set(ciphertext, 21 + 65);
    return { body };
  } catch {
    return null;
  }
}

/**
 * Deliver an aes128gcm Web Push to a single subscription.
 * Returns the HTTP status code (or -1 on exception). Never throws.
 */
export async function sendWebPushToSubscription(
  sub: SubscriptionRow,
  payload: { title: string; body: string; tag?: string; url?: string; image?: string; icon?: string }
): Promise<number> {
  try {
    const vapid = await getVapid();
    if (!vapid) return 0;
    const jwt = await buildVapidJwt(sub.endpoint, vapid);
    if (!jwt) return 0;
    const uaPublicRaw = base64UrlToBytes(sub.p256dh);
    const authSecret = base64UrlToBytes(sub.auth);
    if (uaPublicRaw.length !== 65 || authSecret.length < 16) return 0;

    const notification = JSON.stringify({
      title: payload.title,
      body: payload.body,
      tag: payload.tag || "elsku-push",
      url: payload.url || "/",
      // The sender's face when there is one, the brand logo when there is not.
      // Hardcoding the logo here meant every like, comment, follow and message
      // arrived wearing the same picture, so the tray could not say who knocked
      // without being read — which is the whole job of a notification.
      icon: payload.icon || "/icons/icon-192.png",
      badge: "/icons/badge-96.png",
      image: payload.image,
      vibrate: [120, 60, 180],
    });
    const encrypted = await encryptPayload(notification, uaPublicRaw, authSecret.slice(0, 16));
    if (!encrypted) return 0;

    const res = await fetch(sub.endpoint, {
      method: "POST",
      headers: {
        Authorization: `vapid t=${jwt}, k=${vapid.publicKey}`,
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: "86400",
      },
      body: encrypted.body,
    });
    return res.status;
  } catch {
    return -1;
  }
}

/**
 * Deliver a Web Push to every browser subscription of the given users.
 * Deletes stale subscriptions (404/410) automatically. Never throws.
 */
export async function sendWebPush(
  userIds: string[],
  title: string,
  body: string,
  data: { tag?: string; url?: string; image?: string; icon?: string } = {}
): Promise<void> {
  try {
    const ids = Array.from(new Set(userIds.filter(Boolean)));
    if (ids.length === 0) return;
    const vapid = await getVapid();
    if (!vapid) {
      await logPushEvent("web", ids, 0, "vapid_not_configured");
      return;
    }

    const db = await getDb();
    const placeholders = ids.map(() => "?").join(", ");
    const rows = await db.all<SubscriptionRow>(
      `SELECT id, user_id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id IN (${placeholders})`,
      ...ids
    );
    if (!rows.length) {
      await logPushEvent("web", ids, 0, "no_subscriptions");
      return;
    }
    for (const row of rows) {
      const status = await sendWebPushToSubscription(row, {
        title,
        body,
        tag: data.tag || "elsku-push",
        url: data.url || "/",
        image: data.image,
        icon: data.icon,
      });
      await logPushEvent("web", row.user_id, status, `endpoint=${row.endpoint.split("/")[2] || "unknown"}`);
      // 404/410: the subscription is gone or expired — the spec's own signals.
      // 401/403: the push service rejects our VAPID auth for this subscription,
      // which happens after a key rotation or a corrupted auth secret; such a
      // row can never deliver again, so keeping it only buys a failing request
      // on every future send. (400 is left alone: that is a malformed request,
      // i.e. our bug, and deleting good subscriptions would hide it.)
      if (status === 404 || status === 410 || status === 401 || status === 403) {
        await db.run("DELETE FROM push_subscriptions WHERE id = ?", row.id);
      }
    }
  } catch {
    // never let push delivery break the request path
  }
}
