/**
 * A throwaway Google service account for the FCM suite.
 *
 * The app signs an RS256 JWT with `private_key` (PEM) to get an OAuth token, so
 * the test needs a real RSA key — but nothing here is a credential: the key is
 * generated per run, expires with the process, and the only server that will
 * ever see it is the local stub.
 */
import { generateKeyPairSync } from "node:crypto";

export function generateServiceAccount(projectId = "kora-test") {
  const { privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  return JSON.stringify({
    type: "service_account",
    project_id: projectId,
    client_email: `kora-test@${projectId}.iam.gserviceaccount.com`,
    private_key: privateKey,
  });
}

/** Verify an RS256 JWT from the service account against a public key PEM. */
export async function verifyRs256Jwt(jwt, publicKeyPem) {
  const [header, claims, sig] = String(jwt || "").split(".");
  if (!header || !claims || !sig) return { ok: false, reason: "not a three-part JWT" };
  const decode = (s) => JSON.parse(Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString());
  const { subtle } = (await import("node:crypto")).webcrypto;
  const key = await subtle.importKey(
    "spki",
    Buffer.from(
      publicKeyPem.replace("-----BEGIN PUBLIC KEY-----", "").replace("-----END PUBLIC KEY-----", "").trim(),
      "base64"
    ),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"]
  );
  const ok = await subtle.verify(
    { name: "RSASSA-PKCS1-v1_5" },
    key,
    Buffer.from(sig.replace(/-/g, "+").replace(/_/g, "/"), "base64"),
    new TextEncoder().encode(`${header}.${claims}`)
  );
  return { ok, header: decode(header), claims: decode(claims), reason: ok ? "" : "signature did not verify" };
}
