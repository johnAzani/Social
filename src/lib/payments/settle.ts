/**
 * The one place a Flutterwave charge becomes value inside Elsku.
 *
 * Three different events can tell us a payment happened, and on a normal day all
 * three do:
 *
 *   1. the customer's browser, redirected back to /api/payments/flutterwave/callback
 *   2. Flutterwave's webhook, pushed to /api/payments/flutterwave/webhook
 *   3. a sweep, pulling `verify_by_reference` for rows that are still pending
 *
 * Before this file each of them would have needed its own copy of "verify, then
 * credit, then notify" — three chances to disagree about what a valid payment is,
 * and three chances to credit the same payment twice. So none of them credit
 * anything: they gather whatever identifiers they have and call `settleCharge`,
 * which decides once.
 *
 * Why all three and not just the webhook
 * -------------------------------------
 * The webhook is the weakest of the three guarantees, not the strongest:
 *
 *  - it needs a URL and a secret hash configured in a dashboard this repository
 *    cannot control, and if that is never done it never fires at all;
 *  - Flutterwave retries a failed delivery three times at 30-minute intervals, and
 *    only if retries are enabled — so an outage longer than ~90 minutes loses the
 *    event permanently;
 *  - its `verif-hash` header is a static shared secret, *not* a signature over the
 *    body, so on its own it proves who knocked and nothing about the amount.
 *
 * The sweep has none of those dependencies: it is a pull, we choose when to ask,
 * and the reference it asks about was written to our row before the customer was
 * ever redirected. That is the layer that makes "paid and the tab closed" safe.
 *
 * Nothing here trusts a reported status. Every source ends up in
 * `verifyChargeByReference`/`verifyChargeById`, and the numbers that decide the
 * credit come from Flutterwave's reply, matched against what we asked the customer
 * to pay.
 */
import { getDb, newId, type SqlParam } from "../db";
import { verifyChargeByReference, verifyChargeById, type VerifiedCharge } from "../flutterwave";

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
  created_at: number;
}

export type SettleOutcome =
  /** Value was granted by this call. */
  | "credited"
  /** Already settled; nothing to do (and nothing paid twice). */
  | "already_settled"
  /** A previous attempt claimed the row; another source is finishing it. */
  | "processing"
  /** Flutterwave says this charge did not succeed, or does not exist. */
  | "failed"
  /** Paid, but not the amount or currency we asked for — held for a human. */
  | "mismatch"
  /** We could not find out. The row is untouched and will be retried. */
  | "unknown";

export interface SettleResult {
  outcome: SettleOutcome;
  txRef: string;
  /** Cents credited, when outcome is "credited". */
  creditedCents?: number;
  /** Flutterwave's numeric id, when we learned it. */
  providerId?: string | null;
  reason?: string;
}

/**
 * Money is compared in the currency we quoted, using the tighter of `amount` and
 * `charged_amount`. Both are major units, as Flutterwave documents them.
 */
function amountMatches(tx: TxRow, charge: VerifiedCharge): boolean {
  let expectedLocal = 0;
  try {
    const meta = JSON.parse(tx.metadata_json || "{}") as { local_amount?: number };
    expectedLocal = Number(meta.local_amount || 0);
  } catch {
    expectedLocal = 0;
  }
  if (charge.currency && charge.currency !== tx.currency.toUpperCase()) return false;
  const settled = charge.chargedAmount != null ? Math.min(charge.amount, charge.chargedAmount) : charge.amount;
  if (!Number.isFinite(settled)) return false;
  if (expectedLocal > 0) {
    // Quoted in the local currency at checkout (the normal path).
    return settled + 0.01 >= expectedLocal;
  }
  // Legacy rows: currency was NGN and amount_cents held naira. Compare in naira.
  return settled + 1 >= tx.amount_cents * 15;
}

