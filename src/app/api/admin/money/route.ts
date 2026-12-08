import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

/**
 * GET /api/admin/money — the money that needs a human.
 *
 * Every one of these rows is a state somebody is waiting in, and until this
 * endpoint existed there was no way to see any of them without a database client:
 *
 *  - **pending withdrawals** — money we debited from a creator and have not confirmed
 *    as paid out. `settleWithdrawals` resolves them on a sweep, but a row that has
 *    been sitting for hours needs a person asking "what happened at Flutterwave".
 *  - **payments held for review** — a successful charge whose amount or currency did
 *    not match what we quoted. The customer paid and the balance did not move. Only
 *    a human can decide whether to credit it or refund it.
 *  - **reversals** — refunds and chargebacks already clawed back, plus charges we
 *    could not check at all (`unknown_refundability`: no provider id, or a key that
 *    cannot read refund history). The second group is the one that matters: on those
 *    charges we do not know whether the money came back.
 *
 * Read-only. The actions live in POST /api/admin/withdrawals/settle,
 * POST /api/admin/payments/settle and POST /api/admin/store-orders/:id/dispute, so
 * looking at this page cannot move anything.
 */

const REVIEW_WINDOW_MS = 30 * 24 * 60 * 60_000;

interface WithdrawalRow {
  id: string;
  tx_ref: string;
  user_id: string;
  username: string | null;
  amount_cents: number;
  status: string;
  created_at: number;
  metadata_json: string | null;
}

interface ChargeRow {
  id: string;
  tx_ref: string;
  user_id: string;
  username: string | null;
  type: string;
  amount_cents: number;
  currency: string;
  status: string;
  flw_tx_id: string | null;
  refund_cents: number;
  reversal_state: string;
  metadata_json: string | null;
  created_at: number;
}

