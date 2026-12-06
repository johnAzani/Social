import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET() {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const db = await getDb();
  const campaigns = await db.all(
    `SELECT c.id, c.advertiser_name, c.format, c.status, c.headline, c.budget_ngn, c.spent_ngn, c.refunded_ngn,
            c.cpv_ngn, c.creator_share_pct, c.rejection_reason, c.cta_url, c.created_at, c.post_id,
            (SELECT COUNT(*) FROM ad_impressions i WHERE i.campaign_id = c.id) AS impressions,
            (SELECT COUNT(*) FROM ad_clicks k WHERE k.campaign_id = c.id) AS clicks
     FROM ad_campaigns c
     WHERE c.created_by_user_id = ?
     ORDER BY c.created_at DESC`,
    me.id
  );
  const wallet = await db.get<{ wallet_balance_ngn: number }>(
    "SELECT wallet_balance_ngn FROM users WHERE id = ?",
    me.id
  );
  return NextResponse.json({ campaigns, wallet_balance_ngn: Number(wallet?.wallet_balance_ngn || 0) });
}
