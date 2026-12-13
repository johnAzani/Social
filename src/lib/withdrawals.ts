/**
 * Settling withdrawals — the half of a payout that happens after the request.
 *
 * A withdrawal used to end where most payments begin: the wallet was debited, a
 * row was written as `pending_payout`, and the user was told "we'll process it
 * shortly". Nothing processed it. If Flutterwave's reply was lost — a timeout, a
 * 5xx, a crashed isolate between the debit and the respond — the row said pending
 * forever, the money was gone from the wallet, and no screen or endpoint could
 * ever tell whether the transfer had actually paid out. Silent loss, twice over:
 * once for the creator's balance, once for anyone trying to reconcile the books.
 *
 * The fix has two halves, and this is the second one:
 *
 *  - The request now writes the intent and the debit together (see
 *    /api/wallet/withdraw), so a `pending_payout` row always means "we hold these
 *    cents and owe a transfer", never "something may or may not have happened".
 *  - This module resolves every such row by ASKING FLUTTERWAVE, not by guessing:
 *    `GET /v3/transfers?reference=<our tx_ref>`. If a transfer exists, its state
 *    is the truth (successful → completed, failed → refund). If Flutterwave has
 *    never heard of the reference, nothing was ever sent, so we send it now.
 *
 * Both are idempotent and race-safe: the state check is a guarded UPDATE, so of
 * several concurrent sweeps exactly one gets to change a row, and the refund is
 * guarded the same way. Calling settleWithdrawals() twice, or ten times, moves
 * money at most once per withdrawal.
 *
 * It is driven by requests (see `kickWithdrawalSettlement`), the same way
 * `sweepGroupGames` is: no cron, so it works identically on Workers, on a Node
 * host, and in a test. A pending withdrawal is picked up by the next few
 * requests to the app rather than by a scheduler that has to exist somewhere.
 */
import { getDb } from "./db";
import { flutterwaveApiBase } from "./flutterwave";

/** A row is attempted at most this often, so a sweep never re-hammers Flutterwave. */
const RETRY_AFTER_MS = 60_000;
/**
 * How long a withdrawal may sit without a confirmed payout before we give up and
 * refund. Deliberately generous: refunding something Flutterwave later pays out
 * would be paying twice, which is worse than making the creator wait.
 */
const GIVE_UP_AFTER_MS = 45 * 60_000;
/** One sweep resolves at most this many rows — it runs on a request, not a job. */
const MAX_PER_SWEEP = 5;

interface PendingWithdrawal {
  id: string;
  tx_ref: string;
  user_id: string;
  amount_cents: number;
  status: string;
  created_at: number;
  metadata_json: string | null;
}

/** What Flutterwave says about one of our references. */
type ProviderState =
  | { kind: "paid"; providerId: string | null }
  | { kind: "failed"; reason: string }
  | { kind: "rejected"; reason: string }
  | { kind: "unknown" }
  | { kind: "error"; reason: string };

interface TransferRow {
  id?: number | string;
  status?: string;
  reference?: string;
  complete_message?: string;
}

/**
 * Look a transfer up by our reference.
 *
 * The status endpoint takes a numeric id, and a timed-out POST never returns one,
 * so the list endpoint's `reference` filter is the only way back from our own
 * reference to the provider's answer. That is exactly the case this module
 * exists for, so it is the one it uses.
 */