function parseMeta(raw: string | null): Record<string, unknown> {
  try {
    return JSON.parse(raw || "{}") as Record<string, unknown>;
  } catch {
    return {};
  }
}

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (user.role !== "admin") return NextResponse.json({ error: "Admins only" }, { status: 403 });

  const db = await getDb();
  const now = Date.now();

  // ---- Withdrawals we owe an answer on -------------------------------------
  // Every status a withdrawal can be stuck in, not just pending: 'refunded' means we
  // could not pay it and gave the money back (worth seeing in case a creator says
  // they never got it), and 'failed' is a closed row with a reason.
  const withdrawals = await db.all<WithdrawalRow>(
    `SELECT t.id, t.tx_ref, t.user_id, u.username, t.amount_cents, t.status, t.created_at, t.metadata_json
     FROM transactions t LEFT JOIN users u ON u.id = t.user_id
     WHERE t.type = 'withdrawal'
     ORDER BY t.created_at DESC
     LIMIT 50`
  );

  const pendingWithdrawals = withdrawals
    .filter((w) => w.status === "pending_payout")
    .map((w) => {
      const meta = parseMeta(w.metadata_json);
      return {
        id: w.id,
        tx_ref: w.tx_ref,
        user_id: w.user_id,
        username: w.username,
        amount_cents: Number(w.amount_cents),
        created_at: Number(w.created_at),
        age_minutes: Math.floor((now - Number(w.created_at)) / 60_000),
        last_attempt_at: Number(meta.settlement_attempted_at || 0) || null,
        last_note: typeof meta.settlement_note === "string" ? meta.settlement_note : null,
        // The provider may simply not know this reference yet. Saying so is more
        // useful than showing a timestamp and letting the admin guess.
        never_seen_by_provider: !meta.settlement_attempted_at,
      };
    });

  const closedWithdrawals = withdrawals
    .filter((w) => w.status !== "pending_payout")
    .slice(0, 20)
    .map((w) => ({
      id: w.id,
      tx_ref: w.tx_ref,
      username: w.username,
      amount_cents: Number(w.amount_cents),
      status: w.status,
      created_at: Number(w.created_at),
      reason: typeof parseMeta(w.metadata_json).refund_reason === "string"
        ? (parseMeta(w.metadata_json).refund_reason as string)
        : null,
    }));

  // ---- Payments a human has to decide about --------------------------------
  // "Held for review" is not a status of its own: it is a `pending` row that a
  // successful-but-mismatched charge wrote a `review` note onto (see settleCharge).
  const charges = await db.all<ChargeRow>(
    `SELECT t.id, t.tx_ref, t.user_id, u.username, t.type, t.amount_cents, t.currency, t.status,
            t.flw_tx_id, t.refund_cents, t.reversal_state, t.metadata_json, t.created_at
     FROM transactions t LEFT JOIN users u ON u.id = t.user_id
     WHERE t.type IN ('wallet_fund', 'pro_subscription', 'boost', 'tip')
       AND (t.created_at >= ? OR t.reversal_state IN ('partial', 'unknown_refundability'))
     ORDER BY t.created_at DESC
     LIMIT 100`,
    now - REVIEW_WINDOW_MS
  );

  const reviewPayments = charges
    .filter((c) => c.status === "pending" && parseMeta(c.metadata_json).review)
    .map((c) => {
      const review = parseMeta(c.metadata_json).review as Record<string, unknown>;
      return {
        id: c.id,
        tx_ref: c.tx_ref,
        username: c.username,
        type: c.type,
        // What we asked for vs what the provider says arrived. Both, side by side:
        // the decision is a comparison, and the admin should not have to open a
        // second tab to make it.
        expected_cents: Number(c.amount_cents),
        expected_currency: c.currency,
        paid_amount: review.provider_amount ?? null,
        charged_amount: review.provider_charged ?? null,
        paid_currency: review.provider_currency ?? null,
        reason: String(review.reason || "amount_or_currency_mismatch"),
        created_at: Number(c.created_at),
        age_minutes: Math.floor((now - Number(c.created_at)) / 60_000),
        flw_tx_id: c.flw_tx_id,
      };
    });

  // ---- Money that came back out -------------------------------------------
  const reversals = charges
    .filter((c) => Number(c.refund_cents) > 0 || c.reversal_state !== "none")
    .map((c) => ({
      id: c.id,
      tx_ref: c.tx_ref,
      username: c.username,
      type: c.type,
      amount_cents: Number(c.amount_cents),
      refund_cents: Number(c.refund_cents || 0),
      state: c.reversal_state || "none",
      created_at: Number(c.created_at),
      note:
        typeof parseMeta(c.metadata_json).reversal_note === "string"
          ? (parseMeta(c.metadata_json).reversal_note as string)
          : null,
      flw_tx_id: c.flw_tx_id,
    }));

  const unknownRefundability = reversals.filter((r) => r.state === "unknown_refundability");

  // ---- Ad campaigns closed because the money that funded them was refunded ------
  // Their budget was returned to the advertiser (see unfundReversedCampaigns). They
  // belong on this page because the refund that caused it is a reversal, and because
  // a creator who was mid-campaign needs a support answer.
  const unfundedCampaigns = await db.all<{
    id: string;
    advertiser_name: string;
    created_by_user_id: string | null;
    username: string | null;
    budget_cents: number;
    spent_cents: number;
    refunded_cents: number;
    created_at: number;
    updated_at: number;
  }>(
    `SELECT c.id, c.advertiser_name, c.created_by_user_id, u.username, c.budget_cents, c.spent_cents,
            c.refunded_cents, c.created_at, c.updated_at
     FROM ad_campaigns c LEFT JOIN users u ON u.id = c.created_by_user_id
     WHERE c.created_by_user_id IS NOT NULL
       AND c.status = 'ended'
       AND c.refunded_cents > 0
       AND c.updated_at >= ?
     ORDER BY c.updated_at DESC
     LIMIT 20`,
    now - REVIEW_WINDOW_MS
  );

  return NextResponse.json({
    generated_at: now,
    withdrawals: { pending: pendingWithdrawals, recently_closed: closedWithdrawals },
    payments: { held_for_review: reviewPayments },
    ad_campaigns: {
      // Budget returned to an advertiser because their payment was refunded.
      unfunded: unfundedCampaigns.map((c) => ({
        id: c.id,
        advertiser: c.advertiser_name,
        username: c.username,
        budget_cents: Number(c.budget_cents),
        spent_cents: Number(c.spent_cents),
        refunded_cents: Number(c.refunded_cents),
        ended_at: Number(c.updated_at),
      })),
    },
    reversals: {
      rows: reversals.filter((r) => r.state === "partial" || r.state === "full").slice(0, 50),
      // The actionable subset: on these charges we do not know whether money was
      // returned, so nobody can say the books are right until these are cleared.
      unknown_refundability: unknownRefundability,
      unknown_refundability_count: unknownRefundability.length,
    },
    totals: {
      pending_withdrawal_cents: pendingWithdrawals.reduce((sum, w) => sum + w.amount_cents, 0),
      held_for_review_cents: reviewPayments.reduce((sum, p) => sum + p.expected_cents, 0),
      reversed_cents: reversals.reduce((sum, r) => sum + r.refund_cents, 0),
    },
  });
}
