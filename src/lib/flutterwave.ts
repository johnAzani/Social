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