async function lookupTransfer(
  txRef: string
): Promise<{ ok: true; rows: TransferRow[] } | { ok: false; reason: string }> {
  const key = process.env.FLUTTERWAVE_SECRET_KEY;
  if (!key) return { ok: false, reason: "no secret key configured" };
  try {
    const res = await fetch(
      `${flutterwaveApiBase()}/v3/transfers?reference=${encodeURIComponent(txRef)}`,
      { headers: { Authorization: `Bearer ${key}` }, cache: "no-store", signal: AbortSignal.timeout(8000) }
    );
    const data = (await res.json().catch(() => ({}))) as {
      status?: string;
      message?: string;
      data?: TransferRow[] | TransferRow | null;
    };
    if (!res.ok || data.status !== "success") {
      return { ok: false, reason: data.message || `HTTP ${res.status}` };
    }
    const rows = Array.isArray(data.data) ? data.data : data.data ? [data.data] : [];
    // Only rows for *our* reference count. A provider that ignores the filter and
    // hands back everything must not make us believe a payout happened.
    return { ok: true, rows: rows.filter((r) => String(r.reference || "") === txRef) };
  } catch (err) {
    return { ok: false, reason: String((err as Error)?.message || err) };
  }
}

function interpret(rows: TransferRow[]): ProviderState {
  if (rows.length === 0) return { kind: "unknown" };
  // A reference can only pay out once, but if several rows ever come back the
  // most advanced wins: a success anywhere is a success.
  for (const r of rows) {
    const s = String(r.status || "").toUpperCase();
    if (s === "SUCCESSFUL" || s === "SUCCESS") {
      return { kind: "paid", providerId: r.id != null ? String(r.id) : null };
    }
  }
  for (const r of rows) {
    const s = String(r.status || "").toUpperCase();
    if (s === "FAILED" || s === "REVERSED") {
      return { kind: "failed", reason: r.complete_message || `transfer ${s.toLowerCase()}` };
    }
  }
  // NEW / PENDING / anything else: the provider is still working on it.
  return { kind: "rejected", reason: "transfer pending at Flutterwave" };
}

/** Provider-facing half of a payout: POST /v3/transfers. */
async function sendTransfer(w: PendingWithdrawal): Promise<ProviderState> {
  const key = process.env.FLUTTERWAVE_SECRET_KEY;
  if (!key) return { kind: "error", reason: "no secret key configured" };
  let meta: Record<string, unknown> = {};
  try {
    meta = JSON.parse(w.metadata_json || "{}") as Record<string, unknown>;
  } catch {
    meta = {};
  }
  const transfer = meta.transfer as Record<string, unknown> | undefined;
  if (!transfer || typeof transfer !== "object") {
    return { kind: "failed", reason: "no transfer details were stored" };
  }
  try {
    const res = await fetch(`${flutterwaveApiBase()}/v3/transfers`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      // The reference is the same tx_ref the lookup uses, so a send that times out
      // is found by the next sweep instead of being sent twice.
      body: JSON.stringify({ ...transfer, reference: w.tx_ref }),
      signal: AbortSignal.timeout(10_000),
    });
    const data = (await res.json().catch(() => ({}))) as { status?: string; message?: string; data?: TransferRow };
    if (!res.ok || data.status !== "success") {
      // The provider's answer is not final: a timeout means "maybe". Treat a
      // non-success as unknown so the next sweep looks the reference up instead
      // of refunding a transfer that may have gone through.
      return { kind: "unknown" };
    }
    return interpret([{ ...(data.data || {}), reference: w.tx_ref }]);
  } catch {
    return { kind: "unknown" };
  }
}

export interface SettlementResult {
  settled: number;
  refunded: number;
  sent: number;
  errors: number;
}

/**
 * Resolve pending withdrawals. Safe to call at any time from anywhere; returns
 * counts so a caller (or a test) can see what happened.
 */
