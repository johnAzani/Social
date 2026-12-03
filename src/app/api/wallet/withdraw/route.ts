import { NextRequest, NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const amount = Math.floor(Number(body.amount_ngn || 0));
  const bankCode = String(body.bank_code || "").trim();
  const bankName = String(body.bank_name || "").trim();
  const accountNumber = String(body.account_number || "").replace(/\D/g, "");
  const accountName = String(body.account_name || "").trim().slice(0, 80);

  if (amount < 1000) {
    return NextResponse.json({ error: "Minimum withdrawal is ₦1,000." }, { status: 400 });
  }
  if (!bankCode || accountNumber.length !== 10 || !accountName) {
    return NextResponse.json(
      { error: "Please enter a valid bank, 10-digit account number, and account name." },
      { status: 400 }
    );
  }

  const db = await getDb();
  const row = await db.get<{ wallet_balance_ngn?: number }>(
    "SELECT wallet_balance_ngn FROM users WHERE id = ?",
    user.id
  );
  const currentBal = Number(row?.wallet_balance_ngn || 0);
  if (currentBal < amount) {
    return NextResponse.json(
      { error: `Insufficient balance. Available: ₦${currentBal.toLocaleString()}` },
      { status: 400 }
    );
  }

  // Atomically deduct from wallet first
  await db.run(
    "UPDATE users SET wallet_balance_ngn = wallet_balance_ngn - ? WHERE id = ? AND wallet_balance_ngn >= ?",
    amount,
    user.id,
    amount
  );

  const txId = newId("wd");
  const flwKey = process.env.FLUTTERWAVE_SECRET_KEY;
  let status = "pending_payout";
  let message = `Withdrawal of ₦${amount.toLocaleString()} queued for ${bankName || bankCode} (${accountNumber}).`;

  if (flwKey) {
    try {
      const flwRes = await fetch("https://api.flutterwave.com/v3/transfers", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${flwKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          account_bank: bankCode,
          account_number: accountNumber,
          amount,
          currency: "NGN",
          narration: `Kora Creator Withdrawal - @${user.username}`,
          reference: txId,
          debit_currency: "NGN",
        }),
      });
      const flwData = (await flwRes.json().catch(() => ({}))) as { status?: string; message?: string };
      if (!flwRes.ok || flwData.status !== "success") {
        // Refund wallet if Flutterwave rejected the transfer
        await db.run(
          "UPDATE users SET wallet_balance_ngn = wallet_balance_ngn + ? WHERE id = ?",
          amount,
          user.id
        );
        return NextResponse.json(
          { error: flwData.message || "Bank transfer failed. Your wallet was refunded." },
          { status: 502 }
        );
      }
      status = "completed";
      message = `₦${amount.toLocaleString()} sent to ${accountName} (${bankName || bankCode}) via Flutterwave!`;
    } catch {
      await db.run(
        "UPDATE users SET wallet_balance_ngn = wallet_balance_ngn + ? WHERE id = ?",
        amount,
        user.id
      );
      return NextResponse.json(
        { error: "Could not reach Flutterwave. Your wallet was refunded." },
        { status: 502 }
      );
    }
  }

  await db.run(
    `INSERT INTO transactions (id, tx_ref, user_id, recipient_id, type, amount_ngn, platform_fee_ngn, creator_earning_ngn, status, metadata_json)
     VALUES (?, ?, ?, NULL, 'withdrawal', ?, 0, 0, ?, ?)`,
    txId,
    txId,
    user.id,
    amount,
    status,
    JSON.stringify({ bank_code: bankCode, bank_name: bankName, account_number: accountNumber, account_name: accountName })
  );

  await db.run(
    "INSERT INTO notifications (id, user_id, actor_id, type, message) VALUES (?, ?, ?, 'system', ?)",
    newId("ntf"),
    user.id,
    user.id,
    message
  );

  return NextResponse.json({
    ok: true,
    status,
    message,
    new_balance_ngn: currentBal - amount,
  });
}
