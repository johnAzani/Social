/**
 * Harness for the Flutterwave callback suite.
 *
 * The callback verifies the charge with Flutterwave before crediting, so the test
 * has to control that reply: a payment that was underpaid, one for a different
 * tx_ref, one for an unknown reference. That means owning the whole lifecycle,
 * exactly like the FCM harness:
 *
 *   1. start the stub verify endpoint (loopback only — the app only honours a
 *      loopback FLUTTERWAVE_API_BASE, so this can never point production elsewhere)
 *   2. start the app with FLUTTERWAVE_SECRET_KEY and that base
 *   3. run tests/flutterwave-callback.mjs against it
 *   4. always stop the server
 *
 * Against the real Flutterwave API none of these cases are reachable without
 * taking real payments, which is why the seam exists at all.
 */
import { spawn } from "node:child_process";

const STUB_PORT = Number(process.env.FLW_STUB_PORT || 3998);
const BASE = process.env.KORA_BASE || "http://127.0.0.1:3000";

const env = {
  ...process.env,
  FLUTTERWAVE_SECRET_KEY: "FLWSECK_TEST-elsku-suite",
  FLUTTERWAVE_API_BASE: `http://127.0.0.1:${STUB_PORT}`,
  FLW_STUB_PORT: String(STUB_PORT),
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
    const child = spawn(process.execPath, ["tests/flutterwave-callback.mjs"], { env, stdio: "inherit" });
    child.on("exit", (code) => resolve(code ?? 1));
  });
}

// A stale server on :3000 would make this suite test a build that lacks the
// override, and the stub would never be called. Refuse rather than mislead.
try {
  const res = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1500) });
  if (res.ok) {
    console.error(
      `Port 3000 is already serving (health ${res.status}). Stop it first — this suite needs the app ` +
        `started with FLUTTERWAVE_API_BASE pointing at its stub.`
    );
    process.exit(1);
  }
} catch {
  // nothing listening: good
}

console.log("Flutterwave harness: starting the app with a stubbed verify endpoint…");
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
