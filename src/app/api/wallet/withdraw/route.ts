import { NextRequest, NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { getFlutterwaveTransferRate } from "@/lib/fx-live";
import { idempotencyKeyFor } from "@/lib/flutterwave";
import { settleWithdrawals } from "@/lib/withdrawals";
import { rateLimit } from "@/lib/rate-limit";

const SWIFT_RE = /^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/;

/**
 * Wallet withdrawals — two rails, both through Flutterwave (the ONLY payout PSP on Elsku):
 *  - ng_bank:   Nigerian 10-digit account, paid in NGN at the live USD→NGN rate.
 *  - intl_bank: International bank via SWIFT, paid in USD (wallet's native unit).
 *  - ng_dom_usd: Nigerian domiciliary (USD) account, no conversion.
 *
 * The shape of this handler is deliberate, and it is the opposite of the obvious
 * one. It used to debit the wallet, call Flutterwave, and only then write the
 * ledger row — three separate facts that a crash could separate:
 *
 *   debit → [crash]                 → money gone, no record it was ever owed
 *   debit → POST → [crash]          → payout sent, no record who it was for
 *   debit → POST fails → refund      → the other way: a refund after a payout
 *                                      that did go through pays the creator twice
 *
 * So the order is now: validate → WRITE THE INTENT AND THE DEBIT TOGETHER (one
 * atomic batch, status `pending_payout`) → ask Flutterwave → record the answer.
 * The row is the source of truth for "we hold this money and owe this transfer",
 * and it exists before any provider call can happen. A crash after the batch
 * leaves a `pending_payout` row, which `settleWithdrawals` resolves by looking the
 * reference up at Flutterwave — never by guessing.
 *
 * Retries are safe for the same reason: the client's idempotency key (or a key
 * derived from the request itself when the client sends none) makes the second
 * attempt find the first row instead of creating a second payout.
 */
export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const method = String(body.payout_method || "ng_bank");
  const amount = Math.floor(Number(body.amount_cents || 0));
  const saveBank = body.save_bank === true;
  // The client may name the intent (header or body); a retry then finds the
  // original row instead of creating a second payout.
  const suppliedKey = String(req.headers.get("idempotency-key") || body.idempotency_key || "");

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
      narration: `Elsku Creator Withdrawal - @${user.username}`,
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
      keyParts: ["intl_bank", amount, swift, accountNumber, country],
    }, suppliedKey);
  }

  // ---- Nigeria: USD to a 10-digit domiciliary (USD) account ----
  // Settles USD→USD at the Flutterwave level; no FX step. Note: Flutterwave docs
  // state IMTO domiciliary transfers can auto-fail unless enabled on the account,
  // and some banks demand sender KYC meta — Elsku doesn't collect sender IDs, so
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
      narration: `Elsku Creator Withdrawal - @${user.username}`,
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
      keyParts: ["ng_dom_usd", amount, domBank, domAccount],
    }, suppliedKey);
  }

  // ---- Nigeria: NGN to a 10-digit local account ----
  // FX: debit the USD wallet via debit_currency=USD and let Flutterwave convert at
  // ITS live rate — we quote the creator with the same transfers/rates endpoint.
  // No hidden Elsku spread either way.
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
    narration: `Elsku Creator Withdrawal - @${user.username}`,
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
    keyParts: ["ng_bank", amount, bankCode, accountNumber],
  }, suppliedKey);
}

interface TransactionRow {
  id: string;
  status: string;
  amount_cents: number;
  created_at: number;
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
  /**
   * What makes this payout unique, for callers that send no idempotency key. The
   * account number is hashed into the key, never stored raw.
   */
  keyParts: Array<string | number>;
}

