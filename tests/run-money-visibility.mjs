/**
 * Harness for the money-visibility suite.
 *
 * Owns the server and the provider stub, like the FCM / payment / withdrawal
 * harnesses: the app reads FLUTTERWAVE_API_BASE, FLUTTERWAVE_WEBHOOK_SECRET and
 * CRON_SECRET at boot, so all three have to be in the environment before it starts.
 *
 * The stub is in this process and the suite runs in a child process, so the child
 * gets the stub's port and drives it over HTTP — same arrangement as the withdrawal
 * suite, for the same reason: a module-level object cannot cross that boundary.
 */
import { spawn } from "node:child_process";
import { startFlwStub } from "./lib/flutterwave-charge-stub.mjs";

const STUB_PORT = Number(process.env.FLW_STUB_PORT || 3997);
const BASE = process.env.KORA_BASE || "http://127.0.0.1:3000";
const WEBHOOK_SECRET = "kora-test-webhook-hash";
const CRON_SECRET = "kora-test-cron-secret";

const { server: stubServer } = await startFlwStub(STUB_PORT);
const env = {
  ...process.env,
  FLUTTERWAVE_SECRET_KEY: "FLWSECK_TEST-elsku-settlement",
  FLUTTERWAVE_API_BASE: `http://127.0.0.1:${STUB_PORT}`,
  FLUTTERWAVE_WEBHOOK_SECRET: WEBHOOK_SECRET,
  CRON_SECRET,
  FLW_STUB_PORT: String(STUB_PORT),
  FLW_WEBHOOK_SECRET_FOR_TESTS: WEBHOOK_SECRET,
  CRON_SECRET_FOR_TESTS: CRON_SECRET,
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
    const child = spawn(process.execPath, ["tests/money-visibility.mjs"], { env, stdio: "inherit" });
    child.on("exit", (code) => resolve(code ?? 1));
  });
}

try {
  const res = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1500) });
  if (res.ok) {
    console.error(
      `Port 3000 is already serving (health ${res.status}). Stop it first — this suite needs the app started ` +
        `with its own webhook secret, cron secret and FLUTTERWAVE_API_BASE.`
    );
    stubServer.close();
    process.exit(1);
  }
} catch {
  // nothing listening: good
}

console.log("Settlement harness: starting the app against a stubbed provider…");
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
