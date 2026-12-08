/**
 * Money coming back out: refunds and chargebacks on charges we already credited.
 *
 * This is deliberately NOT part of settleCharge, because the provider makes it
 * impossible to detect there: **`verify` keeps reporting a refunded charge as
 * `successful`**. A sweep that asks "did this payment happen?" will answer yes
 * forever, even after the customer has their money back. The only place a refund
 * is visible is the refund list — `GET /v3/refunds?id=<transaction id>` — which is
 * why this file exists and why it is a pull.
 *
 * Two more facts from the documentation shape it:
 *
 *  - **Refund webhooks are off by default** ("reach out to the internal team to
 *    enable them"), so waiting to be told is not a design.
 *  - **Partial refunds are normal**, so a reversal is proportional: we debit what
 *    was actually refunded, not the whole charge.
 *
 * The debit is guarded on the delta, not on "did I run": `refund_cents` records
 * what has already been clawed back, and each new refund amount is applied once.
 * A crash between reading and writing repeats work but cannot double-debit, and two
 * sweeps racing cannot both apply the same refund.
 *
 * Where the money comes back *from* depends on what the charge bought, because a
 * refund returns cash to the payer and the payer's wallet was not always the thing
 * that grew:
 *
 *  - `wallet_fund` — the wallet was credited `amount_cents`, so the wallet gives it
 *    back. This is the common case.
 *  - `tip` — the wallet credit landed on the *creator* (`creator_earning_cents`;
 *    the rest was our fee). Debiting the payer would charge someone who never
 *    received wallet money. The creator's wallet gives back their share, in
 *    proportion to what was refunded.
 *  - `pro_subscription`, `boost` — nothing landed in any wallet. The charge bought
 *    a badge or a timed boost, and un-granting those is a product decision (see
 *    `docs/plan-money-visibility.md`). The reversal is *recorded* and made visible
 *    on the row and to the admin console; no wallet is touched.
 *
 * The one thing this file must never do is invent a debit: money that never entered
 * a wallet cannot be taken out of one.
 */
import { getDb } from "../db";
import { listRefundsForCharge } from "../flutterwave";
import { unfundReversedCampaigns } from "../ads";

/** Charges that came through Flutterwave checkout and therefore can be refunded. */
const REFUNDABLE_TYPES = ["wallet_fund", "pro_subscription", "boost", "tip"];

/** One pass resolves at most this many charges; it runs on a request, not a job. */
const MAX_PER_SWEEP = 5;
const RETRY_AFTER_MS = 10 * 60_000;
/**
 * How far back to look. Refunds land 3–15 days after the charge (card), so a
 * 24-hour horizon would make every refund permanently invisible — the exact bug
 * this file exists to fix. Long enough to cover the card window, and the
 * per-charge `reversal_checked_at` throttle keeps the cost bounded.
 */
const LOOKBACK_MS = 21 * 24 * 60 * 60_000;

export type ReversalState = "none" | "partial" | "full" | "unknown_refundability";

export interface ReversalResult {
  checked: number;
  reversed: number;
  partial: number;
  unavailable: number;
  errors: number;
  /** Ad campaigns closed because the money that funded them was refunded. */
  campaignsUnfunded: number;
}

interface ChargeRow {
  id: string;
  tx_ref: string;
  user_id: string;
  recipient_id: string | null;
  type: string;
  amount_cents: number;
  creator_earning_cents: number;
  flw_tx_id: string | null;
  refund_cents: number;
  reversal_state: string;
  metadata_json: string | null;
  created_at: number;
}

/**
 * How much of a refund is money we actually owe back.
 *
 * `AmountRefunded` is in the charge's currency (major units), while our ledger is
 * in USD cents. For a local-currency payment the conversion is the rate we quoted
 * at checkout, which is stored on the row — using today's rate would invent or lose
 * money on every reversal.
 */
function refundToUsdCents(charge: ChargeRow, refundedMajor: number, currency: string): number {
  let meta: Record<string, unknown> = {};
  try {
    meta = JSON.parse(charge.metadata_json || "{}") as Record<string, unknown>;
  } catch {
    meta = {};
  }
  const localCurrency = String(meta.local_currency || currency || "").toUpperCase();
  if (!localCurrency || localCurrency === "USD") {
    return Math.round(refundedMajor * 100);
  }
  const localAmount = Number(meta.local_amount || 0);
  // Prefer the ratio actually quoted: local_amount for amount_cents. This is stable
  // even if the row predates fx_rate being stored.
  if (localAmount > 0 && charge.amount_cents > 0) {
    return Math.round((refundedMajor / localAmount) * charge.amount_cents);
  }
  return 0; // cannot convert → do not invent a number
}

