/**
 * Where Flutterwave's API lives.
 *
 * Overridable through `FLUTTERWAVE_API_BASE` **only when the value is a loopback
 * origin**, matching the FCM seam: it exists so the payment tests can point at a
 * local stub, and a Worker cannot reach loopback anyway. Anything else — and the
 * unset case — resolves to the real API, so production behaviour is unchanged.
 */
const FLUTTERWAVE_API = "https://api.flutterwave.com";

export function flutterwaveApiBase(): string {
  const configured = String(process.env.FLUTTERWAVE_API_BASE || "").trim();
  const isLoopback = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(configured);
  return isLoopback ? configured.replace(/\/$/, "") : FLUTTERWAVE_API;
}

/**
 * A stable key for a money movement the client did not name.
 *
 * Flutterwave guarantees at-most-once per `reference`, and we use our transaction
 * id — which is why a request that is retried after a lost response must arrive at
 * the same row instead of minting a new one. When the client sends no key, the key
 * is derived from what the user actually asked for (rail, amount, destination), so
 * the same double-tap collapses onto the same intent while a genuinely different
 * withdrawal never does. Raw account numbers never reach the key: they are hashed.
 */
export async function idempotencyKeyFor(parts: Array<string | number>): Promise<string> {
  const { createHash } = await import("node:crypto");
  return `derived:${createHash("sha256").update(parts.join("\u0001")).digest("hex").slice(0, 40)}`;
}
