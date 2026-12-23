import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { variantsForAdvertiser } from "@/lib/ad-variants";

export const dynamic = "force-dynamic";

export async function GET() {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const db = await getDb();
  const campaigns = await db.all(
    `SELECT c.id, c.advertiser_name, c.format, c.status, c.headline, c.budget_cents, c.spent_cents, c.refunded_cents,
            c.cpv_cents, c.creator_share_pct, c.rejection_reason, c.cta_url, c.created_at, c.post_id,
            (SELECT COUNT(*) FROM ad_impressions i WHERE i.campaign_id = c.id) AS impressions,
            (SELECT COUNT(*) FROM ad_impressions i WHERE i.campaign_id = c.id AND i.charged = 1) AS views,
            (SELECT COUNT(DISTINCT i.viewer_key) FROM ad_impressions i WHERE i.campaign_id = c.id) AS reach,
            (SELECT COUNT(*) FROM ad_clicks k WHERE k.campaign_id = c.id) AS clicks,
            (SELECT COUNT(*) FROM ad_conversions v WHERE v.campaign_id = c.id) AS conversions,
            (SELECT COUNT(*) FROM ad_impressions i WHERE i.campaign_id = c.id AND i.rewarded = 1) AS completions,
            (SELECT COALESCE(SUM(i.reward_cents), 0) FROM ad_impressions i WHERE i.campaign_id = c.id AND i.rewarded = 1) AS rewards_paid_cents,
            (SELECT v.id FROM ad_invoices v WHERE v.campaign_id = c.id ORDER BY v.issued_at DESC LIMIT 1) AS invoice_id
     FROM ad_campaigns c
     WHERE c.created_by_user_id = ?
       AND COALESCE(c.payment_mode, 'standard') = 'standard'
     ORDER BY c.created_at DESC`,
    me.id
  );
  const wallet = await db.get<{ wallet_balance_cents: number }>(
    "SELECT wallet_balance_cents FROM users WHERE id = ?",
    me.id
  );
  const kyb = await db.get<{ kyb_status: string }>("SELECT COALESCE(kyb_status, '') as kyb_status FROM users WHERE id = ?", me.id);
  // A/B creative variants with their own impressions/clicks/CTR per campaign.
  const variantMap = await variantsForAdvertiser(me.id).catch(() => ({} as Record<string, unknown[]>));
  const withVariants = campaigns.map((c) => ({
    ...(c as Record<string, unknown>),
    variants: (variantMap[String((c as Record<string, unknown>).id)] || []).map((v) => {
      const r = v as Record<string, unknown>;
      return {
        id: String(r.id),
        creative_type: String(r.creative_type),
        creative_url: String(r.creative_url),
        headline: String(r.headline),
        cta_text: String(r.cta_text),
        status: String(r.status),
        base: Number(r.base || 0),
        impressions: Number(r.impressions || 0),
        views: Number(r.views || 0),
        clicks: Number(r.clicks || 0),
      };
    }),
  }));

  const lifetime = await db.get<{ s: number }>(
    "SELECT COALESCE(SUM(budget_cents), 0) as s FROM ad_campaigns WHERE created_by_user_id = ? AND COALESCE(payment_mode, 'standard') = 'standard'",
    me.id
  );
  return NextResponse.json({
    campaigns: withVariants,
    wallet_balance_cents: Number(wallet?.wallet_balance_cents || 0),
    kyb_status: String(kyb?.kyb_status || ""),
    lifetime_spend_cents: Number(lifetime?.s || 0),
    kyb_threshold_cents: 200000,
  });
}
