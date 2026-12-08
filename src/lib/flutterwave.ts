/**
 * Where Flutterwave's API lives, and how to ask it what actually happened.
 *
 * The base URL is overridable through `FLUTTERWAVE_API_BASE` **only when the value
 * is a loopback origin**, matching the FCM seam: it exists so the payment tests can
 * point at a local stub, and a Worker cannot reach loopback anyway. Anything else —
 * and the unset case — resolves to the real API, so production behaviour is
 * unchanged.
 */
const FLUTTERWAVE_API = "https://api.flutterwave.com";

export function flutterwaveApiBase(): string {
  const configured = String(process.env.FLUTTERWAVE_API_BASE || "").trim();
  const isLoopback = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(configured);
  return isLoopback ? configured.replace(/\/$/, "") : FLUTTERWAVE_API;
}

/** One charge, as Flutterwave reports it. Amounts are MAJOR units. */
export interface VerifiedCharge {
  /** Flutterwave's numeric transaction id, as a string. */
  id: string | null;
  txRef: string;
  status: string;
  amount: number;
  /** Amount actually settled, when Flutterwave reports it separately. */
  chargedAmount: number | null;
  currency: string;
  paymentType: string;
}

export type VerifyResult =
  | { ok: true; charge: VerifiedCharge }
  /**
   * The lookup itself failed. `definitive: false` means we do not know — a network
   * error, a 5xx, a timeout. Callers must not treat that as "no payment": that is
   * the assumption that loses money.
   */
  | { ok: false; reason: string; definitive: boolean };

interface RawTransaction {
  id?: number | string;
  tx_ref?: string;
  status?: string;
  amount?: number | string;
  charged_amount?: number | string;
  currency?: string;
  payment_type?: string;
}

function toCharge(t: RawTransaction): VerifiedCharge | null {
  if (!t || typeof t !== "object") return null;
  const txRef = String(t.tx_ref || "");
  if (!txRef) return null;
  const amount = Number(t.amount);
  const charged = Number(t.charged_amount);
  return {
    id: t.id != null ? String(t.id) : null,
    txRef,
    status: String(t.status || "").toLowerCase(),
    amount: Number.isFinite(amount) ? amount : NaN,
    chargedAmount: Number.isFinite(charged) && charged > 0 ? charged : null,
    currency: String(t.currency || "").toUpperCase(),
    paymentType: String(t.payment_type || ""),
  };
}

async function getJson(path: string): Promise<{ httpStatus: number; body: { status?: string; message?: string; data?: unknown } | null }> {
  const key = process.env.FLUTTERWAVE_SECRET_KEY;
  const res = await fetch(`${flutterwaveApiBase()}${path}`, {
    headers: { Authorization: `Bearer ${key}` },
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
  const body = (await res.json().catch(() => null)) as { status?: string; message?: string; data?: unknown } | null;
  return { httpStatus: res.status, body };
}

/**
 * Ask Flutterwave about one charge, by the reference WE created.
 *
 * `verify_by_reference` is the only lookup that works when we never learned the
 * provider's transaction id — which is exactly the case for a payment whose
 * redirect never came back. The reference is written to our row before the
 * customer is ever sent to checkout, so it is always available.
 *
 * A 404 from Flutterwave is definitive: no charge exists with that reference, so
 * the customer never paid. Everything else (timeout, 5xx, malformed reply) is
 * *not* an answer and must not be read as one.
 */
export async function verifyChargeByReference(txRef: string): Promise<VerifyResult> {
  const key = process.env.FLUTTERWAVE_SECRET_KEY;
  if (!key) return { ok: false, reason: "FLUTTERWAVE_SECRET_KEY is not configured", definitive: false };
  if (!txRef) return { ok: false, reason: "empty reference", definitive: true };
  try {
    const { httpStatus, body } = await getJson(
      `/v3/transactions/verify_by_reference?tx_ref=${encodeURIComponent(txRef)}`
    );
    if (httpStatus === 404) {
      // Flutterwave answers "No transaction was found for this id" with a 404 and a
      // status of "error". That is a real answer, not a failure to ask.
      return { ok: false, reason: "no charge with this reference", definitive: true };
    }
    if (!body || httpStatus < 200 || httpStatus >= 300) {
      return { ok: false, reason: `verify_by_reference HTTP ${httpStatus}`, definitive: false };
    }
    const charge = toCharge((body.data || {}) as RawTransaction);
    if (body.status !== "success" || !charge) {
      // Flutterwave reports "transaction not found" with a 200 in some versions.
      const msg = String(body.message || "").toLowerCase();
      const notFound = msg.includes("no transaction") || msg.includes("not found");
      return { ok: false, reason: body.message || "unusable verify payload", definitive: notFound };
    }
    return { ok: true, charge };
  } catch (err) {
    return { ok: false, reason: String((err as Error)?.message || err), definitive: false };
  }
}

/**
 * Verify by Flutterwave's numeric id — what the browser redirect hands us.
 * Kept beside the reference lookup so both paths return the same shape and one
 * matcher decides what to do with either.
 */
export async function verifyChargeById(transactionId: string): Promise<VerifyResult> {
  const key = process.env.FLUTTERWAVE_SECRET_KEY;
  if (!key) return { ok: false, reason: "FLUTTERWAVE_SECRET_KEY is not configured", definitive: false };
  if (!transactionId) return { ok: false, reason: "empty transaction id", definitive: true };
  try {
    const { httpStatus, body } = await getJson(`/v3/transactions/${encodeURIComponent(transactionId)}/verify`);
    if (httpStatus === 404) return { ok: false, reason: "no charge with this id", definitive: true };
    if (!body || httpStatus < 200 || httpStatus >= 300) {
      return { ok: false, reason: `verify HTTP ${httpStatus}`, definitive: false };
    }
    const charge = toCharge((body.data || {}) as RawTransaction);
    if (body.status !== "success" || !charge) {
      return { ok: false, reason: body.message || "unusable verify payload", definitive: false };
    }
    return { ok: true, charge };
  } catch (err) {
    return { ok: false, reason: String((err as Error)?.message || err), definitive: false };
  }
}

/**
 * A stable key for a money movement the client did not name.
 *
 * Flutterwave guarantees at-most-once per `reference`, and we use our transaction
 * id — which is why a request that is retried after a lost response must arrive at
 * the same row instead of minting a new one.
 */
export async function idempotencyKeyFor(parts: Array<string | number>): Promise<string> {
  const { createHash } = await import("node:crypto");
  return `derived:${createHash("sha256").update(parts.join("\u0001")).digest("hex").slice(0, 40)}`;
}
