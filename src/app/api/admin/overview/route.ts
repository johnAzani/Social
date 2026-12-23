import { NextResponse } from "next/server";
import { getCloudflareBindings, getDb } from "@/lib/db";
import {
  AD_CONSENT_VERSION,
  FREQ_CAP_PER_DAY,
  MIN_CPV_CENTS,
  MIN_USER_BUDGET_CENTS,
  REWARD_CAP_PER_DAY,
  REWARD_SHARE_PCT,
  VIEW_BEACON_WINDOW_MS,
} from "@/lib/ads";
import { MAX_VARIANTS, PROMOTE_MIN_IMPRESSIONS, VARIANT_EXPLORE_RATE } from "@/lib/ad-variants";
import { MAX_AD_AUDIO_SECONDS, MAX_AD_VIDEO_SECONDS } from "@/lib/ad-policy";
import { isTelegramConfigured } from "@/lib/telegram";
import { requirePermission } from "@/lib/staff";

export const dynamic = "force-dynamic";

const DAY_MS = 86_400_000;
/** Anything a human must act on ages into "critical" after this many hours. */
const SLA_WARN_HOURS = 24;
const SLA_CRITICAL_HOURS = 72;

type Row = Record<string, unknown>;
const n = (v: unknown) => Number(v || 0);

function bucketDates(days: number, now: number): string[] {
  const out: string[] = [];
  for (let i = days - 1; i >= 0; i--) {
    out.push(new Date(now - i * DAY_MS).toISOString().slice(0, 10));
  }
  return out;
}

/** Turn `SELECT strftime(...) as d, ... GROUP BY d` rows into a zero-filled series. */
function seriesOf(rows: Row[], dates: string[], valueKey: string): number[] {
  const map = new Map(rows.map((r) => [String(r.d), n(r[valueKey])]));
  return dates.map((d) => map.get(d) || 0);
}

/**
 * Admin console overview: one aggregated pull for the ops dashboard — KPIs with a
 * period-over-period delta, daily time series, retention, money, ad operations,
 * trust & safety SLAs, platform health and the audit trail.
 *
 * Everything here is derived from tables that already exist; no new writes, no
 * sampling. Admin-only, and deliberately cached client-side rather than in the
 * edge cache so numbers are never stale-shared between admins.
 */
