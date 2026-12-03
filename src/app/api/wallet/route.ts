import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const db = await getDb();
  const row = await db.get<{ wallet_balance_ngn?: number }>(
    "SELECT wallet_balance_ngn FROM users WHERE id = ?",
    user.id
  );
  const txs = await db.all(
    `SELECT id, type, amount_ngn, platform_fee_ngn, creator_earning_ngn, status, created_at, user_id, recipient_id
     FROM transactions
     WHERE (user_id = ? OR recipient_id = ?) AND status IN ('completed', 'pending_payout')
     ORDER BY created_at DESC
     LIMIT 20`,
    user.id,
    user.id
  );

  return NextResponse.json({
    balance_ngn: Number(row?.wallet_balance_ngn || 0),
    transactions: txs,
  });
}