/** Statements that give the value, guarded by the claim. Pure — no I/O. */
async function fulfilment(tx: TxRow, now: number): Promise<Array<{ sql: string; params?: SqlParam[] }>> {
  const db = await getDb();
  const claimed = "EXISTS (SELECT 1 FROM transactions WHERE id = ? AND status = 'processing')";
  const out: Array<{ sql: string; params?: SqlParam[] }> = [];
  const notify = (userId: string, actorId: string | null, type: string, entityId: string, message: string) => {
    out.push({
      sql: `INSERT INTO notifications (id, user_id, actor_id, type, entity_id, message, created_at)
            SELECT ?, ?, ?, ?, ?, ?, ? WHERE ${claimed}`,
      params: [newId("ntf"), userId, actorId, type, entityId, message, now, tx.id],
    });
  };

  if (tx.type === "wallet_fund") {
    out.push({
      sql: `UPDATE users SET wallet_balance_cents = wallet_balance_cents + ?, updated_at = ?
            WHERE id = ? AND ${claimed}`,
      params: [tx.amount_cents, now, tx.user_id, tx.id],
    });
    notify(
      tx.user_id,
      tx.user_id,
      "system",
      tx.id,
      `Your Elsku Wallet was funded with $${(tx.amount_cents / 100).toFixed(2)}!`
    );
  } else if (tx.type === "pro_subscription") {
    // Paid badge with an expiry — never is_verified (see /api/wallet/spend).
    const PRO_PERIOD_MS = 30 * 24 * 60 * 60 * 1000;
    const row = await db.get<{ pro_until: number }>(
      "SELECT COALESCE(pro_until, 0) as pro_until FROM users WHERE id = ?",
      tx.user_id
    );
    const base = Math.max(now, Number(row?.pro_until || 0));
    out.push({
      sql: `UPDATE users SET pro_until = ?, updated_at = ? WHERE id = ? AND ${claimed}`,
      params: [base + PRO_PERIOD_MS, now, tx.user_id, tx.id],
    });
    notify(tx.user_id, tx.user_id, "system", tx.id, "Welcome to Elsku Pro! Your Pro badge is active for 30 days.");
  } else if (tx.type === "boost" && tx.post_id) {
    out.push({
      sql: `UPDATE posts SET boosted_until = ? WHERE id = ? AND ${claimed}`,
      params: [now + 72 * 60 * 60 * 1000, tx.post_id, tx.id],
    });
  } else if (tx.type === "tip" && tx.recipient_id) {
    // Credit the creator's net share; Flutterwave-paid tips previously never
    // reached the creator at all.
    out.push({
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
  return out;
}

/**
 * Settle one transaction, from whichever source noticed it.
 *
 * `hint` carries what the source already knows: a numeric transaction id (the
 * redirect has one; a webhook usually does; a sweep does not) and, for a webhook,
 * whether the provider is claiming failure. Everything that decides money is
 * still read back from Flutterwave.
 */
export async function settleCharge(
  txRef: string,
  hint: { transactionId?: string | null; providerSaysFailed?: boolean } = {}
): Promise<SettleResult> {
  const db = await getDb();
  const tx = await db.get<TxRow>("SELECT * FROM transactions WHERE tx_ref = ?", txRef);
  if (!tx) return { outcome: "failed", txRef, reason: "unknown reference" };

  if (tx.status === "completed") return { outcome: "already_settled", txRef, providerId: null };
  if (tx.status === "processing") return { outcome: "processing", txRef };
  if (tx.status === "failed" || tx.status === "refunded") {
    // A row we already closed. Re-opening it on a webhook replay would be how a
    // settled failure becomes a second credit; leave it, and let a human look.
    return { outcome: "failed", txRef, reason: `already ${tx.status}` };
  }
  if (tx.status !== "pending") {
    // Not a Flutterwave charge (wallet spends, withdrawals, ad spend…). Nothing to
    // settle, and nothing to break.
    return { outcome: "failed", txRef, reason: `status ${tx.status} is not settleable` };
  }

  // ---- Ask, never assume ----
  let charge: VerifiedCharge;
  if (hint.transactionId) {
    const byId = await verifyChargeById(hint.transactionId);
    if (byId.ok) {
      // The id must be the one Flutterwave associates with OUR reference, or a
      // crafted redirect could point at somebody else's successful charge.
      if (byId.charge.txRef && byId.charge.txRef !== txRef) {
        return { outcome: "mismatch", txRef, reason: "verified charge belongs to another reference" };
      }
      charge = byId.charge;
    } else {
      // Fall back to our own reference: the id may be stale or the endpoint may be
      // unhappy, but the reference is ours and always worth asking about.
      const byRef = await verifyChargeByReference(txRef);
      if (!byRef.ok) return resultFor(byRef, txRef, hint);
      charge = byRef.charge;
    }
  } else {
    const byRef = await verifyChargeByReference(txRef);
    if (!byRef.ok) return resultFor(byRef, txRef, hint);
    charge = byRef.charge;
  }

  // ---- Decide ----
  if (charge.txRef && charge.txRef !== txRef) {
    return { outcome: "mismatch", txRef, reason: "verified charge belongs to another reference" };
  }
  if (!["successful", "success", "completed"].includes(charge.status)) {
    // Flutterwave says this charge did not succeed. Only now is it safe to close
    // the row: never on the strength of a redirect parameter or a webhook claim.
    if (["failed", "cancelled", "canceled", "declined"].includes(charge.status) || hint.providerSaysFailed) {
      await db.run(
        "UPDATE transactions SET status = 'failed', flw_tx_id = COALESCE(?, flw_tx_id) WHERE id = ? AND status = 'pending'",
        charge.id,
        tx.id
      );
      return { outcome: "failed", txRef, providerId: charge.id, reason: `provider status ${charge.status || "failed"}` };
    }
    // Still pending at the provider — neither paid nor failed yet.
    return { outcome: "unknown", txRef, providerId: charge.id, reason: `provider status ${charge.status || "pending"}` };
  }
  if (!amountMatches(tx, charge)) {
    // Paid, but not what we asked for. Crediting the quoted amount would let a
    // small payment buy a large one; crediting the paid amount would quietly
    // rewrite what we sold. Hold it for a human, and record enough to act on.
    console.error("[elsku] payment amount mismatch, held for review", {
      txRef,
      expectedCents: tx.amount_cents,
      currency: tx.currency,
      amount: charge.amount,
      chargedAmount: charge.chargedAmount,
    });
    let meta: Record<string, unknown> = {};
    try {
      meta = JSON.parse(tx.metadata_json || "{}") as Record<string, unknown>;
    } catch {
      meta = {};
    }
    await db.run(
      "UPDATE transactions SET metadata_json = ?, flw_tx_id = COALESCE(?, flw_tx_id) WHERE id = ?",
      JSON.stringify({
        ...meta,
        review: {
          reason: "amount_or_currency_mismatch",
          provider_amount: charge.amount,
          provider_charged: charge.chargedAmount,
          provider_currency: charge.currency,
          expected_cents: tx.amount_cents,
          expected_currency: tx.currency,
          at: Date.now(),
        },
      }),
      charge.id,
      tx.id
    );
    return { outcome: "mismatch", txRef, providerId: charge.id };
  }

  // ---- Apply, atomically ----
  // Claim first: pending → processing. Every statement after it depends on the
  // claim via EXISTS(... status = 'processing'), so a duplicate source (a webhook
  // arriving while the sweep is mid-flight) updates zero rows and the whole batch
  // becomes a no-op. A batch that throws leaves the row pending, so the payment is
  // recoverable rather than lost.
  const now = Date.now();
  const statements: Array<{ sql: string; params?: SqlParam[] }> = [
    {
      sql: `UPDATE transactions SET status = 'processing', flw_tx_id = COALESCE(?, flw_tx_id)
            WHERE id = ? AND status = 'pending'`,
      params: [charge.id, tx.id],
    },
    ...(await fulfilment(tx, now)),
    {
      sql: "UPDATE transactions SET status = 'completed' WHERE id = ? AND status = 'processing'",
      params: [tx.id],
    },
  ];

  let changes: { changes: number }[];
  try {
    changes = await db.batch(statements);
  } catch (err) {
    console.error("[elsku] settle: applying payment failed, nothing credited", { txRef, err });
    return { outcome: "unknown", txRef, reason: "apply failed" };
  }
  if (Number(changes[0]?.changes || 0) < 1) {
    // Someone else claimed it between our read and our write.
    return { outcome: "processing", txRef };
  }
  return { outcome: "credited", txRef, creditedCents: tx.amount_cents, providerId: charge.id };
}

function resultFor(
  res: { ok: false; reason: string; definitive: boolean },
  txRef: string,
  hint: { providerSaysFailed?: boolean }
): SettleResult {
  if (!res.definitive) {
    // Could not ask. Never close a row on silence.
    return { outcome: "unknown", txRef, reason: res.reason };
  }
  if (hint.providerSaysFailed) {
    // Definitive "no such charge" plus a provider claim of failure: safe to close.
    return { outcome: "failed", txRef, reason: res.reason };
  }
  // Definitive absence alone means the customer never completed a payment. Leave
  // the row pending: a sweep gives up on it later, and a redirect can still arrive.
  return { outcome: "unknown", txRef, reason: res.reason };
}

/**
 * Mark a pending row failed when the customer's own return says so, but only after
 * asking Flutterwave. The `?status=` query string is attacker-controlled.
 */
export async function closeIfProviderAgreesFailed(txRef: string): Promise<boolean> {
  const res = await verifyChargeByReference(txRef);
  if (res.ok) {
    return !["successful", "success", "completed"].includes(res.charge.status);
  }
  if (!res.definitive) return false;
  const db = await getDb();
  await db.run("UPDATE transactions SET status = 'failed' WHERE tx_ref = ? AND status = 'pending'", txRef);
  return true;
}