export async function GET(req: Request) {
  const { user: user, res: guardRes } = await requirePermission("overview.view");
  if (guardRes || !user) return guardRes;

  const rawDays = Number(new URL(req.url).searchParams.get("days") || 30);
  const days = Math.max(7, Math.min(90, Number.isFinite(rawDays) ? Math.round(rawDays) : 30));
  const now = Date.now();
  const from = now - days * DAY_MS;
  const prevFrom = from - days * DAY_MS;
  const dates = bucketDates(days, now);
  const day = "strftime('%Y-%m-%d', created_at / 1000, 'unixepoch')";

  const db = await getDb();

  /* ---------- people ---------- */
  const usersTotal = n((await db.get<{ c: number }>("SELECT COUNT(*) as c FROM users"))?.c);
  const usersNew = n((await db.get<{ c: number }>("SELECT COUNT(*) as c FROM users WHERE created_at >= ?", from))?.c);
  const usersNewPrev = n(
    (await db.get<{ c: number }>("SELECT COUNT(*) as c FROM users WHERE created_at >= ? AND created_at < ?", prevFrom, from))?.c
  );
  const active = await db.get<{ dau: number; wau: number; mau: number }>(
    `SELECT
       SUM(CASE WHEN COALESCE(last_seen_at, 0) >= ? THEN 1 ELSE 0 END) as dau,
       SUM(CASE WHEN COALESCE(last_seen_at, 0) >= ? THEN 1 ELSE 0 END) as wau,
       SUM(CASE WHEN COALESCE(last_seen_at, 0) >= ? THEN 1 ELSE 0 END) as mau
     FROM users WHERE is_suspended = 0`,
    now - DAY_MS,
    now - 7 * DAY_MS,
    now - 30 * DAY_MS
  );
  // Retention: of the accounts created on a day far enough back to have had the
  // chance to return, how many were seen again after that window?
  const ret = await db.get<{ d1_pool: number; d1_back: number; d7_pool: number; d7_back: number }>(
    `SELECT
       SUM(CASE WHEN created_at >= ? AND created_at < ? THEN 1 ELSE 0 END) as d1_pool,
       SUM(CASE WHEN created_at >= ? AND created_at < ? AND COALESCE(last_seen_at, 0) >= created_at + ? THEN 1 ELSE 0 END) as d1_back,
       SUM(CASE WHEN created_at >= ? AND created_at < ? THEN 1 ELSE 0 END) as d7_pool,
       SUM(CASE WHEN created_at >= ? AND created_at < ? AND COALESCE(last_seen_at, 0) >= created_at + ? THEN 1 ELSE 0 END) as d7_back
     FROM users`,
    now - 2 * DAY_MS, now - DAY_MS,
    now - 2 * DAY_MS, now - DAY_MS, DAY_MS,
    now - 8 * DAY_MS, now - 7 * DAY_MS,
    now - 8 * DAY_MS, now - 7 * DAY_MS, 7 * DAY_MS
  );
  const suspended = n((await db.get<{ c: number }>("SELECT COUNT(*) as c FROM users WHERE is_suspended = 1"))?.c);
  const verified = n((await db.get<{ c: number }>("SELECT COUNT(*) as c FROM users WHERE is_verified = 1"))?.c);
  const proActive = n(
    (await db.get<{ c: number }>("SELECT COUNT(*) as c FROM users WHERE COALESCE(pro_until, 0) > ?", now))?.c
  );
  const consented = n(
    (await db.get<{ c: number }>("SELECT COUNT(*) as c FROM users WHERE COALESCE(ad_consent_at, 0) > 0"))?.c
  );

  /* ---------- content & engagement ---------- */
  const content = await db.get<Row>(
    `SELECT
      (SELECT COUNT(*) FROM posts WHERE created_at >= ?) as posts,
      (SELECT COUNT(*) FROM posts WHERE created_at >= ? AND created_at < ?) as posts_prev,
      (SELECT COUNT(*) FROM comments WHERE created_at >= ?) as comments,
      (SELECT COUNT(*) FROM likes WHERE created_at >= ?) as likes,
      (SELECT COUNT(*) FROM messages WHERE created_at >= ?) as messages,
      (SELECT COUNT(*) FROM stories WHERE created_at >= ?) as stories,
      (SELECT COUNT(*) FROM story_views WHERE viewed_at >= ?) as story_views,
      (SELECT COUNT(*) FROM posts) as posts_total,
      (SELECT COUNT(*) FROM communities) as communities`,
    // posts, posts_prev (2), comments, likes, messages, stories, story_views
    from, prevFrom, from, from, from, from, from, from
  );

  /* ---------- money ---------- */
  const txPeriod = await db.all<Row>(
    `SELECT type, COUNT(*) as n, COALESCE(SUM(amount_cents), 0) as amount,
            COALESCE(SUM(platform_fee_cents), 0) as fee, COALESCE(SUM(creator_earning_cents), 0) as earned
     FROM transactions WHERE created_at >= ? AND status = 'completed' GROUP BY type`,
    from
  );
  const txPrev = await db.all<Row>(
    `SELECT type, COUNT(*) as n, COALESCE(SUM(amount_cents), 0) as amount
     FROM transactions WHERE created_at >= ? AND created_at < ? AND status = 'completed' GROUP BY type`,
    prevFrom,
    from
  );
  const sumType = (rows: Row[], types: string[], key = "amount") =>
    rows.filter((r) => types.includes(String(r.type))).reduce((acc, r) => acc + n(r[key]), 0);
  const inflowTypes = ["wallet_fund", "pro_subscription", "boost", "ad_spend", "store_purchase"];
  const grossIn = sumType(txPeriod, inflowTypes);
  const grossInPrev = sumType(txPrev, inflowTypes);
  const platformFee = sumType(txPeriod, inflowTypes.concat(["tip", "store_purchase"]), "fee");
  const creatorPaid = sumType(txPeriod, ["ad_revenue", "tip", "store_purchase"], "earned");
  const rewardsPaid = sumType(txPeriod, ["ad_reward"], "earned");
  const refunds = sumType(txPeriod, ["ad_refund", "refund"]);
  const pendingWithdrawals = await db.get<{ c: number; cents: number; oldest: number }>(
    `SELECT COUNT(*) as c, COALESCE(SUM(amount_cents), 0) as cents, COALESCE(MIN(created_at), 0) as oldest
     FROM transactions WHERE type = 'withdrawal' AND status = 'pending_payout'`
  );
  const heldForReview = await db.get<{ c: number; cents: number; oldest: number }>(
    `SELECT COUNT(*) as c, COALESCE(SUM(amount_cents), 0) as cents, COALESCE(MIN(created_at), 0) as oldest
     FROM transactions WHERE status = 'pending' AND type IN ('wallet_fund', 'pro_subscription', 'boost', 'tip')`
  );

  /* ---------- ads operations ---------- */
  const adStats = await db.get<Row>(
    `SELECT
      (SELECT COUNT(*) FROM ad_campaigns WHERE status = 'active') as live,
      (SELECT COUNT(*) FROM ad_campaigns WHERE status = 'pending') as pending_review,
      (SELECT COUNT(*) FROM ad_campaigns WHERE status = 'rejected' AND updated_at >= ?) as rejected_period,
      (SELECT COUNT(*) FROM ad_campaigns WHERE created_at >= ?) as created_period,
      (SELECT COALESCE(SUM(MAX(0, budget_cents - spent_cents - COALESCE(refunded_cents, 0))), 0)
       FROM ad_campaigns WHERE status = 'active' AND COALESCE(payment_mode, 'standard') != 'free') as escrow_held,
      (SELECT COALESCE(SUM(spent_cents), 0) FROM ad_campaigns WHERE COALESCE(payment_mode, 'standard') != 'free') as spent_lifetime,
      (SELECT COUNT(*) FROM ad_impressions WHERE created_at >= ?) as serves,
      (SELECT COUNT(*) FROM ad_impressions WHERE created_at >= ? AND charged = 1) as views,
      (SELECT COUNT(DISTINCT viewer_key) FROM ad_impressions WHERE created_at >= ?) as reach,
      (SELECT COALESCE(SUM(i.cost_cents), 0) FROM ad_impressions i
       JOIN ad_campaigns c ON c.id = i.campaign_id
       WHERE i.created_at >= ? AND i.charged = 1 AND COALESCE(c.payment_mode, 'standard') != 'free') as revenue,
      (SELECT COUNT(*) FROM ad_impressions WHERE created_at >= ? AND charged = 0) as uncharged,
      (SELECT COUNT(*) FROM ad_clicks WHERE created_at >= ?) as clicks,
      (SELECT COUNT(*) FROM ad_conversions WHERE created_at >= ?) as conversions,
      (SELECT COUNT(*) FROM ad_impressions WHERE created_at >= ? AND rewarded = 1) as rewarded_completions,
      (SELECT COALESCE(SUM(reward_cents), 0) FROM ad_impressions WHERE created_at >= ? AND rewarded = 1) as rewards_cents,
      (SELECT COUNT(*) FROM ad_creatives) as variants,
      (SELECT COUNT(*) FROM ad_creatives WHERE status = 'winner') as winners,
      (SELECT COUNT(*) FROM ad_invoices WHERE issued_at >= ?) as invoices,
      (SELECT COALESCE(SUM(amount_cents), 0) FROM ad_invoices WHERE issued_at >= ?) as invoiced_cents`,
    // rejected, created, serves, views, reach, revenue, uncharged, clicks, conversions,
    // rewarded completions, reward cents, invoices, invoiced cents
    from, from, from, from, from, from, from, from, from, from, from, from, from
  );
  const adStatsPrev = await db.get<Row>(
    `SELECT (SELECT COUNT(*) FROM ad_impressions WHERE created_at >= ? AND created_at < ?) as serves,
            (SELECT COUNT(*) FROM ad_impressions WHERE created_at >= ? AND created_at < ? AND charged = 1) as views,
            (SELECT COALESCE(SUM(i.cost_cents), 0) FROM ad_impressions i
             JOIN ad_campaigns c ON c.id = i.campaign_id
             WHERE i.created_at >= ? AND i.created_at < ? AND i.charged = 1
               AND COALESCE(c.payment_mode, 'standard') != 'free') as revenue`,
    prevFrom, from, prevFrom, from, prevFrom, from
  );
  const kybPending = await db.get<{ c: number; oldest: number }>(
    `SELECT COUNT(*) as c, COALESCE(MIN(kyb_submitted_at), 0) as oldest FROM users WHERE COALESCE(kyb_status, '') = 'pending'`
  );

  /* ---------- trust & safety ---------- */
  const safety = await db.get<Row>(
    `SELECT
      (SELECT COUNT(*) FROM reports WHERE status = 'open') as open_reports,
      (SELECT COALESCE(MIN(created_at), 0) FROM reports WHERE status = 'open') as oldest_report,
      (SELECT COUNT(*) FROM reports WHERE created_at >= ?) as new_reports,
      (SELECT COUNT(*) FROM reports WHERE status != 'open') as resolved_total,
      (SELECT COUNT(*) FROM error_events WHERE status = 'open') as open_errors,
      (SELECT COALESCE(SUM(hits), 0) FROM error_events WHERE last_seen_at >= ?) as error_hits_24h,
      (SELECT COUNT(*) FROM error_events WHERE created_at >= ?) as new_errors,
      (SELECT COALESCE(MIN(created_at), 0) FROM error_events WHERE status = 'open') as oldest_error,
      (SELECT COUNT(*) FROM blocked_users) as blocks,
      (SELECT COUNT(*) FROM notifications WHERE created_at >= ?) as notifications`,
    from,
    now - DAY_MS,
    from,
    from
  );

  /* ---------- time series ---------- */
  const [signupsRows, activeRows, postsRows, revenueRows, adViewRows, reportRows, errorRows] = await Promise.all([
    db.all<Row>(`SELECT ${day} as d, COUNT(*) as v FROM users WHERE created_at >= ? GROUP BY d`, from),
    db.all<Row>(`SELECT ${day} as d, COUNT(DISTINCT user_id) as v FROM analytics_events WHERE event = 'app_open' AND created_at >= ? GROUP BY d`, from),
    db.all<Row>(`SELECT ${day} as d, COUNT(*) as v FROM posts WHERE created_at >= ? GROUP BY d`, from),
    db.all<Row>(`SELECT ${day} as d, COALESCE(SUM(amount_cents), 0) as v FROM transactions WHERE status = 'completed' AND type IN ('wallet_fund','pro_subscription','boost','ad_spend','store_purchase') AND created_at >= ? GROUP BY d`, from),
    db.all<Row>(`SELECT ${day} as d, COUNT(*) as v FROM ad_impressions WHERE charged = 1 AND created_at >= ? GROUP BY d`, from),
    db.all<Row>(`SELECT ${day} as d, COUNT(*) as v FROM reports WHERE created_at >= ? GROUP BY d`, from),
    // Count events, not collapsed hits, so the chart matches the "new errors" KPI.
    db.all<Row>(`SELECT ${day} as d, COUNT(*) as v FROM error_events WHERE created_at >= ? GROUP BY d`, from),
  ]);

  /* ---------- top lists ---------- */
  const topErrors = await db.all<Row>(
    `SELECT id, source, message, path, hits, status, last_seen_at FROM error_events
     ORDER BY (CASE WHEN status = 'open' THEN 0 ELSE 1 END), last_seen_at DESC LIMIT 8`
  );
  const topCreators = await db.all<Row>(
    `SELECT u.username, u.display_name, COALESCE(SUM(t.creator_earning_cents), 0) as earned, COUNT(*) as payouts
     FROM transactions t JOIN users u ON u.id = t.recipient_id
     WHERE t.status = 'completed' AND t.creator_earning_cents > 0 AND t.created_at >= ?
     GROUP BY t.recipient_id ORDER BY earned DESC LIMIT 8`,
    from
  );
  const topCampaigns = await db.all<Row>(
    `SELECT c.id, c.advertiser_name, c.format, c.status, c.budget_cents, c.spent_cents,
            (SELECT COUNT(*) FROM ad_impressions i WHERE i.campaign_id = c.id AND i.charged = 1) as views,
            (SELECT COUNT(*) FROM ad_clicks k WHERE k.campaign_id = c.id) as clicks
     FROM ad_campaigns c ORDER BY (CASE WHEN c.status = 'active' THEN 0 ELSE 1 END), c.spent_cents DESC LIMIT 8`
  );
  const countries = await db.all<Row>(
    `SELECT COALESCE(NULLIF(country_code, ''), '—') as code, COUNT(*) as users
     FROM users GROUP BY code ORDER BY users DESC LIMIT 8`
  );
  // ── telemetry mix (user_telemetry: one row per user) ───────────────────
  // Geography goes one level deeper than the country list above (region and
  // city from the edge headers), and the device mix answers "what are people
  // holding". Communities join the same panel because "where are my users"
  // is also "which rooms are they in".
  const regions = await db.all<Row>(
    `SELECT COALESCE(NULLIF(region, ''), '—') as label, COUNT(*) as users
     FROM user_telemetry GROUP BY label ORDER BY users DESC LIMIT 8`
  );
  const cities = await db.all<Row>(
    `SELECT COALESCE(NULLIF(city, ''), '—') as label, COUNT(*) as users
     FROM user_telemetry GROUP BY label ORDER BY users DESC LIMIT 8`
  );
  const devices = await db.all<Row>(
    `SELECT COALESCE(NULLIF(platform, ''), 'unknown') as label, COUNT(*) as users
     FROM user_telemetry GROUP BY label ORDER BY users DESC LIMIT 8`
  );
  const browsers = await db.all<Row>(
    `SELECT COALESCE(NULLIF(browser, ''), 'unknown') as label, COUNT(*) as users
     FROM user_telemetry GROUP BY label ORDER BY users DESC LIMIT 8`
  );
  const deviceKinds = await db.all<Row>(
    `SELECT COALESCE(NULLIF(device_kind, ''), 'unknown') as label, COUNT(*) as users
     FROM user_telemetry GROUP BY label ORDER BY users DESC LIMIT 4`
  );
  const appModes = await db.all<Row>(
    `SELECT COALESCE(NULLIF(app_mode, ''), 'web') as label, COUNT(*) as users
     FROM user_telemetry GROUP BY label ORDER BY users DESC LIMIT 4`
  );
  const communities = await db.all<Row>(
    `SELECT c.name as label, COUNT(cm.user_id) as users
     FROM communities c LEFT JOIN community_members cm ON cm.community_id = c.id
     GROUP BY c.id ORDER BY users DESC LIMIT 8`
  );
  const telemetry = await db.get<Row>(
    `SELECT COUNT(*) as users,
            COALESCE(SUM(CASE WHEN lat IS NOT NULL THEN 1 ELSE 0 END), 0) as precise,
            COALESCE(MAX(updated_at), 0) as freshest
     FROM user_telemetry`
  );
  const audit = await db.all<Row>(
    `SELECT a.id, a.action, a.target_type, a.target_id, a.details, a.created_at,
            COALESCE(u.username, 'system') as actor
     FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id
     ORDER BY a.created_at DESC LIMIT 60`
  );
  const backups = await db.all<Row>(
    "SELECT id, channel, status, summary, created_at FROM backup_records ORDER BY created_at DESC LIMIT 3"
  );

  /* ---------- platform health ---------- */
  let dbOk = true;
  let dbError = "";
  try {
    await db.get("SELECT 1 as ok");
  } catch (err) {
    dbOk = false;
    dbError = err instanceof Error ? err.message : "db error";
  }
  let mediaOk = true;
  let runtime = "local-sqlite";
  let media = "local-disk";
  try {
    const bindings = await getCloudflareBindings();
    runtime = bindings.DB ? "cloudflare-d1" : "local-sqlite";
    media = bindings.MEDIA_BUCKET ? "cloudflare-r2" : "local-disk";
  } catch {
    mediaOk = false;
  }

  const hoursSince = (ts: number) => (ts > 0 ? (now - ts) / 3_600_000 : 0);
  const sev = (hours: number, depth: number) =>
    depth === 0 ? "clear" : hours >= SLA_CRITICAL_HOURS ? "critical" : hours >= SLA_WARN_HOURS ? "warn" : "ok";
  const queues = [
    {
      name: "Withdrawals awaiting payout",
      depth: n(pendingWithdrawals?.c),
      amount_cents: n(pendingWithdrawals?.cents),
      oldest_hours: hoursSince(n(pendingWithdrawals?.oldest)),
      severity: sev(hoursSince(n(pendingWithdrawals?.oldest)), n(pendingWithdrawals?.c)),
    },
    {
      name: "Payments held for review",
      depth: n(heldForReview?.c),
      amount_cents: n(heldForReview?.cents),
      oldest_hours: hoursSince(n(heldForReview?.oldest)),
      severity: sev(hoursSince(n(heldForReview?.oldest)), n(heldForReview?.c)),
    },
    {
      name: "Open moderation reports",
      depth: n(safety?.open_reports),
      amount_cents: 0,
      oldest_hours: hoursSince(n(safety?.oldest_report)),
      severity: sev(hoursSince(n(safety?.oldest_report)), n(safety?.open_reports)),
    },
    {
      name: "Advertiser KYB verifications",
      depth: n(kybPending?.c),
      amount_cents: 0,
      oldest_hours: hoursSince(n(kybPending?.oldest)),
      severity: sev(hoursSince(n(kybPending?.oldest)), n(kybPending?.c)),
    },
    {
      name: "Ad campaigns awaiting review",
      depth: n(adStats?.pending_review),
      amount_cents: 0,
      oldest_hours: 0,
      severity: n(adStats?.pending_review) > 0 ? "warn" : "clear",
    },
    {
      name: "Open platform errors",
      depth: n(safety?.open_errors),
      amount_cents: 0,
      oldest_hours: hoursSince(n(safety?.oldest_error)),
      severity: sev(hoursSince(n(safety?.oldest_error)), n(safety?.open_errors)),
    },
  ];

  const serves = n(adStats?.serves);
  const views = n(adStats?.views);
  const adRevenue = n(adStats?.revenue);
  const pct = (a: number, b: number) => (b > 0 ? (a / b) * 100 : 0);
  const delta = (curr: number, prev: number) => (prev > 0 ? ((curr - prev) / prev) * 100 : curr > 0 ? 100 : 0);

  return NextResponse.json(
    {
      generated_at: now,
      range_days: days,
      kpis: {
        users_total: usersTotal,
        users_new: usersNew,
        users_new_delta_pct: delta(usersNew, usersNewPrev),
        users_verified: verified,
        users_suspended: suspended,
        users_pro: proActive,
        users_ad_consented: consented,
        dau: n(active?.dau),
        wau: n(active?.wau),
        mau: n(active?.mau),
        d1_retention_pct: pct(n(ret?.d1_back), n(ret?.d1_pool)),
        d1_pool: n(ret?.d1_pool),
        d7_retention_pct: pct(n(ret?.d7_back), n(ret?.d7_pool)),
        d7_pool: n(ret?.d7_pool),
        posts: n(content?.posts),
        posts_delta_pct: delta(n(content?.posts), n(content?.posts_prev)),
        posts_total: n(content?.posts_total),
        comments: n(content?.comments),
        likes: n(content?.likes),
        messages: n(content?.messages),
        stories: n(content?.stories),
        story_views: n(content?.story_views),
        communities: n(content?.communities),
        revenue_cents: grossIn,
        revenue_delta_pct: delta(grossIn, grossInPrev),
        platform_fee_cents: platformFee,
        creator_payout_cents: creatorPaid,
        rewards_paid_cents: rewardsPaid,
        refunds_cents: refunds,
        withdrawals_pending: n(pendingWithdrawals?.c),
        withdrawals_pending_cents: n(pendingWithdrawals?.cents),
        payments_held: n(heldForReview?.c),
        ads_live: n(adStats?.live),
        ads_pending_review: n(adStats?.pending_review),
        ads_created: n(adStats?.created_period),
        ads_rejected: n(adStats?.rejected_period),
        ad_escrow_held_cents: n(adStats?.escrow_held),
        ad_spent_lifetime_cents: n(adStats?.spent_lifetime),
        ad_serves: serves,
        ad_views: views,
        ad_viewability_pct: pct(views, serves),
        ad_uncharged: n(adStats?.uncharged),
        ad_reach: n(adStats?.reach),
        ad_frequency: n(adStats?.reach) > 0 ? serves / n(adStats?.reach) : 0,
        ad_clicks: n(adStats?.clicks),
        ad_ctr_pct: pct(n(adStats?.clicks), views),
        ad_conversions: n(adStats?.conversions),
        ad_revenue_cents: adRevenue,
        ad_revenue_delta_pct: delta(adRevenue, n(adStatsPrev?.revenue)),
        ad_serves_delta_pct: delta(serves, n(adStatsPrev?.serves)),
        ad_ecpm_cents: serves > 0 ? (adRevenue / serves) * 1000 : 0,
        ad_variants: n(adStats?.variants),
        ad_winners: n(adStats?.winners),
        ad_rewarded_completions: n(adStats?.rewarded_completions),
        ad_reward_payout_cents: n(adStats?.rewards_cents),
        ad_invoices: n(adStats?.invoices),
        ad_invoiced_cents: n(adStats?.invoiced_cents),
        kyb_pending: n(kybPending?.c),
        open_reports: n(safety?.open_reports),
        new_reports: n(safety?.new_reports),
        oldest_report_hours: hoursSince(n(safety?.oldest_report)),
        resolved_reports_total: n(safety?.resolved_total),
        open_errors: n(safety?.open_errors),
        error_hits_24h: n(safety?.error_hits_24h),
        new_errors: n(safety?.new_errors),
        blocks: n(safety?.blocks),
        notifications: n(safety?.notifications),
        transactions_by_type: txPeriod.map((r) => ({
          type: String(r.type),
          count: n(r.n),
          amount_cents: n(r.amount),
          platform_fee_cents: n(r.fee),
          creator_earning_cents: n(r.earned),
        })),
      },
      series: {
        dates,
        signups: seriesOf(signupsRows, dates, "v"),
        active_users: seriesOf(activeRows, dates, "v"),
        posts: seriesOf(postsRows, dates, "v"),
        revenue_cents: seriesOf(revenueRows, dates, "v"),
        ad_views: seriesOf(adViewRows, dates, "v"),
        reports: seriesOf(reportRows, dates, "v"),
        errors: seriesOf(errorRows, dates, "v"),
      },
      health: {
        runtime,
        media,
        db_ok: dbOk,
        db_error: dbError,
        media_ok: mediaOk,
        telegram_configured: isTelegramConfigured(),
        last_backup: backups[0] || null,
        backups,
        queues,
        sla: { warn_hours: SLA_WARN_HOURS, critical_hours: SLA_CRITICAL_HOURS },
      },
      top: { errors: topErrors, creators: topCreators, campaigns: topCampaigns, countries, regions, cities, devices, browsers, deviceKinds, appModes, communities, telemetry },
      audit,
      config: {
        freq_cap_per_day: FREQ_CAP_PER_DAY,
        view_beacon_window_minutes: Math.round(VIEW_BEACON_WINDOW_MS / 60000),
        min_cpv_cents: MIN_CPV_CENTS,
        min_budget_cents: MIN_USER_BUDGET_CENTS,
        ad_consent_version: AD_CONSENT_VERSION,
        reward_share_pct: REWARD_SHARE_PCT,
        reward_cap_per_day: REWARD_CAP_PER_DAY,
        kyb_threshold_cents: 200000,
        max_variants_per_campaign: MAX_VARIANTS,
        max_ad_video_seconds: MAX_AD_VIDEO_SECONDS,
        max_ad_audio_seconds: MAX_AD_AUDIO_SECONDS,
        variant_explore_rate: VARIANT_EXPLORE_RATE,
        promote_min_impressions: PROMOTE_MIN_IMPRESSIONS,
      },
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