/**
 * Where the money for this charge ended up, if it ended up in a wallet at all.
 *
 * Returns the wallet credit that a reversal may claw back, whose wallet it is, and
 * — for the no-wallet cases — a sentence explaining why nothing was debited. That
 * sentence goes on the row so "why is there no debit?" has an answer months later.
 */
function walletCreditFor(charge: ChargeRow): {
  cents: number;
  userId: string;
  kind: "sender" | "recipient" | "none";
  reason?: string;
} {
  if (charge.type === "wallet_fund") {
    return { cents: Math.max(0, Number(charge.amount_cents) || 0), userId: charge.user_id, kind: "sender" };
  }
  if (charge.type === "tip") {
    const earning = Math.max(0, Number(charge.creator_earning_cents) || 0);
    if (!charge.recipient_id || earning <= 0) {
      return { cents: 0, userId: charge.user_id, kind: "none", reason: "tip with no recipient credit to reverse" };
    }
    return { cents: earning, userId: charge.recipient_id, kind: "recipient" };
  }
  // pro_subscription / boost: value was granted, not banked. Recorded, not debited.
  return {
    cents: 0,
    userId: charge.user_id,
    kind: "none",
    reason: `${charge.type} granted access, not wallet money — nothing to debit`,
  };
}

/**
 * A refunded top-up un-funds the ad campaigns it paid for.
 *
 * The clawback above only reaches money still sitting in the wallet. Anything the
 * advertiser already committed to a campaign lives in **campaign escrow** (budget minus
 * spent) and would otherwise keep buying views with money that has been returned. See
 * `unfundReversedCampaigns` for why delivered views are left alone.
 *
 * Failure here must not undo the reversal that already happened, so it is caught,
 * counted and retried on the next sweep (the un-fund is idempotent).
 */
async function unfund(
  charge: ChargeRow,
  out: ReversalResult,
  _db: Awaited<ReturnType<typeof getDb>>
): Promise<void> {
  void _db;
  try {
    const closed = await unfundReversedCampaigns(charge.user_id);
    out.campaignsUnfunded += closed.length;
  } catch (err) {
    out.errors += 1;
    console.error("[kora] un-funding reversed ad campaigns failed", { txRef: charge.tx_ref, err });
  }
}

