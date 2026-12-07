import { NextRequest, NextResponse } from "next/server";
import { getDb, newId, type SqlParam } from "@/lib/db";
import { flutterwaveApiBase } from "@/lib/flutterwave";

interface TxRow {
  id: string;
  tx_ref: string;
  user_id: string;
  recipient_id: string | null;
  post_id: string | null;
  type: string;
  amount_cents: number;
  creator_earning_cents: number;
  status: string;
  currency: string;
  metadata_json: string | null;
}

/**
 * Flutterwave redirect handler — the point where money paid outside Kora becomes
 * money inside a wallet.
 *
 * Two properties matter more than anything else here:
 *
 *  1. A PAYMENT IS APPLIED EXACTLY ONCE. The browser redirect and Flutterwave's
 *     own retry can both arrive, and both must leave the same single credit.
 *  2. IT IS APPLIED ATOMICALLY. Marking a row 'completed' before crediting it
 *     means a crash in between leaves a payment that looks settled and is
 *     invisible to every future retry — money taken, nothing delivered, no
 *     record of the failure. The claim, the credit and the notification are now
 *     one batch: all of it lands, or none of it does.
 */
export async function GET(req: NextRequest) {
  const origin = req.nextUrl.origin;
  const status = req.nextUrl.searchParams.get("status");
  const txRef = req.nextUrl.searchParams.get("tx_ref");
  const transactionId = req.nextUrl.searchParams.get("transaction_id");

  if (!txRef || !transactionId || (status !== "successful" && status !== "completed")) {
    return NextResponse.redirect(`${origin}/?payment=cancelled`);
  }

  const secretKey = process.env.FLUTTERWAVE_SECRET_KEY;
  if (!secretKey) {
    return NextResponse.redirect(`${origin}/?payment=error`);
  }

  const db = await getDb();
  const tx = await db.get<TxRow>("SELECT * FROM transactions WHERE tx_ref = ?", txRef);
  if (!tx) {
    return NextResponse.redirect(`${origin}/?payment=not_found`);
  }
  if (tx.status === "completed") {
    return NextResponse.redirect(`${origin}/?payment=success&type=${tx.type}`);
  }
  if (tx.status === "processing") {
    // Another callback claimed this payment. The claim is only ever written in the
    // same atomic batch as the credit, so reporting success here is safe; the
    // worst case is that the other request fails and this one is retried later.
    return NextResponse.redirect(`${origin}/?payment=processing&type=${tx.type}`);
  }

  // Server-side verification with the Flutterwave v3 API — never trust the query
  // string, which anyone can craft.
  const verifyRes = await fetch(
    `${flutterwaveApiBase()}/v3/transactions/${encodeURIComponent(transactionId)}/verify`,
    {
      headers: { Authorization: `Bearer ${secretKey}` },
    }
  );
  const verifyData = (await verifyRes.json().catch(() => ({}))) as {
    status?: string;
    data?: { status?: string; tx_ref?: string; amount?: number; currency?: string };
  };

  const chargedCurrency = String(verifyData.data?.currency || "").toUpperCase();
  const chargedAmount = Number(verifyData.data?.amount || 0);
  const meta = JSON.parse(tx.metadata_json || "{}") as { local_amount?: number; usd_cents?: number };
  const expectedLocal = Number(meta.local_amount || 0);
  // New rows (multi-currency checkout): the Flutterwave charge is in the local
  // currency we quoted — compare in that currency. Legacy rows (pre-migration,
  // currency='NGN', amount_cents = NGN/15): compare in naira.
  const amountOk = expectedLocal > 0
    ? chargedAmount >= expectedLocal && chargedCurrency === tx.currency
    : chargedCurrency === tx.currency && chargedAmount + 1 >= tx.amount_cents * 15;
  if (
    !verifyRes.ok ||
    verifyData.status !== "success" ||
    verifyData.data?.status !== "successful" ||
    verifyData.data?.tx_ref !== txRef ||
    !amountOk
  ) {
    await db.run("UPDATE transactions SET status = 'failed', flw_tx_id = ? WHERE id = ?", transactionId, tx.id);
    return NextResponse.redirect(`${origin}/?payment=failed`);
  }

  const now = Date.now();

  // ── Applying the payment, as one unit ───────────────────────────────────────
  // Statements after the claim all depend on it having landed, via
  // `EXISTS (... status = 'processing')`. A duplicate callback's claim updates 0
  // rows, so every following statement becomes a no-op: no second credit, no
  // duplicate notification. That dependency is what makes the batch idempotent
  // without needing another round trip.
  const claimed = "EXISTS (SELECT 1 FROM transactions WHERE id = ? AND status = 'processing')";
  const statements: Array<{ sql: string; params?: SqlParam[] }> = [
    // 1. Claim: pending → processing. The concurrency guard.
    {
      sql: "UPDATE transactions SET status = 'processing', flw_tx_id = ? WHERE id = ? AND status = 'pending'",
      params: [transactionId, tx.id],
    },
  ];

  const notify = (userId: string, actorId: string, type: string, entityId: string, message: string) => {
    statements.push({
      sql: `INSERT INTO notifications (id, user_id, actor_id, type, entity_id, message, created_at)
            SELECT ?, ?, ?, ?, ?, ?, ? WHERE ${claimed}`,
      params: [newId("ntf"), userId, actorId, type, entityId, message, now, tx.id],
    });
  };

  if (tx.type === "wallet_fund") {
    statements.push({
      sql: `UPDATE users SET wallet_balance_cents = wallet_balance_cents + ?, updated_at = ?
            WHERE id = ? AND ${claimed}`,
      params: [tx.amount_cents, now, tx.user_id, tx.id],
    });
    notify(
      tx.user_id,
      tx.user_id,
      "system",
      tx.id,
      `Your Kora Wallet was funded with $${(tx.amount_cents / 100).toFixed(2)}!`
    );
  } else if (tx.type === "pro_subscription") {
    // Paid badge with an expiry — never is_verified (see /api/wallet/spend).
    const PRO_PERIOD_MS = 30 * 24 * 60 * 60 * 1000;
    const row = await db.get<{ pro_until: number }>(
      "SELECT COALESCE(pro_until, 0) as pro_until FROM users WHERE id = ?",
      tx.user_id
    );
    const base = Math.max(now, Number(row?.pro_until || 0));
    statements.push({
      sql: `UPDATE users SET pro_until = ?, updated_at = ? WHERE id = ? AND ${claimed}`,
      params: [base + PRO_PERIOD_MS, now, tx.user_id, tx.id],
    });
    notify(tx.user_id, tx.user_id, "system", tx.id, "Welcome to Kora Pro! Your Pro badge is active for 30 days.");
  } else if (tx.type === "boost" && tx.post_id) {
    statements.push({
      sql: `UPDATE posts SET boosted_until = ? WHERE id = ? AND ${claimed}`,
      params: [now + 72 * 60 * 60 * 1000, tx.post_id, tx.id],
    });
  } else if (tx.type === "tip" && tx.recipient_id) {
    // Credit the creator's net share; Flutterwave-paid tips previously never
    // reached the creator at all.
    statements.push({
      sql: `UPDATE users SET wallet_balance_cents = wallet_balance_cents + ?, updated_at = ?
            WHERE id = ? AND ${claimed}`,
      params: [tx.creator_earning_cents, now, tx.recipient_id, tx.id],
    });
    const sender = await db.get<{ username: string }>("SELECT username FROM users WHERE id = ?", tx.user_id);
    notify(
      tx.recipient_id,
      tx.user_id,
      "tip",
      tx.post_id || tx.id,
      `@${sender?.username || "someone"} sent you a $${(tx.amount_cents / 100).toFixed(2)} tip! (You earned $${(
        tx.creator_earning_cents / 100
      ).toFixed(2)})`
    );
  }

  // 3. Seal it: processing → completed, only for our own claim.
  statements.push({
    sql: "UPDATE transactions SET status = 'completed' WHERE id = ? AND status = 'processing'",
    params: [tx.id],
  });

  try {
    await db.batch(statements);
  } catch (err) {
    // Nothing landed — the batch is atomic — so the row is still 'pending' and a
    // retry (or Flutterwave's own) will apply it. Saying so is the honest answer.
    console.error("[kora] flutterwave callback: applying payment failed, nothing credited", err);
    return NextResponse.redirect(`${origin}/?payment=error&type=${tx.type}`);
  }

  return NextResponse.redirect(`${origin}/?payment=success&type=${tx.type}`);
}
