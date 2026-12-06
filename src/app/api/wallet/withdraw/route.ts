import { NextRequest, NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { localPerUsd } from "@/lib/fx";

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const amount = Math.floor(Number(body.amount_cents || 0));
  const bankCode = String(body.bank_code || "").trim();
  const bankName = String(body.bank_name || "").trim();
  const accountNumber = String(body.account_number || "").replace(/\D/g, "");
  const accountName = String(body.account_name || "").trim().slice(0, 80);
  const saveBank = body.save_bank === true;

  const ngnRate = localPerUsd("NGN");
  const ngnAmount = Math.floor((amount / 100) * ngnRate); // wallet holds USD cents → payout in naira
  if (!Number.isFinite(amount) || amount < 200) {
    return NextResponse.json({ error: "Minimum withdrawal is $2.00." }, { status: 400 });
  }
  if (!Number.isFinite(ngnAmount) || ngnAmount < 1000) {
    return NextResponse.json({ error: "Amount is too small to pay out (minimum ₦1,000 via bank transfer)." }, { status: 400 });
  }
  if (accountNumber.length !== 10 || !bankCode || !accountName) {
    return NextResponse.json(
      { error: "Please enter a valid bank, 10-digit account number, and account name." },
      { status: 400 }
    );
  }

  const db = await getDb();

  // Atomically deduct first — the WHERE guard is the source of truth.
  const deduction = await db.run(
    "UPDATE users SET wallet_balance_cents = wallet_balance_cents - ?, updated_at = ? WHERE id = ? AND wallet_balance_cents >= ?",
    amount,
    Date.now(),
    user.id,
    amount
  );
  if (deduction.changes < 1) {
    const row = await db.get<{ wallet_balance_cents?: number }>(
      "SELECT wallet_balance_cents FROM users WHERE id = ?",
      user.id
    );
    return NextResponse.json(
      { error: `Insufficient balance. Available: $${(Number(row?.wallet_balance_cents || 0) / 100).toFixed(2)}` },
      { status: 400 }
    );
  }

  const refund = async () => {
    await db.run(
      "UPDATE users SET wallet_balance_cents = wallet_balance_cents + ? WHERE id = ?",
      amount,
      user.id
    );
  };

  const txId = newId("wd");
  const flwKey = process.env.FLUTTERWAVE_SECRET_KEY;
  let status = "pending_payout";
  let message = `Withdrawal of $${(amount / 100).toFixed(2)} (≈ ₦${ngnAmount.toLocaleString()}) queued for ${bankName || bankCode} (${accountNumber}). We'll process it shortly.`;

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
          amount: ngnAmount,
          currency: "NGN",
          narration: `Kora Creator Withdrawal - @${user.username}`,
          reference: txId,
          debit_currency: "NGN",
        }),
      });
      const flwData = (await flwRes.json().catch(() => ({}))) as { status?: string; message?: string };
      if (!flwRes.ok || flwData.status !== "success") {
        await refund();
        return NextResponse.json(
          { error: flwData.message || "Bank transfer failed. Your wallet was refunded." },
          { status: 502 }
        );
      }
      status = "completed";
      message = `₦${ngnAmount.toLocaleString()} ($${(amount / 100).toFixed(2)}) sent to ${accountName} (${bankName || bankCode}) via Flutterwave!`;
    } catch {
      await refund();
      return NextResponse.json(
        { error: "Could not reach Flutterwave. Your wallet was refunded." },
        { status: 502 }
      );
    }
  }

  // Record the transaction — metadata_json exists (additive migration), never throws on it now.
  try {
    await db.run(
      `INSERT INTO transactions (id, tx_ref, user_id, recipient_id, type, amount_cents, platform_fee_cents, creator_earning_cents, currency, status, metadata_json, created_at)
       VALUES (?, ?, ?, NULL, 'withdrawal', ?, 0, 0, 'USD', ?, ?, ?)`,
      txId,
      txId,
      user.id,
      amount,
      status,
      JSON.stringify({ bank_code: bankCode, bank_name: bankName, account_number: accountNumber, account_name: accountName, ngn_sent: ngnAmount, fx_rate: ngnRate }),
      Date.now()
    );
  } catch (err) {
    // The money already moved or is queued — log loudly but don't lose the user's funds.
    console.error("Withdrawal transaction record failed", err);
  }

  if (saveBank) {
    // Persist the payout destination so the next withdrawal is one tap. Best-effort.
    try {
      await db.run(
        "UPDATE users SET withdraw_bank_code = ?, withdraw_bank_name = ?, withdraw_account_number = ?, withdraw_account_name = ? WHERE id = ?",
        bankCode,
        bankName,
        accountNumber,
        accountName,
        user.id
      );
    } catch {
      // columns may not exist yet on a very old deploy — ignore
    }
  }

  await db.run(
    "INSERT INTO notifications (id, user_id, actor_id, type, message) VALUES (?, ?, ?, 'system', ?)",
    newId("ntf"),
    user.id,
    user.id,
    message
  );

  const after = await db.get<{ wallet_balance_cents?: number }>(
    "SELECT wallet_balance_cents FROM users WHERE id = ?",
    user.id
  );

  return NextResponse.json({
    ok: true,
    status,
    message,
    new_balance_cents: Number(after?.wallet_balance_cents ?? 0),
    saved_bank: saveBank
      ? { bank_code: bankCode, bank_name: bankName, account_number: accountNumber, account_name: accountName }
      : undefined,
  });
}
