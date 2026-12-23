import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser, logAudit, createNotification } from "@/lib/auth";
import { refundCampaignUnspent, type CampaignFundingRow } from "@/lib/ads";
import { labelFor } from "@/lib/ad-taxonomy";
import { requirePermission } from "@/lib/staff";

export const dynamic = "force-dynamic";

const VALID_STATUSES = ["active", "paused", "ended", "draft", "rejected"];

const DAY_MS = 86_400_000;
type Row = Record<string, unknown>;
const n = (v: unknown) => Number(v || 0);
const pct = (a: number, b: number) => (b > 0 ? (a / b) * 100 : 0);

function ageBand(birthDate: string): string {
  if (!birthDate) return "unknown";
  const d = new Date(birthDate);
  if (Number.isNaN(d.getTime())) return "unknown";
  const now = new Date();
  let age = now.getUTCFullYear() - d.getUTCFullYear();
  const m = now.getUTCMonth() - d.getUTCMonth();
  if (m < 0 || (m === 0 && now.getUTCDate() < d.getUTCDate())) age--;
  if (age < 13) return "<13";
  if (age < 18) return "13-17";
  if (age < 25) return "18-24";
  if (age < 35) return "25-34";
  if (age < 45) return "35-44";
  if (age < 55) return "45-54";
  if (age < 65) return "55-64";
  return "65+";
}

function parseScan(raw: string): Row | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as Row;
  } catch {
    return null;
  }
}

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { user, res: guardRes } = await requirePermission("ads.manage");
  if (guardRes || !user) return guardRes;
  const { id } = await ctx.params;
  const body = await req.json().catch(() => ({}));
  const status = String(body.status || "").trim();
  const reason = String(body.reason || "").trim().slice(0, 280);
  if (!VALID_STATUSES.includes(status)) {
    return NextResponse.json({ error: "status must be one of " + VALID_STATUSES.join(", ") }, { status: 400 });
  }

  const db = await getDb();
  const camp = await db.get<
    CampaignFundingRow & { status: string; advertiser_name: string; payment_mode: string }
  >(
    "SELECT id, budget_cents, spent_cents, refunded_cents, created_by_user_id, status, advertiser_name, COALESCE(payment_mode, 'standard') as payment_mode FROM ad_campaigns WHERE id = ?",
    id
  );
  if (!camp) return NextResponse.json({ error: "Unknown campaign" }, { status: 404 });

  // Refund the unspent escrow whenever a campaign is rejected or ended
  let refunded = 0;
  if (status === "rejected" || status === "ended") {
    refunded = await refundCampaignUnspent(camp);
  }

  await db.run(
    "UPDATE ad_campaigns SET status = ?, rejection_reason = ?, updated_at = ? WHERE id = ?",
    status,
    status === "rejected" ? reason : "",
    Date.now(),
    id
  );
  await logAudit(user.id, "ads.status", "ad_campaign", id, `status -> ${status}${refunded ? `, refunded $${(refunded / 100).toFixed(2)}` : ""}${reason ? `, reason: ${reason}` : ""}`);

  // User-submitted advertiser campaigns notify their owner. Admin house campaigns
  // are managed in the console and should not leak status notices into self-serve ads.
  if (camp.payment_mode === "standard" && camp.created_by_user_id && (status === "active" || status === "rejected" || status === "ended")) {
    const message =
      status === "active"
        ? `Your ad “${camp.advertiser_name}” was approved and is now live on Elsku`
        : status === "rejected"
        ? `Your ad “${camp.advertiser_name}” was rejected${reason ? `: ${reason}` : ""}${refunded > 0 ? `. $${(refunded / 100).toFixed(2)} was returned to your wallet` : ""}`
        : `Your ad “${camp.advertiser_name}” was ended${refunded > 0 ? ` — $${(refunded / 100).toFixed(2)} was returned to your wallet` : ""}`;
    await createNotification({
      userId: camp.created_by_user_id,
      actorId: user.id,
      type: `ad_${status}`,
      entityId: id,
      message,
    });
  }

  return NextResponse.json({ ok: true, refunded_cents: refunded });
}

