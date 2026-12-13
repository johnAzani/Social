/**
 * Harness for the withdrawal suite.
 *
 * Same shape as the FCM and Flutterwave-callback harnesses, for the same reason:
 * the app reads FLUTTERWAVE_API_BASE and the secret at boot, and the stub has to
 * be listening before the server is. This script owns both:
 *
 *   1. start the provider stub on loopback
 *   2. start the app pointed at it
 *   3. run tests/withdrawals.mjs against that server
 *   4. always stop the server and the stub
 *
 * The stub is in tests/lib/flutterwave-stub.mjs and is shared with the suite in
 * this process, which is how the suite can change the provider's behaviour
 * between requests (a lost reply, a failed transfer) while the app keeps talking
 * to a fixed base URL.
 */
import { spawn } from "node:child_process";
import { startStub } from "./lib/flutterwave-stub.mjs";

const STUB_PORT = Number(process.env.FLW_STUB_PORT || 3997);
const BASE = process.env.KORA_BASE || "http://127.0.0.1:3000";

const { server: stubServer } = await startStub(STUB_PORT);

const env = {
  ...process.env,
  FLUTTERWAVE_SECRET_KEY: "FLWSECK_TEST-elsku-withdrawals",
  FLUTTERWAVE_API_BASE: `http://127.0.0.1:${STUB_PORT}`,
};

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
    const child = spawn(process.execPath, ["tests/withdrawals.mjs"], { env, stdio: "inherit" });
    child.on("exit", (code) => resolve(code ?? 1));
  });
}

try {
  const res = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1500) });
  if (res.ok) {
    console.error(
      `Port 3000 is already serving (health ${res.status}). Stop it first — this suite needs the app started ` +
        `with FLUTTERWAVE_API_BASE pointing at its stub.`
    );
    stubServer.close();
    process.exit(1);
  }
} catch {
  // nothing listening: good
}

console.log("Withdrawal harness: starting the app against a stubbed provider…");
const server = spawn("npm", ["run", "start"], { env, stdio: ["ignore", "pipe", "pipe"], detached: true });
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
  stubServer.close();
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
  stubServer.close();
}
process.exit(code);
