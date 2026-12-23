import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { rewardStatus } from "@/lib/ads";

export const dynamic = "force-dynamic";

/**
 * Wallet "Watch & earn" state: today's remaining rewarded completions, what the viewer
 * has earned, and whether any rewarded campaign is live with budget left.
 */
export async function GET(req: Request) {
  const me = await getCurrentUser();
  const db = await getDb();
  const now = Date.now();
  const live = await db.get<{ n: number }>(
    `SELECT COUNT(*) as n FROM ad_campaigns
     WHERE format = 'rewarded_video' AND status = 'active'
       AND COALESCE(payment_mode, 'standard') = 'standard'
       AND (starts_at = 0 OR starts_at <= ?) AND (ends_at = 0 OR ends_at >= ?)
       AND (budget_cents - spent_cents - COALESCE(refunded_cents, 0)) >= cpv_cents`,
    now,
    now
  );
  const status = await rewardStatus(me, req);
  return NextResponse.json({ ...status, available: Number(live?.n || 0) > 0 }, {
    headers: { "Cache-Control": "no-store" },
  });
}