export async function settleWithdrawals(
  options: { force?: boolean; ids?: string[] } = {}
): Promise<SettlementResult> {
  const result: SettlementResult = { settled: 0, refunded: 0, sent: 0, errors: 0 };
  const db = await getDb();
  const now = Date.now();

  // `ids` is for a caller that just created one row and needs its answer now; the
  // bare call is the sweep. Both go through exactly the same per-row logic, so
  // there is no second, divergent code path to get wrong.
  const pending = options.ids?.length
    ? await db.all<PendingWithdrawal>(
        `SELECT id, tx_ref, user_id, amount_cents, status, created_at, metadata_json
         FROM transactions
         WHERE type = 'withdrawal' AND status = 'pending_payout'
           AND id IN (${options.ids.map(() => "?").join(",")})`,
        ...options.ids
      )
    : await db.all<PendingWithdrawal>(
        `SELECT id, tx_ref, user_id, amount_cents, status, created_at, metadata_json
         FROM transactions
         WHERE type = 'withdrawal' AND status = 'pending_payout'
         ORDER BY created_at ASC
         LIMIT ?`,
        MAX_PER_SWEEP
      );
  if (pending.length === 0) return result;

  for (const w of pending) {
    // Throttle: a sweep runs on ordinary requests, so it must not retry a row on
    // every page load. `force` is for tests and for the admin endpoint.
    const metaRaw = (() => {
      try {
        return JSON.parse(w.metadata_json || "{}") as Record<string, unknown>;
      } catch {
        return {} as Record<string, unknown>;
      }
    })();
    const lastAttempt = Number(metaRaw.settlement_attempted_at || 0);
    if (!options.force && lastAttempt && now - lastAttempt < RETRY_AFTER_MS) continue;

    const lookup = await lookupTransfer(w.tx_ref);
    let state: ProviderState;
    if (!lookup.ok) {
      // Could not ask. Never guess with money: leave the row pending, note the
      // attempt, and try again later.
      state = { kind: "error", reason: lookup.reason };
    } else if (lookup.rows.length > 0) {
      state = interpret(lookup.rows);
    } else if (now - Number(w.created_at) > GIVE_UP_AFTER_MS) {
      // Flutterwave has never seen this reference AND the row is past the grace
      // period. Do not send it now: a transfer of this age is far more likely to
      // be a stale row than a request someone is still waiting on, and money must
      // never be pushed out to settle old paperwork. Close it out instead.
      await refundAndClose(w, `no transfer was ever created (waited ${Math.round(GIVE_UP_AFTER_MS / 60000)} minutes)`, now);
      result.refunded += 1;
      continue;
    } else {
      // Recent, and Flutterwave has never seen the reference: the send genuinely
      // did not happen, so send it. This is the case a lost POST leaves behind.
      state = await sendTransfer(w);
      if (state.kind === "paid" || state.kind === "rejected") result.sent += 1;
    }

    if (state.kind === "paid") {
      // Claim the state change first: of several concurrent sweeps, only the one
      // that flips pending→completed gets to act on it.
      const claimed = await db.batch([
        {
          sql: `UPDATE transactions SET status = 'completed'
                WHERE id = ? AND status = 'pending_payout'`,
          params: [w.id],
        },
      ]);
      if (Number(claimed[0]?.changes || 0) < 1) continue;
      result.settled += 1;
      await notify(
        w.user_id,
        `Your withdrawal of $${(w.amount_cents / 100).toFixed(2)} was paid out by Flutterwave.`,
        `withdraw_settled:${w.id}`
      );
      continue;
    }

    if (state.kind === "failed") {
      await refundAndClose(w, state.reason, now);
      result.refunded += 1;
      continue;
    }

    if (state.kind === "rejected") {
      // Provider is still working. Note the attempt and leave it alone.
      await db.run(
        `UPDATE transactions SET metadata_json = ? WHERE id = ? AND status = 'pending_payout'`,
        JSON.stringify({ ...metaRaw, settlement_attempted_at: now, settlement_note: state.reason }),
        w.id
      );
      continue;
    }

    // error / unknown: either we could not ask, or we could not confirm a send.
    // Only after the grace period do we stop waiting and give the money back.
    if (now - Number(w.created_at) > GIVE_UP_AFTER_MS) {
      await refundAndClose(w, `no confirmed payout after ${Math.round(GIVE_UP_AFTER_MS / 60000)} minutes`, now);
      result.refunded += 1;
    } else {
      await db.run(
        `UPDATE transactions SET metadata_json = ? WHERE id = ? AND status = 'pending_payout'`,
        JSON.stringify({
          ...metaRaw,
          settlement_attempted_at: now,
          settlement_note: state.kind === "error" ? state.reason : "not visible at Flutterwave yet",
        }),
        w.id
      );
      result.errors += 1;
    }
  }

  return result;
}

