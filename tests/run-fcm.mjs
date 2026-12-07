/**
 * Harness for the FCM suite.
 *
 * Unlike web push, the FCM path cannot be exercised against an already-running
 * server: the app reads FCM_SERVICE_ACCOUNT and its endpoint overrides at boot,
 * and the stub endpoint has to be listening before that. So this script owns the
 * server lifecycle:
 *
 *   1. generate a throwaway service account (per run, never leaves the process)
 *   2. start the app with that account and both endpoints pointed at the stub
 *   3. run tests/fcm-delivery.mjs against it
 *   4. always stop the server
 *
 * `KORA_EXTERNAL_SERVER=1` skips steps 1–2 and runs the suite against whatever is
 * already on :3000 — that only works if that server was itself started with the
 * same environment, which is how the refusal path is demonstrated.
 */
import { spawn } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";

const STUB_PORT = 3999;
const BASE = process.env.KORA_BASE || "http://127.0.0.1:3000";
const external = process.env.KORA_EXTERNAL_SERVER === "1";

const env = { ...process.env };

if (!external) {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  env.FCM_SERVICE_ACCOUNT = JSON.stringify({
    type: "service_account",
    project_id: "kora-test",
    client_email: "kora-test@kora-test.iam.gserviceaccount.com",
    private_key: privateKey,
  });
  env.FCM_SA_PUBLIC_KEY = publicKey;
  env.FCM_OAUTH_URL = `http://127.0.0.1:${STUB_PORT}/token`;
  env.FCM_BASE_URL = `http://127.0.0.1:${STUB_PORT}`;
  env.FCM_STUB_PORT = String(STUB_PORT);
}

let server = null;

async function waitForHealth(timeoutMs = 120_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(3000) });
      if (res.ok) return true;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  return false;
}

function runSuite() {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ["tests/fcm-delivery.mjs"], {
      env,
      stdio: "inherit",
    });
    child.on("exit", (code) => resolve(code ?? 1));
  });
}

if (external) {
  console.log("FCM harness: using the server already on :3000 (KORA_EXTERNAL_SERVER=1)");
  process.exit(await runSuite());
}

// A stale build or dev server on :3000 would make this suite test the wrong app.
try {
  const res = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1500) });
  if (res.ok) {
    console.error(
      `Port 3000 is already serving (health ${res.status}). Stop it first, or set KORA_EXTERNAL_SERVER=1 ` +
        `to run against it — but then it must have been started with FCM_SERVICE_ACCOUNT and the stub URLs.`
    );
    process.exit(1);
  }
} catch {
  // nothing listening: good
}

console.log("FCM harness: starting the app with a throwaway service account…");
server = spawn("npm", ["run", "start"], {
  env,
  stdio: ["ignore", "pipe", "pipe"],
  detached: true,
});
const logTail = [];
const keep = (buf) => {
  logTail.push(String(buf));
  if (logTail.length > 80) logTail.shift();
};
server.stdout.on("data", keep);
server.stderr.on("data", keep);

const healthy = await waitForHealth();
if (!healthy) {
  console.error("Server never became healthy. Last output:\n" + logTail.join(""));
  try {
    process.kill(-server.pid, "SIGTERM");
  } catch {
    // already gone
  }
  process.exit(1);
}

let code = 1;
try {
  code = await runSuite();
} finally {
  try {
    process.kill(-server.pid, "SIGTERM");
  } catch {
    // already gone
  }
}
process.exit(code);
