/**
 * Test-side VAPID key pair, generated fresh per run.
 *
 * The app verifies `VAPID_PRIVATE_KEY` is a P-256 JWK with `d`, `x`, `y` and
 * `crv: "P-256"`, so a test key has to be exactly that shape. Nothing here is
 * secret — it never leaves the process.
 */
import { webcrypto } from "node:crypto";

const b64url = (buf) => Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** @returns {Promise<{ publicKey: string, privateJwk: JsonWebKey, publicRaw: Buffer }>} */
export async function generateVapidPair() {
  const subtle = webcrypto.subtle;
  const pair = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const privateJwk = await subtle.exportKey("jwk", pair.privateKey);
  // The JWK's x/y are the 65-byte uncompressed point the browser uses as
  // `applicationServerKey`, so the public key can be derived from it.
  const x = Buffer.from(privateJwk.x, "base64");
  const y = Buffer.from(privateJwk.y, "base64");
  const publicRaw = Buffer.concat([Buffer.from([0x04]), x, y]);
  return { publicKey: b64url(publicRaw), privateJwk, publicRaw };
}

/**
 * A subscriber key pair, standing in for a browser: the push service needs a
 * real 65-byte `p256dh` and a 16-byte `auth` secret for the app to encrypt to.
 */
export async function generateSubscriberKeys() {
  const subtle = webcrypto.subtle;
  const pair = await subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const publicRaw = Buffer.from(await subtle.exportKey("raw", pair.publicKey));
  const authSecret = webcrypto.getRandomValues(new Uint8Array(16));
  return { privateKey: pair.privateKey, p256dh: b64url(publicRaw), auth: b64url(Buffer.from(authSecret)) };
}

/** The Authorization header must be `vapid t=<ES256 JWT>, k=<public key>`. */
export async function verifyVapidAuthorization(header, { publicRaw }) {
  const m = /^vapid t=([^,]+),\s*k=(.+)$/.exec(String(header || "").trim());
  if (!m) return { ok: false, reason: `malformed Authorization header: ${header}` };
  const [, jwt, k] = m;

  const parts = jwt.split(".");
  if (parts.length !== 3) return { ok: false, reason: "JWT is not three parts" };

  const decode = (s) => JSON.parse(Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString());
  const header0 = decode(parts[0]);
  const claims = decode(parts[1]);
  if (header0.alg !== "ES256" || header0.typ !== "JWT") {
    return { ok: false, reason: `unexpected JWT header ${JSON.stringify(header0)}` };
  }
  if (!claims.aud || !claims.exp || claims.exp <= Math.floor(Date.now() / 1000)) {
    return { ok: false, reason: `bad claims ${JSON.stringify(claims)}` };
  }
  const subtle = webcrypto.subtle;
  const key = await subtle.importKey(
    "raw",
    publicRaw,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["verify"]
  );
  const sig = Buffer.from(parts[2].replace(/-/g, "+").replace(/_/g, "/"), "base64");
  const ok = await subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    key,
    sig,
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
  );
  return { ok, reason: ok ? "" : "JWT signature did not verify against the advertised key", claims, k };
}

/**
 * Structural check of an aes128gcm body (RFC 8188/8291):
 * salt(16) || rs(4, big-endian) || idlen(1) || keyid(65) || ciphertext
 */
export function inspectAes128gcm(body) {
  const buf = Buffer.from(body);
  if (buf.length < 16 + 4 + 1 + 65 + 17) {
    return { ok: false, reason: `body too short: ${buf.length} bytes` };
  }
  const rs = buf.readUInt32BE(16);
  const idlen = buf[20];
  const headerLen = 21 + idlen;
  const ciphertext = buf.subarray(headerLen);
  return {
    ok: rs === 4096 && idlen === 65,
    reason: rs === 4096 && idlen === 65 ? "" : `unexpected rs=${rs} idlen=${idlen}`,
    saltLen: 16,
    rs,
    idlen,
    keyId: buf.subarray(21, headerLen),
    ciphertext,
    // 16-byte GCM tag is the trailing block; plaintext carries a 0x02 pad marker.
    plaintextLen: ciphertext.length - 16 - 1,
  };
}

/** Decrypt an aes128gcm body with the subscriber keys — proves the app encrypted correctly. */
export async function decryptAes128gcm(body, subscriber) {
  const info = inspectAes128gcm(body);
  if (!info.ok) throw new Error(`bad body: ${info.reason}`);
  const subtle = webcrypto.subtle;

  const derive = async (key, bits) => {
    const raw = await subtle.deriveBits({ name: "ECDH", public: key }, subscriber.privateKey, bits);
    return new Uint8Array(raw);
  };
  const importPub = (raw) =>
    subtle.importKey("raw", raw, { name: "ECDH", namedCurve: "P-256" }, false, []);

  const asPublic = await importPub(info.keyId);
  const ecdhSecret = await derive(asPublic, 256);

  const hmacKey = async (keyBytes) => subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sign = async (keyBytes, data) => new Uint8Array(await subtle.sign("HMAC", await hmacKey(keyBytes), data));

  const authSecret = Buffer.from(subscriber.auth.replace(/-/g, "+").replace(/_/g, "/"), "base64");
  const prkKey = await sign(authSecret, ecdhSecret);

  const enc = new TextEncoder();
  const uaPublicRaw = Buffer.from(subscriber.p256dh.replace(/-/g, "+").replace(/_/g, "/"), "base64");
  const keyInfo = Buffer.concat([
    Buffer.from(enc.encode("WebPush: info")),
    Buffer.from([0]),
    uaPublicRaw,
    info.keyId,
  ]);
  const ikm = await sign(prkKey, Buffer.concat([keyInfo, Buffer.from([1])]));

  const salt = Buffer.from(body).subarray(0, 16);
  const prk = await sign(salt, ikm);
  const cek = (await sign(prk, Buffer.concat([Buffer.from(enc.encode("Content-Encoding: aes128gcm")), Buffer.from([0, 1])]))).slice(0, 16);
  const nonce = (await sign(prk, Buffer.concat([Buffer.from(enc.encode("Content-Encoding: nonce")), Buffer.from([0, 1])]))).slice(0, 12);

  const aesKey = await subtle.importKey("raw", cek, "AES-GCM", false, ["decrypt"]);
  const plain = new Uint8Array(await subtle.decrypt({ name: "AES-GCM", iv: nonce }, aesKey, info.ciphertext));
  // Strip the padding delimiter: 0x02 marks the end of the final record.
  const end = plain.lastIndexOf(0x02);
  return Buffer.from(plain.subarray(0, end === -1 ? plain.length : end)).toString("utf8");
}
