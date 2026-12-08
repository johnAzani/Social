import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser, logAudit } from "@/lib/auth";
import { settleCharge } from "@/lib/payments/settle";
import { sweepReversals } from "@/lib/payments/reversals";
import { settleWithdrawals } from "@/lib/withdrawals";

/**
 * POST /api/admin/payments/settle — make one stuck payment make sense.
 *
 * `sweepPendingPayments` deliberately refuses to re-ask about the same row more than
 * once every 90 seconds, and `settleCharge` refuses to guess. Both are right for a
 * background sweep and both are wrong for a person looking at a row: the admin's
 * question is "find out now", and the answer must be the same one the sweep would
 * reach, only sooner.
 *
 * So this does not settle anything itself. It calls the same functions with
 * `force: true`, which lifts the throttle and nothing else — every guard, every
 * amount comparison and every claim inside them still applies. Pressing it twice
 * cannot credit twice, and a payment that is genuinely still pending at Flutterwave
 * stays pending. That is the honest answer, and it is returned as one.
 *
 * Body: `{ id: "tx_…" }` — the transaction id. Types are inferred from the row, so the
 * caller does not have to know whether it is a withdrawal, a charge or a reversal.
 */
export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (user.role !== "admin") return NextResponse.json({ error: "Admins only" }, { status: 403 });

  const body = await req.json().catch(() => ({}));
  const id = String(body.id || "").trim();
  if (!id || !/^(tx|txn|wd)_[A-Za-z0-9]+$/.test(id)) {
    return NextResponse.json({ error: "A transaction id is required" }, { status: 400 });
  }

  const db = await getDb();
  const row = await db.get<{ id: string; tx_ref: string; type: string; status: string }>(
    "SELECT id, tx_ref, type, status FROM transactions WHERE id = ?",
    id
  );
  if (!row) return NextResponse.json({ error: "No such transaction" }, { status: 404 });

  // ---- Withdrawals: the settlement sweep, for this one row ------------------
  if (row.type === "withdrawal") {
    if (row.status !== "pending_payout") {
      return NextResponse.json({
        ok: true,
        kind: "withdrawal",
        status: row.status,
        message: "This withdrawal is already resolved — nothing to look up.",
      });
    }
    const result = await settleWithdrawals({ force: true, ids: [row.id] });
    await logAudit(user.id, "withdrawal_settle", "transaction", row.id, JSON.stringify(result));
    const after = await db.get<{ status: string }>("SELECT status FROM transactions WHERE id = ?", row.id);
    return NextResponse.json({
      ok: true,
      kind: "withdrawal",
      status: after?.status || row.status,
      result,
      message:
        after?.status === "pending_payout"
          ? "Flutterwave has not resolved this transfer yet. It stays pending — the sweep will ask again. Nothing was paid twice."
          : "The withdrawal was resolved against Flutterwave's answer.",
    });
  }

  // ---- Charges: ask Flutterwave again, then look for a refund ---------------
  const settlement = await settleCharge(row.tx_ref, {});
  // A charge that was credited and later refunded will never show it in `verify`
  // (see reversals.ts), so the reversal check is part of resolving a charge, not a
  // separate favour.
  const reversals = await sweepReversals({ force: true, ids: [row.id] });
  const after = await db.get<{
    status: string;
    refund_cents: number;
    reversal_state: string;
    metadata_json: string | null;
  }>("SELECT status, refund_cents, reversal_state, metadata_json FROM transactions WHERE id = ?", row.id);

  let review: Record<string, unknown> | null = null;
  try {
    review = (JSON.parse(after?.metadata_json || "{}") as { review?: Record<string, unknown> }).review || null;
  } catch {
    review = null;
  }

  const messages: Record<string, string> = {
    credited: "Flutterwave confirms this payment — it has been credited now.",
    already_settled: "This payment was already credited. Nothing changed.",
    processing: "Another settlement is mid-flight for this payment. Nothing was credited twice.",
    failed: "Flutterwave says this payment did not go through. Nothing was credited.",
    mismatch:
      "Flutterwave reports a successful payment in a different amount or currency from the quote. It is still held for review — credit it or refund it by hand; the app will not guess.",
    unknown:
      "Flutterwave could not be asked (or is still pending). Nothing was decided; the row is untouched and the sweep will try again.",
  };
  const message = messages[settlement.outcome] || "Settlement produced no definite answer.";

  await logAudit(
    user.id,
    "payment_settle",
    "transaction",
    row.id,
    JSON.stringify({ settlement, reversals, status: after?.status, refundCents: after?.refund_cents })
  );

  return NextResponse.json({
    ok: true,
    kind: "charge",
    outcome: settlement.outcome,
    status: after?.status || row.status,
    credited_cents: settlement.creditedCents ?? 0,
    review,
    refund_cents: Number(after?.refund_cents || 0),
    reversal_state: after?.reversal_state || "none",
    reversals,
    message,
  });
}

/** A person's click, never a cached response. */
export const dynamic = "force-dynamic";