/**
 * Admin drill-down for one campaign: everything an operator needs to judge a
 * campaign without leaving the console — performance and pacing, the daily series,
 * A/B variants, targeting in force, policy/landing/creative scan artefacts,
 * invoices, placements, and an aggregated (never per-viewer) audience breakdown.
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { user: me, res: guardRes } = await requirePermission("ads.view");
  if (guardRes || !me) return guardRes;
  const { id } = await ctx.params;
  const campaignId = String(id || "").slice(0, 64);
  const db = await getDb();
  const now = Date.now();

  const rawDays = Number(new URL(req.url).searchParams.get("days") || 30);
  const days = Math.max(7, Math.min(90, Number.isFinite(rawDays) ? Math.round(rawDays) : 30));
  const from = now - days * DAY_MS;

  const camp = await db.get<Row>(
    `SELECT c.*, COALESCE(u.username, '') as owner_username, COALESCE(u.kyb_status, '') as owner_kyb_status,
            COALESCE(u.business_name, '') as owner_business
     FROM ad_campaigns c LEFT JOIN users u ON u.id = c.created_by_user_id WHERE c.id = ?`,
    campaignId
  );
  if (!camp) return NextResponse.json({ error: "Campaign not found" }, { status: 404 });

  const day = "strftime('%Y-%m-%d', created_at / 1000, 'unixepoch')";

  // Built programmatically: each sub-select pushes its own bindings in order, so
  // the placeholder count and the argument count can never drift apart (a mismatch
  // is invisible to tsc and only explodes at runtime as a D1 binding error).
  const args: (string | number)[] = [];
  const cnt = (extra: string, table = "ad_impressions", period = false) => {
    args.push(campaignId);
    if (period) args.push(from);
    return `(SELECT COUNT(*) FROM ${table} WHERE campaign_id = ?${period ? " AND created_at >= ?" : ""}${extra})`;
  };
  const sum = (col: string, extra: string, period = false) => {
    args.push(campaignId);
    if (period) args.push(from);
    return `(SELECT COALESCE(SUM(${col}), 0) FROM ad_impressions WHERE campaign_id = ?${period ? " AND created_at >= ?" : ""}${extra})`;
  };
  const distinct = (col: string, period = false) => {
    args.push(campaignId);
    if (period) args.push(from);
    return `(SELECT COUNT(DISTINCT ${col}) FROM ad_impressions WHERE campaign_id = ?${period ? " AND created_at >= ?" : ""})`;
  };

  const totals = await db.get<Row>(
    `SELECT
      ${cnt("")} as serves,
      ${cnt(" AND charged = 1")} as views,
      ${cnt("", "ad_impressions", true)} as serves_period,
      ${cnt(" AND charged = 1", "ad_impressions", true)} as views_period,
      ${distinct("viewer_key")} as reach,
      ${distinct("viewer_key", true)} as reach_period,
      ${sum("cost_cents", " AND charged = 1")} as revenue_cents,
      ${sum("cost_cents", " AND charged = 1", true)} as revenue_period_cents,
      ${sum("creator_share_cents", " AND charged = 1")} as creator_payout_cents,
      ${sum("reward_cents", " AND rewarded = 1")} as reward_payout_cents,
      ${cnt(" AND rewarded = 1")} as rewarded_completions,
      ${cnt("", "ad_clicks")} as clicks,
      ${cnt("", "ad_clicks", true)} as clicks_period,
      ${cnt("", "ad_conversions")} as conversions,
      ${cnt("", "ad_conversions", true)} as conversions_period,
      ${cnt(" AND user_id IS NOT NULL AND user_id != ''")} as signed_in_serves`,
    ...args
  );

  const seriesRows = await db.all<Row>(
    `SELECT ${day} as d,
            COUNT(*) as serves,
            SUM(CASE WHEN charged = 1 THEN 1 ELSE 0 END) as views,
            COALESCE(SUM(CASE WHEN charged = 1 THEN cost_cents ELSE 0 END), 0) as spend
     FROM ad_impressions WHERE campaign_id = ? AND created_at >= ? GROUP BY d ORDER BY d ASC`,
    campaignId,
    from
  );
  const clickRows = await db.all<Row>(
    `SELECT ${day} as d, COUNT(*) as v FROM ad_clicks WHERE campaign_id = ? AND created_at >= ? GROUP BY d`,
    campaignId,
    from
  );
  const convRows = await db.all<Row>(
    `SELECT ${day} as d, COUNT(*) as v FROM ad_conversions WHERE campaign_id = ? AND created_at >= ? GROUP BY d`,
    campaignId,
    from
  );
  const dates: string[] = [];
  for (let i = days - 1; i >= 0; i--) dates.push(new Date(now - i * DAY_MS).toISOString().slice(0, 10));
  const pick = (rows: Row[], key: string) => {
    const m = new Map(rows.map((r) => [String(r.d), n(r[key])]));
    return dates.map((d) => m.get(d) || 0);
  };

  const variants = await db.all<Row>(
    `SELECT cr.id, cr.creative_type, cr.creative_url, cr.headline, cr.cta_text, COALESCE(cr.status, 'active') as status,
            COALESCE(cr.base, 0) as base, COALESCE(cr.duration_ms, 0) as duration_ms, cr.created_at,
            (SELECT COUNT(*) FROM ad_impressions i WHERE i.creative_id = cr.id) AS impressions,
            (SELECT COUNT(*) FROM ad_impressions i WHERE i.creative_id = cr.id AND i.charged = 1) AS views,
            (SELECT COUNT(*) FROM ad_clicks k WHERE k.creative_id = cr.id) AS clicks
     FROM ad_creatives cr WHERE cr.campaign_id = ? ORDER BY cr.created_at ASC, cr.id ASC`,
    campaignId
  );

  const invoices = await db.all<Row>(
    `SELECT id, amount_cents, currency, fx_rate, business_name, tax_id, country, issued_at
     FROM ad_invoices WHERE campaign_id = ? ORDER BY issued_at DESC LIMIT 10`,
    campaignId
  );

  const placements = await db.all<Row>(
    `SELECT i.post_id, COALESCE(u.username, '') as author_username, COUNT(*) as serves,
            SUM(CASE WHEN i.charged = 1 THEN 1 ELSE 0 END) as views
     FROM ad_impressions i
     LEFT JOIN posts p ON p.id = i.post_id
     LEFT JOIN users u ON u.id = p.author_id
     WHERE i.campaign_id = ? AND i.post_id IS NOT NULL AND i.post_id != ''
     GROUP BY i.post_id ORDER BY serves DESC LIMIT 8`,
    campaignId
  );

  // Aggregated audience only — counts per band, never per-viewer rows.
  const genderRows = await db.all<Row>(
    `SELECT COALESCE(NULLIF(u.gender, ''), 'unknown') as g, COUNT(*) as n
     FROM ad_impressions i JOIN users u ON u.id = i.user_id WHERE i.campaign_id = ? GROUP BY g`,
    campaignId
  );
  const birthRows = await db.all<Row>(
    `SELECT COALESCE(NULLIF(u.birth_date, ''), '') as bd, COUNT(*) as n
     FROM ad_impressions i JOIN users u ON u.id = i.user_id WHERE i.campaign_id = ? GROUP BY bd`,
    campaignId
  );
  const ageBands: Record<string, number> = {};
  for (const r of birthRows) {
    const band = ageBand(String(r.bd || ""));
    ageBands[band] = (ageBands[band] || 0) + n(r.n);
  }

  const recent = await db.all<Row>(
    `SELECT i.id, i.created_at, i.charged, i.price_cents, i.cost_cents, i.creator_share_cents, i.creative_id,
            i.rewarded, i.reward_cents, i.post_id, CASE WHEN i.user_id IS NOT NULL AND i.user_id != '' THEN 1 ELSE 0 END as signed_in
     FROM ad_impressions i WHERE i.campaign_id = ? ORDER BY i.created_at DESC LIMIT 12`,
    campaignId
  );

  const audit = await db.all<Row>(
    `SELECT a.action, a.details, a.created_at, COALESCE(u.username, 'system') as actor
     FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id
     WHERE a.target_type = 'ad_campaign' AND a.target_id = ? ORDER BY a.created_at DESC LIMIT 20`,
    campaignId
  );

  const budget = n(camp.budget_cents);
  const spent = n(camp.spent_cents);
  const startsAt = n(camp.starts_at);
  const endsAt = n(camp.ends_at);
  const flightStart = startsAt || n(camp.created_at);
  const flightEnd = endsAt || flightStart + 7 * DAY_MS;
  const flightFrac = flightEnd > flightStart ? Math.min(1, Math.max(0, (now - flightStart) / (flightEnd - flightStart))) : 1;
  const expectedSpend = budget * flightFrac;
  const serves = n(totals?.serves);
  const views = n(totals?.views);
  const clicks = n(totals?.clicks);

  const interests = String(camp.target_interests || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((id) => ({ id, label: labelFor(id) }));

  return NextResponse.json(
    {
      campaign: {
        id: String(camp.id),
        advertiser_name: String(camp.advertiser_name || ""),
        contact: String(camp.contact || ""),
        format: String(camp.format || ""),
        payment_mode: String(camp.payment_mode || "standard"),
        status: String(camp.status || ""),
        headline: String(camp.headline || ""),
        creative_type: String(camp.creative_type || ""),
        creative_url: String(camp.creative_url || ""),
        // Measured from the creative file when it was accepted; 0 when it has no
        // length or predates measurement.
        creative_duration_ms: n(camp.creative_duration_ms),
        brand_logo_url: String(camp.brand_logo_url || ""),
        cta_text: String(camp.cta_text || ""),
        cta_url: String(camp.cta_url || ""),
        post_id: camp.post_id ? String(camp.post_id) : "",
        cpv_cents: n(camp.cpv_cents),
        creator_share_pct: n(camp.creator_share_pct),
        budget_cents: budget,
        spent_cents: spent,
        refunded_cents: n(camp.refunded_cents),
        starts_at: startsAt,
        ends_at: endsAt,
        active_hours: String(camp.active_hours || ""),
        created_at: n(camp.created_at),
        updated_at: n(camp.updated_at),
        rejection_reason: String(camp.rejection_reason || ""),
        owner_username: String(camp.owner_username || ""),
        owner_kyb_status: String(camp.owner_kyb_status || ""),
        owner_business: String(camp.owner_business || ""),
        targeting: {
          locations: String(camp.target_locations || ""),
          gender: String(camp.target_gender || ""),
          age_min: n(camp.target_age_min),
          age_max: n(camp.target_age_max),
          interests,
          segment: String(camp.target_segment || ""),
          audience: String(camp.target_audience || "all"),
        },
        scans: {
          landing: parseScan(String(camp.landing_scan || "")),
          creative: parseScan(String(camp.creative_scan || "")),
        },
      },
      range_days: days,
      metrics: {
        serves,
        views,
        viewability_pct: pct(views, serves),
        uncharged: serves - views,
        reach: n(totals?.reach),
        frequency: n(totals?.reach) > 0 ? serves / n(totals?.reach) : 0,
        clicks,
        ctr_pct: pct(clicks, views),
        conversions: n(totals?.conversions),
        cvr_pct: pct(n(totals?.conversions), clicks),
        revenue_cents: n(totals?.revenue_cents),
        ecpm_cents: serves > 0 ? (n(totals?.revenue_cents) / serves) * 1000 : 0,
        creator_payout_cents: n(totals?.creator_payout_cents),
        rewarded_completions: n(totals?.rewarded_completions),
        reward_payout_cents: n(totals?.reward_payout_cents),
        signed_in_serves: n(totals?.signed_in_serves),
        signed_in_pct: pct(n(totals?.signed_in_serves), serves),
        period: {
          serves: n(totals?.serves_period),
          views: n(totals?.views_period),
          reach: n(totals?.reach_period),
          clicks: n(totals?.clicks_period),
          conversions: n(totals?.conversions_period),
          revenue_cents: n(totals?.revenue_period_cents),
        },
        pacing: {
          budget_cents: budget,
          spent_cents: spent,
          remaining_cents: Math.max(0, budget - spent - n(camp.refunded_cents)),
          refunded_cents: n(camp.refunded_cents),
          flight_progress_pct: flightFrac * 100,
          expected_spend_cents: expectedSpend,
          ahead_of_pace_cents: spent - expectedSpend,
          ahead_of_pace_pct: expectedSpend > 0 ? ((spent - expectedSpend) / expectedSpend) * 100 : 0,
          burn_per_day_cents: flightFrac > 0 ? spent / Math.max(1, (days * flightFrac)) : 0,
        },
      },
      series: {
        dates,
        serves: pick(seriesRows, "serves"),
        views: pick(seriesRows, "views"),
        spend_cents: pick(seriesRows, "spend"),
        clicks: pick(clickRows, "v"),
        conversions: pick(convRows, "v"),
      },
      variants: variants.map((v) => ({
        id: String(v.id),
        creative_type: String(v.creative_type),
        creative_url: String(v.creative_url),
        headline: String(v.headline),
        cta_text: String(v.cta_text),
        status: String(v.status),
        base: n(v.base),
        duration_ms: n(v.duration_ms),
        impressions: n(v.impressions),
        views: n(v.views),
        clicks: n(v.clicks),
        ctr_pct: pct(n(v.clicks), n(v.views)),
      })),
      invoices: invoices.map((v) => ({
        id: String(v.id),
        amount_cents: n(v.amount_cents),
        currency: String(v.currency),
        fx_rate: Number(v.fx_rate || 0),
        business_name: String(v.business_name || ""),
        tax_id: String(v.tax_id || ""),
        country: String(v.country || ""),
        issued_at: n(v.issued_at),
      })),
      placements: placements.map((r) => ({
        post_id: String(r.post_id),
        author_username: String(r.author_username || ""),
        serves: n(r.serves),
        views: n(r.views),
      })),
      audience: {
        gender: genderRows.map((r) => ({ label: String(r.g), serves: n(r.n) })),
        age_bands: Object.entries(ageBands)
          .map(([label, serves]) => ({ label, serves }))
          .sort((a, b) => b.serves - a.serves),
      },
      recent_serves: recent.map((r) => ({
        id: String(r.id),
        created_at: n(r.created_at),
        charged: n(r.charged) === 1,
        price_cents: n(r.price_cents),
        cost_cents: n(r.cost_cents),
        creator_share_cents: n(r.creator_share_cents),
        creative_id: String(r.creative_id || ""),
        rewarded: n(r.rewarded) === 1,
        reward_cents: n(r.reward_cents),
        post_id: r.post_id ? String(r.post_id) : "",
        signed_in: n(r.signed_in) === 1,
      })),
      audit,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
