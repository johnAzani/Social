import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { kickWithdrawalSettlement } from "@/lib/withdrawals";
import { kickPaymentSweep } from "@/lib/payments/sweep";
import { kickReversalSweep } from "@/lib/payments/reversals";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  // Reading the wallet is a natural moment to resolve payouts that are still in
  // flight; never awaited, never able to fail this response.
  kickWithdrawalSettlement();
  // Same idea for money coming in: a customer who paid and closed the tab is
  // settled by the next wallet read rather than waiting for a scheduled job.
  kickPaymentSweep();
  // And for money coming back out: a refunded charge leaves `verify` reporting
  // success forever, so it can only be found by asking the refund list.
  kickReversalSweep();

  const db = await getDb();
  const row = await db.get<{
    wallet_balance_cents?: number;
    withdraw_bank_code?: string;
    withdraw_bank_name?: string;
    withdraw_account_number?: string;
    withdraw_account_name?: string;
  }>(
    "SELECT wallet_balance_cents, withdraw_bank_code, withdraw_bank_name, withdraw_account_number, withdraw_account_name FROM users WHERE id = ?",
    user.id
  );

  const txs = await db.all(
    `SELECT id, type, amount_cents, platform_fee_cents, creator_earning_cents, status, created_at, user_id, recipient_id, post_id
     FROM transactions
     WHERE (user_id = ? OR recipient_id = ?)
       AND status IN ('completed', 'pending_payout', 'pending', 'refunded', 'failed')
     ORDER BY created_at DESC
     LIMIT 30`,
    user.id,
    user.id
  );

  // A payment held for review is the one case where the user needs a reason on the
  // row: the money left their card and their balance did not move. Send the reason,
  // never the whole metadata blob (it carries FX internals).
  const transactions = (txs as Array<Record<string, unknown>>).map((tx) => {
    let reviewReason: string | null = null;
    try {
      const meta = JSON.parse(String(tx.metadata_json || "{}")) as { review?: { reason?: string } };
      reviewReason = meta.review?.reason || null;
    } catch {
      reviewReason = null;
    }
    const { metadata_json, ...rest } = tx;
    void metadata_json;
    return { ...rest, review_reason: reviewReason };
  });

  const earned = await db.get<{ total: number; count: number }>(
    `SELECT COALESCE(SUM(creator_earning_cents), 0) as total, COUNT(*) as count
     FROM transactions
     WHERE recipient_id = ? AND type = 'tip' AND status = 'completed'`,
    user.id
  );
  const spent = await db.get<{ total: number }>(
    `SELECT COALESCE(SUM(amount_cents), 0) as total
     FROM transactions
     WHERE user_id = ? AND type IN ('pro_subscription', 'boost', 'tip') AND status = 'completed'`,
    user.id
  );
  const tipsSent = await db.get<{ count: number }>(
    `SELECT COUNT(*) as count FROM transactions
     WHERE user_id = ? AND type = 'tip' AND status = 'completed'`,
    user.id
  );
  const boostsBought = await db.get<{ count: number }>(
    `SELECT COUNT(*) as count FROM transactions
     WHERE user_id = ? AND type = 'boost' AND status = 'completed'`,
    user.id
  );
  const funded = await db.get<{ total: number }>(
    `SELECT COALESCE(SUM(amount_cents), 0) as total FROM transactions
     WHERE user_id = ? AND type = 'wallet_fund' AND status = 'completed'`,
    user.id
  );
  const withdrawn = await db.get<{ total: number }>(
    `SELECT COALESCE(SUM(amount_cents), 0) as total FROM transactions
     WHERE user_id = ? AND type = 'withdrawal' AND status IN ('completed', 'pending_payout')`,
    user.id
  );

  const savedBank = row?.withdraw_account_number
    ? {
        bank_code: row.withdraw_bank_code || "",
        bank_name: row.withdraw_bank_name || "",
        account_number: row.withdraw_account_number || "",
        account_name: row.withdraw_account_name || "",
      }
    : null;

  return NextResponse.json({
    balance_cents: Number(row?.wallet_balance_cents || 0),
    saved_bank: savedBank,
    stats: {
      total_earned_cents: Number(earned?.total || 0),
      tips_received_count: Number(earned?.count || 0),
      total_spent_cents: Number(spent?.total || 0),
      tips_sent_count: Number(tipsSent?.count || 0),
      boosts_bought: Number(boostsBought?.count || 0),
      total_funded_cents: Number(funded?.total || 0),
      total_withdrawn_cents: Number(withdrawn?.total || 0),
    },
    transactions,
  });
}
