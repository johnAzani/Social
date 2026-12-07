import { NextRequest, NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";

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

  // Server-side verification with Flutterwave v3 API
  const verifyRes = await fetch(
    `https://api.flutterwave.com/v3/transactions/${encodeURIComponent(transactionId)}/verify`,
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
  await db.run(
    "UPDATE transactions SET status = 'completed', flw_tx_id = ? WHERE id = ?",
    transactionId,
    tx.id
  );

  // Fulfill the purchase
  if (tx.type === "wallet_fund") {
    await db.run(
      "UPDATE users SET wallet_balance_cents = wallet_balance_cents + ?, updated_at = ? WHERE id = ?",
      tx.amount_cents,
      now,
      tx.user_id
    );
    await db.run(
      `INSERT INTO notifications (id, user_id, actor_id, type, entity_id, message, created_at)
       VALUES (?, ?, ?, 'system', ?, ?, ?)`,
      newId("ntf"),
      tx.user_id,
      tx.user_id,
      tx.id,
      `Your Kora Wallet was funded with $${(tx.amount_cents / 100).toFixed(2)}!`,
      now
    );
  } else if (tx.type === "pro_subscription") {
    // Paid badge with an expiry — never is_verified (see /api/wallet/spend).
    const PRO_PERIOD_MS = 30 * 24 * 60 * 60 * 1000;
    const row = await db.get<{ pro_until: number }>(
      "SELECT COALESCE(pro_until, 0) as pro_until FROM users WHERE id = ?",
      tx.user_id
    );
    const base = Math.max(now, Number(row?.pro_until || 0));
    await db.run("UPDATE users SET pro_until = ?, updated_at = ? WHERE id = ?", base + PRO_PERIOD_MS, now, tx.user_id);
    await db.run(
      `INSERT INTO notifications (id, user_id, actor_id, type, entity_id, message, created_at)
       VALUES (?, ?, ?, 'system', ?, ?, ?)`,
      newId("ntf"),
      tx.user_id,
      tx.user_id,
      tx.id,
      "Welcome to Kora Pro! Your Pro badge is active for 30 days.",
      now
    );
  } else if (tx.type === "boost" && tx.post_id) {
    const boostUntil = now + 72 * 60 * 60 * 1000; // 72 hours boost
    await db.run("UPDATE posts SET boosted_until = ? WHERE id = ?", boostUntil, tx.post_id);
  } else if (tx.type === "tip" && tx.recipient_id) {
    // Credit the creator's wallet the net (creator) portion — previously missing, so
    // Flutterwave-paid tips never reached the creator's balance.
    await db.run(
      "UPDATE users SET wallet_balance_cents = wallet_balance_cents + ?, updated_at = ? WHERE id = ?",
      tx.creator_earning_cents,
      now,
      tx.recipient_id
    );
    const sender = await db.get<{ username: string }>("SELECT username FROM users WHERE id = ?", tx.user_id);
    await db.run(
      `INSERT INTO notifications (id, user_id, actor_id, type, entity_id, message, created_at)
       VALUES (?, ?, ?, 'tip', ?, ?, ?)`,
      newId("ntf"),
      tx.recipient_id,
      tx.user_id,
      tx.post_id || tx.id,
      `@${sender?.username || "someone"} sent you a $${(tx.amount_cents / 100).toFixed(2)} tip! (You earned $${(tx.creator_earning_cents / 100).toFixed(2)})`,
      now
    );
  }

  return NextResponse.redirect(`${origin}/?payment=success&type=${tx.type}`);
}