async function executePayout(
  user: { id: string; username: string },
  plan: PayoutPlan,
  suppliedKey: string
) {
  const { amount } = plan;
  const db = await getDb();

  // A payout is a deliberate act, and each one costs real money at the provider.
  // This limiter sits after validation (so a malformed body can never burn an
  // attempt) and before any state change.
  const limit = await rateLimit(`withdraw:${user.id}`, 5, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many withdrawal attempts. Please wait a moment before trying again.", retry_after: limit.retryAfterSeconds },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
    );
  }

  // ---- Idempotency: one intent, one payout ----
  // A retry after a dropped response must not send the money twice, and the only
  // party that knows a request is a retry is the client — the same reason
  // /api/wallet/spend takes a key. So: a request that names its intent replays it
  // forever after; a request that does not name one is a fresh withdrawal.
  //
  // Deriving the key server-side from "same amount, same account, same minute"
  // was tried and removed: it cannot tell a retry from a creator who simply wants
  // to send $20 to their GTB account again, and quietly refusing the second of
  // those is its own kind of broken. The client mints one key per withdrawal the
  // user actually starts (see ElskuApp), so an unknown outcome retries under the
  // same key while a new withdrawal gets a new one.
  const explicit = suppliedKey.trim().slice(0, 100);

  const existing = explicit
    ? await db.get<TransactionRow>(
        "SELECT id, status, amount_cents, created_at FROM transactions WHERE user_id = ? AND idempotency_key = ?",
        user.id,
        explicit
      )
    : undefined;

  if (existing) {
    const row = await db.get<{ wallet_balance_cents?: number }>(
      "SELECT wallet_balance_cents FROM users WHERE id = ?",
      user.id
    );
    return NextResponse.json({
      ok: true,
      replayed: true,
      status: existing.status,
      transaction_id: existing.id,
      message:
        existing.status === "failed" || existing.status === "refunded"
          ? "That withdrawal attempt did not go through — nothing was sent, and the money is back in your wallet."
          : plan.queuedMessage,
      new_balance_cents: Number(row?.wallet_balance_cents ?? 0),
      saved_bank: plan.saveBank && plan.saveFields ? plan.saveFields : undefined,
    });
  }

  const now = Date.now();
  const txId = newId("wd");
  // NULL, not "": the UNIQUE index treats equal strings as duplicates, so an
  // empty key would make every keyless withdrawal collide with the last one.
  const intentKey = explicit || null;
  const transferMeta = { ...plan.payload, narration: plan.narration };

  // ---- One atomic write: hold the money and record why, or neither ----
  // The debit happens inside the INSERT's SELECT, so its WHERE clause decides
  // whether a row exists at all. That is deliberate: writing the row and rolling
  // the debit back afterwards would leave a row that says "refunded" for money
  // that never moved, and a double tap would then look like a completed
  // withdrawal. Either the cent leaves the wallet and a row explains it, or
  // nothing happened and the response says so.
  const writeIntent = (intentKey: string | null) =>
    db.batch([
      {
        sql: `INSERT INTO transactions (id, tx_ref, user_id, recipient_id, type, amount_cents,
                platform_fee_cents, creator_earning_cents, currency, status, metadata_json, idempotency_key, created_at)
              SELECT ?, ?, ?, NULL, 'withdrawal', ?, 0, 0, 'USD', 'pending_payout', ?, ?, ?
              WHERE EXISTS (SELECT 1 FROM users WHERE id = ? AND wallet_balance_cents >= ?)`,
        params: [
          txId,
          txId,
          user.id,
          amount,
          JSON.stringify({ ...plan.ledger, transfer: transferMeta, settlement_note: "not yet sent" }),
          intentKey,
          now,
          user.id,
          amount,
        ],
      },
      {
        sql: `UPDATE users SET wallet_balance_cents = wallet_balance_cents - ?, updated_at = ?
              WHERE id = ? AND wallet_balance_cents >= ?
                AND EXISTS (SELECT 1 FROM transactions WHERE id = ? AND status = 'pending_payout')`,
        params: [amount, now, user.id, amount, txId],
      },
    ]);

  let changes: { changes: number }[];
  try {
    changes = await writeIntent(intentKey);
  } catch (err) {
    // The batch rolled back as a unit, so nothing was deducted. If the same key
    // was taken by a request that is still in flight, that one is handling the
    // money — answer the way a retry would be answered. Otherwise this is a real
    // failure and the user must be told nothing was charged.
    const duplicate = intentKey
      ? await db.get<{ id: string; status: string }>(
          "SELECT id, status FROM transactions WHERE user_id = ? AND idempotency_key = ?",
          user.id,
          intentKey
        )
      : undefined;
    if (duplicate) {
      const row = await db.get<{ wallet_balance_cents?: number }>(
        "SELECT wallet_balance_cents FROM users WHERE id = ?",
        user.id
      );
      return NextResponse.json({
        ok: true,
        replayed: true,
        status: duplicate.status,
        transaction_id: duplicate.id,
        message: plan.queuedMessage,
        new_balance_cents: Number(row?.wallet_balance_cents ?? 0),
      });
    }
    console.error("[elsku] withdraw: could not record the payout, nothing was deducted", err);
    return NextResponse.json(
      { error: "Could not start the withdrawal — your wallet was not charged. Please try again." },
      { status: 500 }
    );
  }

  if (Number(changes[0]?.changes || 0) < 1) {
    const row = await db.get<{ wallet_balance_cents?: number }>(
      "SELECT wallet_balance_cents FROM users WHERE id = ?",
      user.id
    );
    return NextResponse.json(
      { error: `Insufficient balance. Available: $${(Number(row?.wallet_balance_cents || 0) / 100).toFixed(2)}` },
      { status: 400 }
    );
  }

  // ---- Money is held and recorded. Now ask the provider. ----
  // From here on the row is the truth: if this call never returns, or the process
  // dies mid-flight, the withdrawal is still `pending_payout` with its transfer
  // details stored, and settleWithdrawals() finds out what happened to it.
  let status = "pending_payout";
  let message = plan.queuedMessage;
  let settledNote = "not yet sent";

  if (process.env.FLUTTERWAVE_SECRET_KEY) {
    try {
      await settleWithdrawals({ force: true, ids: [txId] });
      const after = await db.get<{ status: string; metadata_json: string | null }>(
        "SELECT status, metadata_json FROM transactions WHERE id = ?",
        txId
      );
      status = after?.status || status;
      try {
        const meta = JSON.parse(after?.metadata_json || "{}") as Record<string, unknown>;
        settledNote = String(meta.settlement_note || settledNote);
      } catch {
        settledNote = "sent";
      }
    } catch (err) {
      // Settlement is best-effort at request time; the sweep will retry. Saying so
      // is better than pretending the payout failed when it may well have gone.
      console.error("[elsku] withdraw: immediate settlement failed, left pending for the sweep", err);
    }
  } else {
    // No provider credentials: the payout is queued and visibly pending, which is
    // honest — the old code reported `completed` here and paid nobody.
    message = `${plan.queuedMessage} (Payouts are not configured yet, so this is queued — nothing has been sent to your bank.)`;
  }

  if (status === "failed" || status === "refunded") {
    const row = await db.get<{ wallet_balance_cents?: number }>(
      "SELECT wallet_balance_cents FROM users WHERE id = ?",
      user.id
    );
    return NextResponse.json(
      {
        error: `The bank transfer did not go through (${settledNote}). Your wallet was refunded — nothing was sent.`,
        refunded: true,
        new_balance_cents: Number(row?.wallet_balance_cents || 0),
      },
      { status: 502 }
    );
  }

  if (status === "completed") {
    message = plan.okMessage;
    await notifyOnce(txId, user.id, message, `withdraw_settled:${txId}`);
  }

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

  const after = await db.get<{ wallet_balance_cents?: number }>(
    "SELECT wallet_balance_cents FROM users WHERE id = ?",
    user.id
  );

  return NextResponse.json({
    ok: true,
    status,
    message,
    transaction_id: txId,
    new_balance_cents: Number(after?.wallet_balance_cents ?? 0),
    saved_bank: plan.saveBank && plan.saveFields ? plan.saveFields : undefined,
  });
}

/**
 * Notify once per transaction. The settlement sweep and the request path can both
 * reach the same success, and "your withdrawal was paid out" twice reads like two
 * payouts.
 */
async function notifyOnce(txId: string, userId: string, message: string, entityId: string) {
  const db = await getDb();
  try {
    const seen = await db.get<{ c: number }>(
      "SELECT COUNT(*) as c FROM notifications WHERE entity_id = ?",
      entityId
    );
    if (Number(seen?.c || 0) > 0) return;
    await db.run(
      "INSERT INTO notifications (id, user_id, actor_id, type, entity_id, message, created_at) VALUES (?, ?, NULL, 'system', ?, ?, ?)",
      newId("ntf"),
      userId,
      entityId,
      message,
      Date.now()
    );
  } catch (err) {
    console.error("withdraw notification failed (non-fatal)", err);
  }
}