/**
 * Give the money back and close the row — once.
 *
 * The refund is conditional on the status flip, in one batch, so it cannot run
 * twice. That matters more than it looks: a double refund is money created from
 * nothing, and this is the function that runs when things are already going wrong.
 */
async function refundAndClose(w: PendingWithdrawal, reason: string, now: number): Promise<void> {
  const db = await getDb();
  let meta: Record<string, unknown> = {};
  try {
    meta = JSON.parse(w.metadata_json || "{}") as Record<string, unknown>;
  } catch {
    meta = {};
  }
  const changes = await db.batch([
    {
      sql: `UPDATE transactions SET status = 'refunded' WHERE id = ? AND status = 'pending_payout'`,
      params: [w.id],
    },
    {
      sql: `UPDATE users SET wallet_balance_cents = wallet_balance_cents + ?, updated_at = ?
            WHERE id = ? AND EXISTS (SELECT 1 FROM transactions WHERE id = ? AND status = 'refunded')`,
      params: [w.amount_cents, now, w.user_id, w.id],
    },
    {
      sql: `INSERT INTO notifications (id, user_id, actor_id, type, entity_id, message, created_at)
            SELECT ?, ?, NULL, 'system', ?, ?, ?
            WHERE EXISTS (SELECT 1 FROM transactions WHERE id = ? AND status = 'refunded')`,
      params: [
        `ntf_${Math.random().toString(36).slice(2)}${now.toString(36)}`,
        w.user_id,
        w.id,
        `Your withdrawal of $${(w.amount_cents / 100).toFixed(2)} could not be paid out (${reason}). The money is back in your wallet.`,
        now,
        w.id,
      ],
    },
    {
      sql: `UPDATE transactions SET metadata_json = ? WHERE id = ? AND status = 'refunded'`,
      params: [JSON.stringify({ ...meta, refunded: true, refund_reason: reason }), w.id],
    },
  ]);
  if (Number(changes[0]?.changes || 0) < 1) {
    // Someone else already closed this row; their refund stands, ours must not.
    return;
  }
  console.warn(`[elsku] withdrawal ${w.id} refunded: ${reason}`);
}

/**
 * Record a withdrawal / settlement notice.
 *
 * `payout` is a money event, so it goes through `createNotification` — which owns the
 * preference check and the push — instead of inserting a row and staying silent. The
 * private copy this replaces wrote the row and never pushed, so "your payout landed"
 * reached nobody.
 */
async function notify(userId: string, message: string, key: string): Promise<void> {
  try {
    const { createNotification } = await import("./auth");
    await createNotification({ userId, type: "system", entityId: key, message });
  } catch (err) {
    // A missing notification never justifies failing a settlement.
    console.error("[elsku] withdrawal notification failed (non-fatal)", err);
  }
}

/**
 * Fire-and-forget sweep for ordinary request paths.
 *
 * Same posture as `sweepGroupGames`: never awaited by the handler, never allowed
 * to fail a request, and cheap when there is nothing to do (one indexed query per
 * app-wide window). The window is process-wide rather than per-isolate-perfect —
 * several isolates may sweep at once, which is fine because every step is guarded.
 */
let lastKick = 0;
let inFlight: Promise<unknown> | null = null;
const KICK_INTERVAL_MS = 30_000;

export function kickWithdrawalSettlement(): void {
  const now = Date.now();
  if (inFlight || now - lastKick < KICK_INTERVAL_MS) return;
  lastKick = now;
  inFlight = settleWithdrawals()
    .catch((err) => console.error("[elsku] withdrawal settlement sweep failed", err))
    .finally(() => {
      inFlight = null;
    });
}
