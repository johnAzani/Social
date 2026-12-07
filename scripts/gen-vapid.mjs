/**
 * Generate a Web Push (VAPID) key pair.
 *
 * Used two ways:
 *   node scripts/gen-vapid.mjs                → prints keys for a local shell
 *   node scripts/gen-vapid.mjs --github-env   → appends them to $GITHUB_ENV (CI)
 *
 * The private key is emitted as the JSON JWK (with `d`), which is the format the
 * Worker expects: `wrangler secret put VAPID_PRIVATE_KEY` wants that whole JSON
 * object, not a base64 line. The public key is the base64url 65-byte point that
 * `pushManager.subscribe({ applicationServerKey })` takes.
 *
 * Keys generated here are throwaway. For production, keep the pair stable — a
 * new key pair silently invalidates every existing browser subscription.
 */
import { appendFileSync } from "node:fs";
import { webcrypto } from "node:crypto";

const b64url = (buf) => Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

const pair = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const jwk = await webcrypto.subtle.exportKey("jwk", pair.privateKey);
const publicKey = b64url(
  Buffer.concat([
    Buffer.from([0x04]),
    Buffer.from(jwk.x, "base64"),
    Buffer.from(jwk.y, "base64"),
  ])
);
// Only the fields a P-256 signing key needs; `key_ops`/`ext` are added at import.
const privateKey = JSON.stringify({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y, d: jwk.d });

if (process.argv.includes("--github-env")) {
  const env = process.env.GITHUB_ENV;
  if (!env) {
    console.error("GITHUB_ENV is not set — run this outside the --github-env flag.");
    process.exit(1);
  }
  appendFileSync(env, `VAPID_PUBLIC_KEY=${publicKey}\nVAPID_PRIVATE_KEY=${privateKey}\n`);
  console.log("VAPID keys written to $GITHUB_ENV (public key %d chars)", publicKey.length);
} else {
  console.log(`VAPID_PUBLIC_KEY=${publicKey}`);
  console.log(`VAPID_PRIVATE_KEY='${privateKey}'`);
  console.log("\n# Local run:");
  console.log(`#   set -a; . <(node scripts/gen-vapid.mjs | head -2); set +a; npm run dev`);
  console.log("# Worker:");
  console.log("#   npx wrangler secret put VAPID_PUBLIC_KEY");
  console.log("#   npx wrangler secret put VAPID_PRIVATE_KEY   # paste the JSON JWK");
}
