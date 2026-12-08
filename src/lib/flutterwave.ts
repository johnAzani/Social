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

/** One refund row, as `GET /v3/refunds` reports it. Amounts are MAJOR units. */
export interface ProviderRefund {
  /** The refund's own id, used to key the reversal. */
  id: string;
  amountRefunded: number;
  status: string;
  /** True when the provider says this was a partial refund of the charge. */
  partial: boolean;
  /**
   * The charge this refund belongs to, when the row says so (`TransactionId`/`TxId` in
   * the documented payloads). Kept because it is part of the shape; it is not a lookup
   * key here — the only filter Flutterwave offers for a charge is the id we already hold.
   */
  transactionId: string | null;
}

export type RefundLookup =
  | { ok: true; refunds: ProviderRefund[] }
  /**
   * `definitive: true` means the provider answered that there is nothing to find
   * (no refunds, or refunds are not enabled for this key). That is an answer.
   * `definitive: false` means we could not ask — a 5xx or a timeout — and it must
   * never be treated as "no refunds".
   */
  | { ok: false; reason: string; definitive: boolean; notEnabled?: boolean };

interface RawRefund {
  id?: number | string;
  AmountRefunded?: number | string;
  amount_refunded?: number | string;
  status?: string;
  meta?: string | Record<string, unknown> | null;
  FlwRef?: string;
  TransactionId?: number | string;
  // The initiated-refund payload spells it `tx_id`; the listing spells the charge
  // `TransactionId` (and some listings `TxId`). All are documented, so all are read.
  tx_id?: number | string;
  TxId?: number | string;
}

function toProviderRefund(r: RawRefund): ProviderRefund {
  const amount = Number(r.amount_refunded ?? r.AmountRefunded ?? 0);
  let meta: Record<string, unknown> = {};
  if (typeof r.meta === "string") {
    try {
      meta = JSON.parse(r.meta) as Record<string, unknown>;
    } catch {
      meta = {};
    }
  } else if (r.meta && typeof r.meta === "object") {
    meta = r.meta as Record<string, unknown>;
  }
  const txId = r.TransactionId ?? r.TxId ?? r.tx_id;
  return {
    id: r.id != null ? String(r.id) : "",
    amountRefunded: Number.isFinite(amount) ? amount : 0,
    status: String(r.status || "").toLowerCase(),
    partial: Boolean(meta.isPartialRefund),
    transactionId: txId != null && String(txId) !== "" ? String(txId) : null,
  };
}

/**
 * Refunds for one charge.
 *
 * Keyed by the numeric transaction id (`id`) because that is what this endpoint
 * filters on — a `tx_ref` is not a filter here. Note what the docs say about the
 * two ways this can disappoint:
 *
 *  - `GET /v3/refunds` has been observed answering **400 unauthorized** on keys
 *    that can still create refunds, so "cannot list" is a normal state that must
 *    degrade loudly rather than break anything.
 *  - refund *webhooks* are off by default on Flutterwave ("reach out to the
 *    internal team to enable them"), which is why this is a pull at all.
 */
export async function listRefundsForCharge(transactionId: string): Promise<RefundLookup> {
  const key = process.env.FLUTTERWAVE_SECRET_KEY;
  if (!key) return { ok: false, reason: "FLUTTERWAVE_SECRET_KEY is not configured", definitive: false };
  if (!transactionId) return { ok: true, refunds: [] }; // nothing to look up
  try {
    const { httpStatus, body } = await getJson(`/v3/refunds?id=${encodeURIComponent(transactionId)}`);
    return interpretRefundList(httpStatus, body);
  } catch (err) {
    return { ok: false, reason: String((err as Error)?.message || err), definitive: false };
  }
}

function interpretRefundList(
  httpStatus: number,
  body: { status?: string; message?: string; data?: unknown } | null
): RefundLookup {
  if (httpStatus === 401 || httpStatus === 403 || httpStatus === 400) {
    // Seen in the wild as a 400 with {"message":"unauthorized"} on keys that can still
    // create refunds: treat as "refund history not available", not as zero.
    const msg = String((body as { message?: string } | null)?.message || "").toLowerCase();
    const notEnabled = httpStatus === 400 && msg.includes("unauthorized");
    return {
      ok: false,
      reason: `refund list HTTP ${httpStatus}${msg ? `: ${msg}` : ""}`,
      definitive: true,
      notEnabled,
    };
  }
  if (!body || httpStatus < 200 || httpStatus >= 300) {
    return { ok: false, reason: `refund list HTTP ${httpStatus}`, definitive: false };
  }
  const raw = (body.data ?? []) as RawRefund[] | RawRefund | null;
  const rows = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const refunds: ProviderRefund[] = rows
    .map(toProviderRefund)
    // A row without an id cannot be keyed safely; a row with no amount moves no money.
    .filter((r) => r.id !== "" && r.amountRefunded > 0);
  return { ok: true, refunds };
}
