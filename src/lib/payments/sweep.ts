/**
 * Reconciliation: the layer that works when nothing else did.
 *
 * Every other way of noticing a payment depends on something happening *to* us:
 * the customer's browser coming back, or Flutterwave's servers reaching our URL.
 * Both fail routinely — a closed tab, a dead phone, a webhook URL nobody
 * configured, retries that gave up after 90 minutes. When they do, the money is
 * with Flutterwave and the row sits `pending` forever unless someone goes looking.
 *
 * This goes looking. For every Flutterwave charge still pending, it asks
 * `verify_by_reference` about the reference we minted before the customer ever
 * left, and hands the answer to the same settleCharge() the other two sources use.
 * It is a pull: no inbound request, no dashboard setting, no cooperation from
 * anyone. Run it often enough and a paid charge cannot stay uncredited — the worst
 * case is that it gets credited later than it should, not that it is lost.
 *
 * Two clocks, deliberately different:
 *  - UNDERPAYMENT_GRACE_MS — how long a payment can be "pending" at Flutterwave
 *    before we stop believing it will complete. Only then is a row closed as
 *    failed, and only when Flutterwave itself reports a non-success state or no
 *    charge at all. Never on silence.
 *  - ATTEMPT_INTERVAL_MS — how often one row is re-asked, so a sweep on every page
 *    load is not also a request amplifier against the provider.
 */
import { getDb } from "../db";
import { settleCharge } from "./settle";

const ATTEMPT_INTERVAL_MS = 90_000;
const UNDERPAYMENT_GRACE_MS = 20 * 60_000;
const MAX_PER_SWEEP = 4;
const GIVE_UP_AFTER_MS = 24 * 60 * 60_000;

/** The charge types this app creates through Flutterwave checkout. */
const FLUTTERWAVE_CHARGE_TYPES = ["wallet_fund", "pro_subscription", "boost", "tip"];

export interface SweepResult {
  checked: number;
  credited: number;
  failed: number;
  mismatched: number;
  unknown: number;
  skipped: number;
}

export async function sweepPendingPayments(options: { force?: boolean; limit?: number } = {}): Promise<SweepResult> {
  const result: SweepResult = { checked: 0, credited: 0, failed: 0, mismatched: 0, unknown: 0, skipped: 0 };
  if (!process.env.FLUTTERWAVE_SECRET_KEY) return result;

  const db = await getDb();
  const now = Date.now();
  const limit = options.limit ?? MAX_PER_SWEEP;

  const pending = await db.all<{
    id: string;
    tx_ref: string;
    status: string;
    metadata_json: string | null;
    created_at: number;
  }>(
    `SELECT id, tx_ref, status, metadata_json, created_at
     FROM transactions
     WHERE type IN (${FLUTTERWAVE_CHARGE_TYPES.map(() => "?").join(",")})
       AND status = 'pending'
     ORDER BY created_at ASC
     LIMIT ?`,
    ...FLUTTERWAVE_CHARGE_TYPES,
    // Ask a few more than we will act on: some are throttled or too new.
    limit * 3
  );

  for (const row of pending) {
    if (result.checked >= limit) break;

    let meta: Record<string, unknown> = {};
    try {
      meta = JSON.parse(row.metadata_json || "{}") as Record<string, unknown>;
    } catch {
      meta = {};
    }

    // Too new to be worth asking about: checkouts take the customer a minute.
    if (!options.force && now - Number(row.created_at) < 60_000) {
      result.skipped += 1;
      continue;
    }
    // Recently attempted: do not re-ask on every sweep.
    const lastAttempt = Number(meta.sweep_attempted_at || 0);
    if (!options.force && lastAttempt && now - lastAttempt < ATTEMPT_INTERVAL_MS) {
      result.skipped += 1;
      continue;
    }

    result.checked += 1;
    const settled = await settleCharge(row.tx_ref, {});
    if (settled.outcome === "credited") result.credited += 1;
    else if (settled.outcome === "failed") result.failed += 1;
    else if (settled.outcome === "mismatch") result.mismatched += 1;
    else result.unknown += 1;

    // Record the attempt so the throttle holds, and keep any review note that
    // settleCharge may have written.
    const current = await db.get<{ metadata_json: string | null; status: string }>(
      "SELECT metadata_json, status FROM transactions WHERE id = ?",
      row.id
    );
    let currentMeta: Record<string, unknown> = {};
    try {
      currentMeta = JSON.parse(current?.metadata_json || "{}") as Record<string, unknown>;
    } catch {
      currentMeta = {};
    }

    if (current?.status === "pending") {
      // Still pending after asking. If the provider has never produced a charge
      // and the checkout is old, stop carrying it as if it might still pay.
      const gaveUp = settled.outcome === "unknown" && now - Number(row.created_at) > GIVE_UP_AFTER_MS;
      await db.run(
        "UPDATE transactions SET status = ?, metadata_json = ? WHERE id = ? AND status = 'pending'",
        gaveUp ? "failed" : "pending",
        JSON.stringify({
          ...currentMeta,
          sweep_attempted_at: now,
          sweep_note: settled.reason || settled.outcome,
          ...(gaveUp ? { closed_reason: "no successful charge at Flutterwave after 24h" } : {}),
        }),
        row.id
      );
      if (gaveUp) result.failed += 1;
    } else {
      await db.run(
        "UPDATE transactions SET metadata_json = ? WHERE id = ?",
        JSON.stringify({ ...currentMeta, sweep_attempted_at: now }),
        row.id
      );
    }
  }

  return result;
}

/**
 * Fire-and-forget sweep for ordinary request paths.
 *
 * Same posture as the withdrawal settlement and the group-game sweeps: never
 * awaited by a handler, never able to fail a request, and a process-wide window so
 * a busy app does not hammer Flutterwave. Several isolates sweeping at once is
 * harmless — every step is guarded by the claim in settleCharge.
 */
let lastKick = 0;
let inFlight: Promise<unknown> | null = null;
const KICK_INTERVAL_MS = 60_000;

export function kickPaymentSweep(): void {
  const now = Date.now();
  if (inFlight || now - lastKick < KICK_INTERVAL_MS) return;
  lastKick = now;
  inFlight = sweepPendingPayments()
    .catch((err) => console.error("[elsku] payment sweep failed", err))
    .finally(() => {
      inFlight = null;
    });
}
