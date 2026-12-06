import { NextRequest, NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { getFlutterwaveTransferRate } from "@/lib/fx-live";

const SWIFT_RE = /^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/;

/**
 * Wallet withdrawals — two rails, both through Flutterwave (the ONLY payout PSP on Kora):
 *  - ng_bank:   Nigerian 10-digit account, paid in NGN at the static USD→NGN rate.
 *  - intl_bank: International bank via SWIFT, paid in USD (wallet's native unit).
 * Every failure after the atomic deduction refunds the wallet automatically.
 */
export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const method = String(body.payout_method || "ng_bank");
  const amount = Math.floor(Number(body.amount_cents || 0));
  const saveBank = body.save_bank === true;

  const isIntl = method === "intl_bank";
  const isDomUSD = method === "ng_dom_usd"; // Nigerian domiciliary (USD) account
  const bankCode = String(body.bank_code || "").trim(); // NG: Flutterwave bank code
  const bankName = String(body.bank_name || "").trim().slice(0, 80);
  const accountName = String(body.account_name || "").trim().slice(0, 80);

  // ---- Per-rail input validation (before touching money) ----
  if (isIntl) {
    const accountNumber = String(body.account_number || "").trim().toUpperCase().replace(/\s+/g, "");
    const swift = String(body.swift_bic || "").trim().toUpperCase();
    const country = String(body.bank_country || "").trim().toUpperCase();
    const routing = String(body.routing_number || "").trim();
    if (!Number.isFinite(amount) || amount < 1000) {
      return NextResponse.json({ error: "Minimum international withdrawal is $10.00 (SWIFT fees apply)." }, { status: 400 });
    }
    if (!accountName || !bankName) {
      return NextResponse.json({ error: "Enter your account holder name and bank name." }, { status: 400 });
    }
    if (!/^[A-Z0-9]{6,34}$/.test(accountNumber)) {
      return NextResponse.json({ error: "Enter a valid international account number / IBAN (6–34 letters or digits)." }, { status: 400 });
    }
    if (!SWIFT_RE.test(swift)) {
      return NextResponse.json({ error: "Enter a valid SWIFT/BIC (8 or 11 characters, e.g. GTBINGLAXXX)." }, { status: 400 });
    }
    if (!/^[A-Z]{2}$/.test(country)) {
      return NextResponse.json({ error: "Enter the bank's ISO-2 country code (e.g. US, GB, DE)." }, { status: 400 });
    }
    return executePayout(user, {
      amount,
      method,
      narration: `Kora Creator Withdrawal - @${user.username}`,
      payload: {
        account_bank: swift,
        account_number: accountNumber,
        amount: amount / 100, // USD major units
        currency: "USD",
        debit_currency: "USD",
        swift_bic: swift,
        bank_name: bankName,
        bank_country: country,
        ...(routing ? { routing_number: routing.replace(/\D/g, "") } : {}),
        beneficiary: { account_name: accountName, bank_name: bankName, country, swift_bic: swift },
      },
      ledger: { bank_name: bankName, account_number: accountNumber, account_name: accountName, swift_bic: swift, bank_country: country, rail: "swift_usd" },
      okMessage: `$${(amount / 100).toFixed(2)} sent to ${accountName} at ${bankName} via SWIFT. 2–5 business days; your bank may deduct its own fees.`,
      queuedMessage: `Withdrawal of $${(amount / 100).toFixed(2)} queued for ${bankName} (${country}) via SWIFT. We'll process it shortly.`,
      saveBank: false, // saved-account shortcut is Nigeria-only for now
      saveFields: null,
    });
  }

  // ---- Nigeria: USD to a 10-digit domiciliary (USD) account ----
  // Settles USD→USD at the Flutterwave level; no FX step. Note: Flutterwave docs
  // state IMTO domiciliary transfers can auto-fail unless enabled on the account,
  // and some banks demand sender KYC meta — Kora doesn't collect sender IDs, so
  // if the account rejects these, the wallet is auto-refunded and we revisit KYC.
  if (isDomUSD) {
    const domAccount = String(body.account_number || "").replace(/\D/g, "");
    const domBank = String(body.bank_code || "").trim();
    const domBankName = String(body.bank_name || "").trim().slice(0, 80);
    if (!Number.isFinite(amount) || amount < 1000) {
      return NextResponse.json({ error: "Minimum domiciliary withdrawal is $10.00." }, { status: 400 });
    }
    if (domAccount.length !== 10 || !domBank || !/^[A-Za-z0-9]{2,6}$/.test(domBank) || !accountName) {
      return NextResponse.json(
        { error: "Please enter a valid bank, 10-digit domiciliary account number, and account name." },
        { status: 400 }
      );
    }
    return executePayout(user, {
      amount,
      method,
      narration: `Kora Creator Withdrawal - @${user.username}`,
      payload: {
        account_bank: domBank,
        account_number: domAccount,
        amount: amount / 100, // USD major units
        currency: "USD",
        debit_currency: "USD",
      },
      ledger: { bank_code: domBank, bank_name: domBankName, account_number: domAccount, account_name: accountName, rail: "ng_dom_usd" },
      okMessage: `$${(amount / 100).toFixed(2)} sent to ${accountName} (${domBankName || domBank}) domiciliary account via Flutterwave!`,
      queuedMessage: `Withdrawal of $${(amount / 100).toFixed(2)} USD to domiciliary account ${domAccount} queued. We'll process it shortly.`,
      saveBank: false,
      saveFields: null,
    });
  }

  // ---- Nigeria: NGN to a 10-digit local account ----
  // FX: debit the USD wallet via debit_currency=USD and let Flutterwave convert at
  // ITS live rate — we quote the creator with the same transfers/rates endpoint,
  // falling back to the static table. No hidden Kora spread either way.
  const usdMajor = amount / 100;
  // FX is LIVE or the withdrawal does not happen — refuse before any deduction.
  const live = await getFlutterwaveTransferRate({ sourceCurrency: "NGN", destinationCurrency: "USD", destinationAmount: usdMajor });
  if (!live) {
    return NextResponse.json(
      { error: "Could not fetch today's naira rate — your withdrawal was NOT started and no money moved. Please try again in a moment." },
      { status: 503 }
    );
  }
  const ngnRate = live.rate;
  const rateSource = "flutterwave_live" as const;
  const ngnAmount = Math.round(live.sourceAmount * 100) / 100;

  const accountNumber = String(body.account_number || "").replace(/\D/g, "");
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
  return executePayout(user, {
    amount,
    method,
    narration: `Kora Creator Withdrawal - @${user.username}`,
    payload: {
      account_bank: bankCode,
      account_number: accountNumber,
      amount: ngnAmount,
      currency: "NGN",
      debit_currency: "USD",
    },
    ledger: { bank_code: bankCode, bank_name: bankName, account_number: accountNumber, account_name: accountName, ngn_sent: ngnAmount, fx_rate: ngnRate, rate_source: rateSource, rail: "ng_ngn" },
    okMessage: `₦${ngnAmount.toLocaleString()} ($${(amount / 100).toFixed(2)}) sent to ${accountName} (${bankName || bankCode}) via Flutterwave!`,
    queuedMessage: `Withdrawal of $${(amount / 100).toFixed(2)} (≈ ₦${ngnAmount.toLocaleString()}) queued for ${bankName || bankCode} (${accountNumber}). We'll process it shortly.`,
    saveBank,
    saveFields: { bank_code: bankCode, bank_name: bankName, account_number: accountNumber, account_name: accountName },
  });
}

