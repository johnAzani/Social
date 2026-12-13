import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { settleCharge } from "@/lib/payments/settle";

/**
 * Flutterwave's server-to-server notification.
 *
 * This endpoint is a HINT, not an authority, and the code is shaped around that:
 *
 *  - `verif-hash` is a static shared secret echoed back in a header, NOT a
 *    signature over the body (Flutterwave's own docs say so). It proves the sender
 *    knows the secret; it proves nothing about the amount, the currency, or even
 *    that the body was not altered. So the hash is checked to avoid doing work for
 *    strangers, and then the payload is treated as a set of *identifiers only*.
 *  - Nothing in the body decides whether money moves. The reference goes to
 *    settleCharge(), which re-reads the charge from Flutterwave's API and compares
 *    it against what we asked the customer to pay.
 *  - A webhook is never the only way we learn about a payment. If this URL is never
 *    configured, if retries are off, or if the delivery is lost, the reconciliation
 *    sweep finds the payment on its own.
 *
 * Response codes matter more than they look: Flutterwave retries any non-2xx three
 * times, 30 minutes apart, and gives up. So 200 means "I have this"; only a
 * configuration problem or an unparseable body is worth a 4xx, and a genuine
 * failure to settle is deliberately a 200 — the sweep will finish the job, and
 * retrying a webhook 30 minutes later is not what fixes it.
 */

/** Constant-time compare that does not leak the secret's length through timing. */
function hashMatches(provided: string | null, expected: string): boolean {
  if (!provided) return false;
  const a = Buffer.from(provided.trim());
  const b = Buffer.from(expected.trim());
  if (a.length !== b.length) {
    // Still do a comparison of equal-length buffers so the failure cost is flat.
    timingSafeEqual(b, b);
    return false;
  }
  return timingSafeEqual(a, b);
}

interface WebhookBody {
  event?: string;
  /** v3 shape; the refund events nest differently, so this is read defensively. */
  data?: {
    id?: number | string;
    tx_ref?: string;
    status?: string;
    amount?: number | string;
    currency?: string;
  };
  tx_ref?: string;
  /** Some deliveries put the reference at the top level. */
  txRef?: string;
}

export async function POST(req: NextRequest) {
  const secret = process.env.FLUTTERWAVE_WEBHOOK_SECRET;
  if (!secret) {
    // Refuse everything rather than accept anything: without the hash configured
    // there is no way to tell Flutterwave from a stranger, and a stranger who can
    // reach settleCharge can probe references.
    return NextResponse.json({ error: "webhook not configured" }, { status: 503 });
  }
  if (!hashMatches(req.headers.get("verif-hash"), secret)) {
    return NextResponse.json({ error: "invalid signature" }, { status: 401 });
  }

  const body = (await req.json().catch(() => null)) as WebhookBody | null;
  if (!body || typeof body !== "object") {
    // Unparseable is the sender's problem, and worth a retry: 400.
    return NextResponse.json({ error: "invalid payload" }, { status: 400 });
  }

  const event = String(body.event || "");
  const data = body.data || {};
  const txRef = String(data.tx_ref || body.tx_ref || body.txRef || "").trim();
  const transactionId = data.id != null ? String(data.id) : null;
  const providerSaysFailed = /failed|cancelled|canceled|declined/i.test(String(data.status || ""));

  // Events we do not act on are acknowledged so Flutterwave stops retrying them.
  // A transfer webhook is the payout suite's business, not this endpoint's.
  if (!txRef && !transactionId) {
    return NextResponse.json({ ok: true, ignored: event || "unidentified" });
  }
  if (event && !/^(charge|payment)/i.test(event)) {
    return NextResponse.json({ ok: true, ignored: event });
  }

  try {
    const result = await settleCharge(txRef, { transactionId, providerSaysFailed });
    // Always 200 for anything we actually handled or decided not to: a retry 30
    // minutes from now cannot fix an unknown reference or a mismatch.
    return NextResponse.json({ ok: true, outcome: result.outcome });
  } catch (err) {
    // A throw here is ours, not theirs. Answering 500 asks for a retry in 30
    // minutes — but the sweep is already covering this, so say 200 and log.
    console.error("[elsku] webhook: settle threw, sweep will finish it", err);
    return NextResponse.json({ ok: true, outcome: "deferred" });
  }
}

/** Some proxies probe with GET; answer plainly rather than 405-ing into retries. */
export async function GET() {
  return NextResponse.json({
    ok: true,
    hint: "POST only. Deliveries are verified by verif-hash and re-checked against the Flutterwave API.",
  });
}
