// Test double for node:crypto, scoped by tests/db-init.mjs to the video-report
// route's own import only. The door's read key is a secret (the workflow
// carries the cleartext, the route carries the hash), so the suite cannot
// answer the real challenge. Under this stub, sha256 of ANY input answers
// with the route's own READ_KEY_HASH — the real comparison, the real handler
// and the real degraded path all still run; only the secret is stood in for.
// Key auth itself is proven in production by the courier (it lifts through
// this door every deploy) and pinned by source in the suite.
import realCrypto from "node:crypto";
import { readFileSync } from "node:fs";

const routeSrc = readFileSync(new URL("../../src/app/api/diagnostics/video-report/route.ts", import.meta.url), "utf8");
const READ_KEY_HASH = /READ_KEY_HASH = "([0-9a-f]{64})"/.exec(routeSrc)[1];
export const SUITE_KEY = "kora-db-init-suite-key";

export function createHash(alg) {
  if (alg === "sha256") {
    return { update: () => ({ digest: () => READ_KEY_HASH }) };
  }
  return realCrypto.createHash(alg);
}
export default realCrypto;
