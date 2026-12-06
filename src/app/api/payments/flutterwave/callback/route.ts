import { NextRequest, NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";

interface TxRow {
  id: string;
  tx_ref: string;
  user_id: string;
  recipient_id: string | null;
  post_id: string | null;
  type: string;
  amount_ngn: number;
  creator_earning_ngn: number;
  status: string;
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

  if (
    !verifyRes.ok ||
    verifyData.status !== "success" ||
    verifyData.data?.status !== "successful" ||
    verifyData.data?.tx_ref !== txRef ||
    Number(verifyData.data?.amount) < tx.amount_ngn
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
      "UPDATE users SET wallet_balance_ngn = wallet_balance_ngn + ?, updated_at = ? WHERE id = ?",
      tx.amount_ngn,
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
      `Your Kora Wallet was funded with ₦${tx.amount_ngn.toLocaleString()}!`,
      now
    );
  } else if (tx.type === "pro_subscription") {
    await db.run("UPDATE users SET is_verified = 1, updated_at = ? WHERE id = ?", now, tx.user_id);
    await db.run(
      `INSERT INTO notifications (id, user_id, actor_id, type, entity_id, message, created_at)
       VALUES (?, ?, ?, 'system', ?, ?, ?)`,
      newId("ntf"),
      tx.user_id,
      tx.user_id,
      tx.id,
      "Welcome to Kora Pro! Your Verified Badge is now active.",
      now
    );
  } else if (tx.type === "boost" && tx.post_id) {
    const boostUntil = now + 72 * 60 * 60 * 1000; // 72 hours boost
    await db.run("UPDATE posts SET boosted_until = ? WHERE id = ?", boostUntil, tx.post_id);
  } else if (tx.type === "tip" && tx.recipient_id) {
    // Credit the creator's wallet the net (creator) portion — previously missing, so
    // Flutterwave-paid tips never reached the creator's balance.
    await db.run(
      "UPDATE users SET wallet_balance_ngn = wallet_balance_ngn + ?, updated_at = ? WHERE id = ?",
      tx.creator_earning_ngn,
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
      `@${sender?.username || "someone"} sent you a ₦${tx.amount_ngn.toLocaleString()} tip! (You earned ₦${tx.creator_earning_ngn.toLocaleString()})`,
      now
    );
  }

  return NextResponse.redirect(`${origin}/?payment=success&type=${tx.type}`);
}