interface PayoutPlan {
  amount: number;
  method: string;
  narration: string;
  payload: Record<string, unknown>;
  ledger: Record<string, unknown>;
  okMessage: string;
  queuedMessage: string;
  saveBank: boolean;
  saveFields: { bank_code: string; bank_name: string; account_number: string; account_name: string } | null;
}

async function executePayout(user: { id: string; username: string }, plan: PayoutPlan) {
  const { amount } = plan;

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
  let message = plan.queuedMessage;

  if (flwKey) {
    try {
      const flwRes = await fetch("https://api.flutterwave.com/v3/transfers", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${flwKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          ...plan.payload,
          narration: plan.narration,
          reference: txId,
        }),
      });
      const flwData = (await flwRes.json().catch(() => ({}))) as { status?: string; message?: string };
      if (!flwRes.ok || flwData.status !== "success") {
        await refund();
        await recordLedger(txId, user.id, amount, "failed", { ...plan.ledger, flw_message: flwData.message || null, refunded: true });
        return NextResponse.json(
          { error: flwData.message || "Bank transfer failed. Your wallet was refunded." },
          { status: 502 }
        );
      }
      status = "completed";
      message = plan.okMessage;
    } catch {
      await refund();
      await recordLedger(txId, user.id, amount, "failed", { ...plan.ledger, refunded: true });
      return NextResponse.json(
        { error: "Could not reach Flutterwave. Your wallet was refunded." },
        { status: 502 }
      );
    }
  }

  // Record the transaction — metadata_json exists (additive migration), never throws on it now.
  await recordLedger(txId, user.id, amount, status, plan.ledger);

  if (plan.saveBank && plan.saveFields) {
    try {
      await db.run(
        "UPDATE users SET withdraw_bank_code = ?, withdraw_bank_name = ?, withdraw_account_number = ?, withdraw_account_name = ? WHERE id = ?",
        plan.saveFields.bank_code,
        plan.saveFields.bank_name,
        plan.saveFields.account_number,
        plan.saveFields.account_name,
        user.id
      );
    } catch {
      // columns may not exist yet on a very old deploy — ignore
    }
  }

  try {
    await db.run(
      "INSERT INTO notifications (id, user_id, actor_id, type, message) VALUES (?, ?, ?, 'system', ?)",
      newId("ntf"),
      user.id,
      user.id,
      message
    );
  } catch (notifyErr) {
    console.error("withdraw notification failed (non-fatal)", notifyErr);
  }

  const after = await db.get<{ wallet_balance_cents?: number }>(
    "SELECT wallet_balance_cents FROM users WHERE id = ?",
    user.id
  );

  return NextResponse.json({
    ok: true,
    status,
    message,
    new_balance_cents: Number(after?.wallet_balance_cents ?? 0),
    saved_bank: plan.saveBank && plan.saveFields ? plan.saveFields : undefined,
  });
}

/** Ledger write shared by the success and failure paths. Never throws — a
 *  failure is logged, but the wallet refund (already applied) is what un-does the deduction. */
async function recordLedger(
  txId: string,
  userId: string,
  amount: number,
  status: string,
  ledger: Record<string, unknown>
) {
  const db = await getDb();
  try {
    await db.run(
      `INSERT INTO transactions (id, tx_ref, user_id, recipient_id, type, amount_cents, platform_fee_cents, creator_earning_cents, currency, status, metadata_json, created_at)
       VALUES (?, ?, ?, NULL, 'withdrawal', ?, 0, 0, 'USD', ?, ?, ?)`,
      txId,
      txId,
      userId,
      amount,
      status,
      JSON.stringify(ledger),
      Date.now()
    );
  } catch (err) {
    // The money already moved, queued, or was refunded — log loudly but don't lose the user's funds.
    console.error("Withdrawal transaction record failed", err);
  }
}
