import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const db = await getDb();
  const row = await db.get<{
    wallet_balance_ngn?: number;
    withdraw_bank_code?: string;
    withdraw_bank_name?: string;
    withdraw_account_number?: string;
    withdraw_account_name?: string;
  }>(
    "SELECT wallet_balance_ngn, withdraw_bank_code, withdraw_bank_name, withdraw_account_number, withdraw_account_name FROM users WHERE id = ?",
    user.id
  );

  const txs = await db.all(
    `SELECT id, type, amount_ngn, platform_fee_ngn, creator_earning_ngn, status, created_at, user_id, recipient_id, post_id
     FROM transactions
     WHERE (user_id = ? OR recipient_id = ?) AND status IN ('completed', 'pending_payout', 'pending')
     ORDER BY created_at DESC
     LIMIT 30`,
    user.id,
    user.id
  );

  const earned = await db.get<{ total: number; count: number }>(
    `SELECT COALESCE(SUM(creator_earning_ngn), 0) as total, COUNT(*) as count
     FROM transactions
     WHERE recipient_id = ? AND type = 'tip' AND status = 'completed'`,
    user.id
  );
  const spent = await db.get<{ total: number }>(
    `SELECT COALESCE(SUM(amount_ngn), 0) as total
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
    `SELECT COALESCE(SUM(amount_ngn), 0) as total FROM transactions
     WHERE user_id = ? AND type = 'wallet_fund' AND status = 'completed'`,
    user.id
  );
  const withdrawn = await db.get<{ total: number }>(
    `SELECT COALESCE(SUM(amount_ngn), 0) as total FROM transactions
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
    balance_ngn: Number(row?.wallet_balance_ngn || 0),
    saved_bank: savedBank,
    stats: {
      total_earned_ngn: Number(earned?.total || 0),
      tips_received_count: Number(earned?.count || 0),
      total_spent_ngn: Number(spent?.total || 0),
      tips_sent_count: Number(tipsSent?.count || 0),
      boosts_bought: Number(boostsBought?.count || 0),
      total_funded_ngn: Number(funded?.total || 0),
      total_withdrawn_ngn: Number(withdrawn?.total || 0),
    },
    transactions: txs,
  });
}
