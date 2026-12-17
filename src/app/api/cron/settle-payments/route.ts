import { NextRequest, NextResponse } from "next/server";
import { sweepPendingPayments } from "@/lib/payments/sweep";
import { settleWithdrawals } from "@/lib/withdrawals";
import { sweepReversals } from "@/lib/payments/reversals";
import { purgeExpiredFlags } from "@/lib/moderation-flags";
import { purgeDetachedMedia } from "@/lib/media-cleanup";
import { refreshReachSnapshots } from "@/lib/feed-reach";

/**
 * Unattended settlement, for when nobody opens the app.
 *
 * The sweeps also run on ordinary requests, which covers the common case without
 * any infrastructure: someone is always using Elsku. But "always" is not a
 * guarantee — a quiet night with a stuck payment would wait for the first visitor.
 * This endpoint closes that gap, and is deliberately the *same* code the request
 * path calls, so there is no second implementation to drift.
 *
 * Guarded by CRON_SECRET rather than left open: it spends provider API calls and
 * it touches money, so it must not be a public button. The workflow in
 * .github/workflows/settle-payments.yml calls it every ten minutes, after
 * refreshing the Workers deployment token that Cloudflare rotates.
 */
export async function POST(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json(
      { error: "CRON_SECRET is not configured, so unattended settlement is disabled" },
      { status: 503 }
    );
  }
  const provided = req.headers.get("authorization") || "";
  const expected = `Bearer ${secret}`;
  // Length-safe compare: a mismatch must not leak the secret's length.
  if (provided.length !== expected.length || !timingSafeEqualStr(provided, expected)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const force = true;
  const [payments, withdrawals, reversals, flags] = await Promise.all([
    sweepPendingPayments({ force }).catch((err) => ({ error: String(err) })),
    settleWithdrawals({ force }).catch((err) => ({ error: String(err) })),
    sweepReversals({ force }).catch((err) => ({ error: String(err) })),
    // A flagged post whose week ran out during a quiet stretch still has to go.
    // The feed sweeps on ordinary traffic, but "someone is always using Elsku"
    // is not a guarantee — and this is the same function, so there is no second
    // implementation of the deadline to drift.
    purgeExpiredFlags({ force }).catch((err) => ({ error: String(err) })),
    // Orphaned uploads older than a day: replaced avatars, expired stories,
    // soft-deleted messages, and anything a deletion path missed. Same posture
    // as the flag purge — the gallery sweeps on ordinary traffic, this is the
    // guarantee for the hours nobody opens theirs.
    purgeDetachedMedia().catch((err) => ({ error: String(err) })),
    // Impression counts behind the feed's ranking. The feed sweeps on ordinary
    // traffic and never waits on it (a missing snapshot reads as zero
    // impressions, which opens the discovery budget rather than closing it), so
    // what this adds is the guarantee that a quiet hour cannot leave the ranking
    // judging engagement rate on stale reach. Calling the sweep directly rather
    // than the kick is deliberate: the kick is throttled per isolate, and an
    // unattended run must not be turned away because a request got there first.
    // Same function either way, so there is no second implementation of the
    // window or the hour guard to drift.
    refreshReachSnapshots().catch((err) => ({ error: String(err) })),
  ]);

  return NextResponse.json({ ok: true, payments, withdrawals, reversals, flags, at: Date.now() });
}

/** Constant-time string compare without importing crypto into the route. */
function timingSafeEqualStr(a: string, b: string): boolean {
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