export async function sweepReversals(options: { force?: boolean; ids?: string[] } = {}): Promise<ReversalResult> {
  const out: ReversalResult = { checked: 0, reversed: 0, partial: 0, unavailable: 0, errors: 0, campaignsUnfunded: 0 };
  if (!process.env.FLUTTERWAVE_SECRET_KEY) return out;

  const db = await getDb();
  const now = Date.now();

  // Everything we credited through checkout and have not fully reversed. Ordered
  // newest first: refunds happen near in time to the charge.
  const charges = options.ids?.length
    ? await db.all<ChargeRow>(
        `SELECT id, tx_ref, user_id, recipient_id, type, amount_cents, creator_earning_cents,
                flw_tx_id, refund_cents, reversal_state, metadata_json, created_at
         FROM transactions
         WHERE type IN (${REFUNDABLE_TYPES.map(() => "?").join(",")}) AND status = 'completed'
           AND reversal_state != 'full' AND id IN (${options.ids.map(() => "?").join(", ")})
         LIMIT ?`,
        ...REFUNDABLE_TYPES,
        ...options.ids,
        MAX_PER_SWEEP
      )
    : await db.all<ChargeRow>(
        `SELECT id, tx_ref, user_id, recipient_id, type, amount_cents, creator_earning_cents,
                flw_tx_id, refund_cents, reversal_state, metadata_json, created_at
         FROM transactions
         WHERE type IN (${REFUNDABLE_TYPES.map(() => "?").join(",")}) AND status = 'completed'
           AND reversal_state != 'full' AND created_at >= ?
         ORDER BY created_at DESC
         LIMIT ?`,
        ...REFUNDABLE_TYPES,
        now - LOOKBACK_MS,
        MAX_PER_SWEEP
      );

  for (const charge of charges) {
    if (out.checked >= MAX_PER_SWEEP && !options.ids) break;

    let meta: Record<string, unknown> = {};
    try {
      meta = JSON.parse(charge.metadata_json || "{}") as Record<string, unknown>;
    } catch {
      meta = {};
    }
    const lastCheck = Number(meta.reversal_checked_at || 0);
    if (!options.force && lastCheck && now - lastCheck < RETRY_AFTER_MS) continue;
    // Without the provider's numeric id there is nothing to ask about. Recorded,
    // not guessed — a charge with no id is a bug worth seeing, not skipping silently.
    if (!charge.flw_tx_id || charge.flw_tx_id === "wallet") {
      await db.run(
        "UPDATE transactions SET reversal_state = 'unknown_refundability', metadata_json = ? WHERE id = ?",
        JSON.stringify({ ...meta, reversal_checked_at: now, reversal_note: "no provider transaction id" }),
        charge.id
      );
      out.unavailable += 1;
      continue;
    }

    out.checked += 1;
    const lookup = await listRefundsForCharge(charge.flw_tx_id);

    if (!lookup.ok) {
      if (lookup.definitive && lookup.notEnabled) {
        // The key cannot read refund history at all. Say so once per charge instead
        // of pretending the charge is clean — that is the difference between "no
        // refunds" and "we cannot see refunds", and only one of them is a fact.
        // Never downgrade a reversal we already know about: "could not check just
        // now" must not erase "this charge was refunded last week".
        await db.run(
          `UPDATE transactions SET reversal_state = CASE WHEN reversal_state = 'none' THEN 'unknown_refundability'
                                                         ELSE reversal_state END,
                                    metadata_json = ? WHERE id = ?`,
          JSON.stringify({
            ...meta,
            reversal_checked_at: now,
            reversal_note: lookup.reason,
            reversal_unavailable: true,
          }),
          charge.id
        );
        out.unavailable += 1;
        continue;
      }
      // Could not ask. Leave everything as it was; try again later.
      await db.run(
        "UPDATE transactions SET metadata_json = ? WHERE id = ?",
        JSON.stringify({ ...meta, reversal_checked_at: now, reversal_note: lookup.reason }),
        charge.id
      );
      out.errors += 1;
      continue;
    }

    // Only refunds that actually moved (or are moving) money count. `completed`,
    // `completed-bank-transfer`, `completed-momo`, … and `processing` are all
    // "refunded as far as the customer is concerned"; `failed` moved nothing.
    const effective = lookup.refunds.filter(
      (r) => (r.status.startsWith("completed") || r.status === "processing") && !r.status.includes("failed")
    );
    if (effective.length === 0) {
      // We could look this time and there is nothing there — that answers the
      // question, so an earlier 'unknown_refundability' becomes 'none'. (Unless money
      // was already clawed back, in which case the state is a fact about the past.)
      await db.run(
        "UPDATE transactions SET reversal_state = CASE WHEN refund_cents > 0 THEN reversal_state ELSE 'none' END, metadata_json = ? WHERE id = ?",
        JSON.stringify({ ...meta, reversal_checked_at: now }),
        charge.id
      );
      continue;
    }

    const ids = effective.map((r) => r.id).sort();
    const totalMajor = effective.reduce((sum, r) => sum + r.amountRefunded, 0);
    const currency = String(meta.local_currency || "USD").toUpperCase();
    const usdCents = refundToUsdCents(charge, totalMajor, currency);
    if (usdCents <= 0) {
      // A converted amount we cannot compute is not zero money; it is unknown.
      await db.run(
        "UPDATE transactions SET reversal_state = 'unknown_refundability', metadata_json = ? WHERE id = ?",
        JSON.stringify({ ...meta, reversal_checked_at: now, reversal_note: "refund of unquotable currency", refund_ids: ids }),
        charge.id
      );
      out.unavailable += 1;
      continue;
    }

    // How much of this charge's value lives in a wallet, and whose.
    const wallet = walletCreditFor(charge);

    // A refund is a fraction of the charge; the wallet clawback is the same fraction
    // of the wallet credit. (For a fully-wallet charge the two are identical.)
    const walletCents = Math.min(
      wallet.cents,
      Math.round((usdCents / Math.max(1, charge.amount_cents)) * wallet.cents)
    );
    const state: ReversalState = usdCents >= charge.amount_cents ? "full" : "partial";
    const already = Number(charge.refund_cents || 0);
    const delta = walletCents - already;

    if (delta <= 0) {
      // Same refunds as last time (or a charge with no wallet side) — record that
      // we looked and what we found, move nothing.
      await db.run(
        "UPDATE transactions SET reversal_state = ?, metadata_json = ? WHERE id = ?",
        state,
        JSON.stringify({
          ...meta,
          reversal_checked_at: now,
          refund_ids: ids,
          refunded_major: totalMajor,
          refund_currency: currency,
          reversal_note: wallet.cents > 0 ? undefined : wallet.reason,
        }),
        charge.id
      );
      if (state === "full") out.reversed += 1;
      else out.partial += 1;
      if (charge.type === "wallet_fund") await unfund(charge, out, db);
      continue;
    }

    const message =
      wallet.kind === "sender"
        ? state === "full"
          ? `A payment of $${(charge.amount_cents / 100).toFixed(2)} was refunded by your bank or card issuer, so $${(walletCents / 100).toFixed(2)} has been taken back from your Kora Wallet.`
          : `A partial refund of $${(walletCents / 100).toFixed(2)} was issued on a $${(charge.amount_cents / 100).toFixed(2)} payment, so it has been taken back from your Kora Wallet.`
        : state === "full"
          ? `A $${(charge.amount_cents / 100).toFixed(2)} tip was refunded to the sender, so $${(walletCents / 100).toFixed(2)} of it has been taken back from your Kora Wallet.`
          : `A tip you received was partly refunded to the sender, so $${(walletCents / 100).toFixed(2)} has been taken back from your Kora Wallet.`;

    // The debit, guarded on the delta we computed from a row that has not moved.
    // One batch, so two sweeps racing cannot both apply it, and the notification is
    // gated on the same claim: no "we took your money" message for a write that did
    // not happen.
    const claimed = await db.batch([
      {
        sql: `UPDATE transactions SET refund_cents = ?, reversal_state = ?, metadata_json = ?
              WHERE id = ? AND refund_cents = ?`,
        params: [
          walletCents,
          state,
          JSON.stringify({
            ...meta,
            reversal_checked_at: now,
            refund_ids: ids,
            refunded_major: totalMajor,
            refund_currency: currency,
          }),
          charge.id,
          already,
        ],
      },
      {
        sql: `UPDATE users SET wallet_balance_cents = wallet_balance_cents - ?, updated_at = ?
              WHERE id = ? AND EXISTS (SELECT 1 FROM transactions WHERE id = ? AND refund_cents = ?)`,
        params: [delta, now, wallet.userId, charge.id, walletCents],
      },
      {
        sql: `INSERT INTO notifications (id, user_id, actor_id, type, entity_id, message, created_at)
              SELECT ?, ?, NULL, 'system', ?, ?, ?
              WHERE EXISTS (SELECT 1 FROM transactions WHERE id = ? AND refund_cents = ?)`,
        params: [`ntf_${Math.random().toString(36).slice(2)}${now.toString(36)}`, wallet.userId, charge.id, message, now, charge.id, walletCents],
      },
    ]);
    if (Number(claimed[0]?.changes || 0) < 1) {
      // Another sweep applied this reversal. Follow up on its side effects anyway —
      // a crash between the debit and the un-fund must heal, not leave escrow behind.
      if (charge.type === "wallet_fund") await unfund(charge, out, db);
      continue;
    }
    if (state === "full") out.reversed += 1;
    else out.partial += 1;
    if (charge.type === "wallet_fund") await unfund(charge, out, db);
  }

  return out;
}

/**
 * Fire-and-forget reversal check on ordinary request paths. Same posture as the
 * other sweeps: never awaited by a handler, never able to fail a request.
 */
let lastKick = 0;
let inFlight: Promise<unknown> | null = null;
const KICK_INTERVAL_MS = 10 * 60_000;

export function kickReversalSweep(): void {
  const now = Date.now();
  if (inFlight || now - lastKick < KICK_INTERVAL_MS) return;
  lastKick = now;
  inFlight = sweepReversals()
    .catch((err) => console.error("[kora] reversal sweep failed", err))
    .finally(() => {
      inFlight = null;
    });
}
