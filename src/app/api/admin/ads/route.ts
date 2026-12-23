import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getDb, newId, type SqlParam } from "@/lib/db";
import { getCurrentUser, logAudit } from "@/lib/auth";
import { AD_FORMATS, MIN_CPV_CENTS, validateCreative, type AdFormat } from "@/lib/ads";
import { parseCreativeRef } from "@/lib/ad-policy";
import { requirePermission, type Permission } from "@/lib/staff";

const MAX_NAME = 80;
const MAX_HEADLINE = 120;
const MAX_URL = 400;
const MAX_CONTENT = 2000;

function cleanUrl(raw: unknown): string {
  const v = String(raw || "").trim().slice(0, MAX_URL);
  return /^https?:\/\/.+/i.test(v) ? v : "";
}

/** Listing campaigns is a read; creating one moves money and needs the write grant. */
function adminGuard(permission: Permission) {
  return requirePermission(permission);
}

export async function GET() {
  const { res } = await adminGuard("ads.view");
  if (res) return res;
  const db = await getDb();
  const campaigns = await db.all(
    `SELECT c.*,
            u.username AS owner_username,
            (SELECT COUNT(*) FROM ad_impressions i WHERE i.campaign_id = c.id) AS impressions,
            (SELECT COUNT(*) FROM ad_clicks k WHERE k.campaign_id = c.id) AS clicks,
            (SELECT COALESCE(SUM(creator_share_cents), 0) FROM ad_impressions i WHERE i.campaign_id = c.id) AS creator_payouts_cents
     FROM ad_campaigns c
     LEFT JOIN users u ON u.id = c.created_by_user_id
     ORDER BY (CASE WHEN c.status = 'pending' THEN 0 ELSE 1 END), c.created_at DESC`
  );
  return NextResponse.json({ campaigns });
}

export async function POST(req: Request) {
  const { user, res } = await adminGuard("ads.manage");
  if (res || !user) return res;

  const body = await req.json().catch(() => ({}));
  const advertiser = String(body.advertiser_name || "").trim().slice(0, MAX_NAME);
  const format = String(body.format || "").trim() as AdFormat;
  const ctaUrl = cleanUrl(body.cta_url);
  const paymentModeValue = String(body.payment_mode ?? "free").trim().toLowerCase();
  if (paymentModeValue !== "free" && paymentModeValue !== "paid") {
    return NextResponse.json({ error: "payment_mode must be free or paid" }, { status: 400 });
  }
  const paymentMode = paymentModeValue as "free" | "paid";
  const rawBudget = Number(body.budget_cents ?? 0);
  const rawCpv = Number(body.cpv_cents ?? 2);
  const rawSharePct = Number(body.creator_share_pct ?? 50);
  const budget = Number.isFinite(rawBudget) ? Math.max(0, Math.floor(rawBudget)) : 0;
  const cpv = Number.isFinite(rawCpv) ? Math.max(0, Math.floor(rawCpv)) : 0;
  const sharePct = Number.isFinite(rawSharePct) ? Math.max(0, Math.min(100, Math.floor(rawSharePct))) : 0;
  const headline = String(body.headline || "").trim().slice(0, MAX_HEADLINE);
  const contact = String(body.contact || "").trim().slice(0, 120);
  const brandLogo = cleanUrl(body.brand_logo_url);
  const ctaText = String(body.cta_text || "Visit").trim().slice(0, 24) || "Visit";

  if (!advertiser) return NextResponse.json({ error: "advertiser_name is required" }, { status: 400 });
  if (!AD_FORMATS.includes(format)) return NextResponse.json({ error: "Unknown format" }, { status: 400 });
  if (format !== "sponsored_poll" && !ctaUrl) return NextResponse.json({ error: "cta_url must be a valid http(s) URL" }, { status: 400 });
  if (paymentMode === "paid") {
    if (budget <= 0) return NextResponse.json({ error: "Paid campaigns need a positive budget" }, { status: 400 });
    if (cpv < MIN_CPV_CENTS) {
      return NextResponse.json({ error: `$${(MIN_CPV_CENTS / 100).toFixed(2)} per view minimum (${MIN_CPV_CENTS}¢)` }, { status: 400 });
    }
    if (budget < cpv) return NextResponse.json({ error: "Budget must cover at least one paid view" }, { status: 400 });
    if (sharePct < 1) return NextResponse.json({ error: "Paid campaigns need a creator share between 1% and 100%" }, { status: 400 });
  }

  const db = await getDb();
  const now = Date.now();
  const campaignId = newId("adc");
  const ownerId = paymentMode === "paid" ? user.id : null;
  const startsAtRaw = Number(body.starts_at || 0);
  const endsAtRaw = Number(body.ends_at || 0);
  const startsAt = Number.isFinite(startsAtRaw) ? Math.max(0, Math.floor(startsAtRaw)) : 0;
  const endsAt = Number.isFinite(endsAtRaw) ? Math.max(0, Math.floor(endsAtRaw)) : 0;
  if (startsAt > 0 && endsAt > 0 && endsAt <= startsAt) {
    return NextResponse.json({ error: "Flight end must be after its start" }, { status: 400 });
  }

  let poll: { question: string; options: string[]; content: string; postId: string; pollId: string } | null = null;
  if (format === "sponsored_poll") {
    const question = String(body.question || "").trim().slice(0, 280);
    const options = (Array.isArray(body.options) ? body.options : [])
      .map((o: unknown) => String(o || "").trim().slice(0, 120))
      .filter(Boolean)
      .slice(0, 4);
    const content = String(body.content || "").trim().slice(0, MAX_CONTENT);
    if (!question || options.length < 2) {
      return NextResponse.json({ error: "Sponsored polls need a question and at least 2 options" }, { status: 400 });
    }
    poll = { question, options, content, postId: newId("pst"), pollId: newId("pol") };
  }

  let creativeType = "image";
  let creativeUrl = format === "sponsored_poll" ? cleanUrl(body.creative_url) : "";
  let creativeDurationMs = 0;
  if (format !== "sponsored_poll") {
    creativeType = String(body.creative_type || "image");
    if (!["image", "video", "audio"].includes(creativeType)) {
      return NextResponse.json({ error: "creative_type must be image, video or audio" }, { status: 400 });
    }
    // The same LEAN checks an advertiser's campaign gets: media type, weight and
    // duration caps. Creating a campaign here is a write grant, not an exemption.
    const creativeRef = parseCreativeRef(body.creative_url);
    if (!creativeRef) {
      return NextResponse.json({ error: "creative_url must be an https link or a file uploaded to Elsku" }, { status: 400 });
    }
    const verdict = await validateCreative(db, creativeRef, creativeType);
    if (!verdict.ok) {
      return NextResponse.json({ error: verdict.error || "Creative failed checks", creative_scan: verdict.scan }, { status: 400 });
    }
    // A console campaign goes live immediately; refuse unknown duration instead of
    // relying on a later review to catch a creative whose length could not be read.
    if ((verdict.scan?.warnings || []).some((w) => w.includes("could not be verified"))) {
      return NextResponse.json(
        {
          error: `Could not verify how long that ${creativeType} creative is, and campaigns created here go live without review. Upload the file to Elsku instead of linking it.`,
          creative_scan: verdict.scan,
        },
        { status: 400 }
      );
    }
    creativeUrl = creativeRef.url;
    creativeDurationMs = verdict.durationMs;
  }

  const headlineForCampaign = poll ? headline || poll.question.slice(0, MAX_HEADLINE) : headline;
  const campaignValues: SqlParam[] = [
    campaignId,
    advertiser,
    contact,
    format,
    "active",
    paymentMode,
    creativeType,
    creativeUrl,
    creativeDurationMs,
    headlineForCampaign,
    brandLogo,
    ctaText,
    format === "sponsored_poll" ? "" : ctaUrl,
    budget,
    0,
    cpv,
    sharePct,
    poll?.postId || null,
    startsAt,
    endsAt,
    now,
    now,
    ownerId,
  ];
  const campaignColumns = `id, advertiser_name, contact, format, status, payment_mode, creative_type, creative_url,
    creative_duration_ms, headline, brand_logo_url, cta_text, cta_url, budget_cents, spent_cents, cpv_cents,
    creator_share_pct, post_id, starts_at, ends_at, created_at, updated_at, created_by_user_id`;
  const valuePlaceholders = campaignValues.map(() => "?").join(", ");

  const statements: Array<{ sql: string; params?: SqlParam[] }> = [];
  let fundingTxRef = "";
  if (paymentMode === "paid") {
    const wallet = await db.get<{ wallet_balance_cents: number }>(
      "SELECT wallet_balance_cents FROM users WHERE id = ?",
      user.id
    );
    const balance = Number(wallet?.wallet_balance_cents || 0);
    if (balance < budget) {
      return NextResponse.json(
        {
          error: "Insufficient wallet balance for this Paid campaign",
          code: "insufficient_wallet",
          wallet_balance_cents: balance,
          needed_cents: budget,
        },
        { status: 402 }
      );
    }

    fundingTxRef = `ads_${crypto.randomBytes(12).toString("hex")}`;
    const fundingTxId = newId("tx");
    statements.push({
      sql: `UPDATE users SET wallet_balance_cents = wallet_balance_cents - ?, updated_at = ?
            WHERE id = ? AND wallet_balance_cents >= ?`,
      params: [budget, now, user.id, budget],
    });
    // The ordinary branch writes the escrow ledger after a successful guarded debit.
    // If another wallet spend wins the race, the NULL user_id branch violates the
    // transaction table's NOT NULL guard, causing db.batch() to roll the debit back.
    statements.push({
      sql: `INSERT INTO transactions (id, tx_ref, user_id, recipient_id, post_id, type, amount_cents,
                                     platform_fee_cents, creator_earning_cents, currency, status, created_at)
            SELECT ?, ?, ?, ?, NULL, 'ad_spend', ?, 0, 0, 'USD', 'completed', ? WHERE changes() = 1
            UNION ALL
            SELECT ?, ?, NULL, NULL, NULL, 'ad_spend', ?, 0, 0, 'USD', 'completed', ? WHERE changes() = 0`,
      params: [fundingTxId, fundingTxRef, user.id, user.id, budget, now, fundingTxId, fundingTxRef, budget, now],
    });
  }

  const campaignSql =
    paymentMode === "paid"
      ? `INSERT INTO ad_campaigns (${campaignColumns}) SELECT ${valuePlaceholders}
         WHERE EXISTS (SELECT 1 FROM transactions WHERE tx_ref = ? AND user_id = ? AND type = 'ad_spend')`
      : `INSERT INTO ad_campaigns (${campaignColumns}) VALUES (${valuePlaceholders})`;
  statements.push({
    sql: campaignSql,
    params: paymentMode === "paid" ? [...campaignValues, fundingTxRef, user.id] : campaignValues,
  });

  if (poll) {
    statements.push({
      sql: `INSERT INTO posts (id, author_id, content, post_type, created_at, updated_at, is_ad, ad_campaign_id)
            SELECT ?, ?, ?, 'poll', ?, ?, 1, ?
            WHERE EXISTS (SELECT 1 FROM ad_campaigns WHERE id = ? AND payment_mode = ?)`,
      params: [poll.postId, user.id, poll.content || poll.question, now, now, campaignId, campaignId, paymentMode],
    });
    statements.push({
      sql: `INSERT INTO polls (id, post_id, question, expires_at)
            SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM posts WHERE id = ?)`,
      params: [poll.pollId, poll.postId, poll.question, now + 30 * 24 * 60 * 60 * 1000, poll.postId],
    });
    for (let i = 0; i < poll.options.length; i++) {
      statements.push({
        sql: `INSERT INTO poll_options (id, poll_id, label, position)
              SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM polls WHERE id = ?)`,
        params: [newId("opt"), poll.pollId, poll.options[i], i + 1, poll.pollId],
      });
    }
    statements.push({
      sql: `UPDATE ad_campaigns SET post_id = ?, updated_at = ?
            WHERE id = ? AND EXISTS (SELECT 1 FROM posts WHERE id = ?)`,
      params: [poll.postId, now, campaignId, poll.postId],
    });
    if (paymentMode === "paid") {
      statements.push({
        sql: "UPDATE transactions SET post_id = ? WHERE tx_ref = ? AND user_id = ? AND type = 'ad_spend'",
        params: [poll.postId, fundingTxRef, user.id],
      });
    }
  }

  try {
    const results = await db.batch(statements);
    const campaignInsertIndex = paymentMode === "paid" ? 2 : 0;
    if (paymentMode === "paid" && (results[0]?.changes || 0) < 1) {
      const wallet = await db.get<{ wallet_balance_cents: number }>(
        "SELECT wallet_balance_cents FROM users WHERE id = ?",
        user.id
      );
      const balance = Number(wallet?.wallet_balance_cents || 0);
      return NextResponse.json(
        {
          error: "Insufficient wallet balance for this Paid campaign",
          code: "insufficient_wallet",
          wallet_balance_cents: balance,
          needed_cents: budget,
        },
        { status: 402 }
      );
    }
    if ((results[campaignInsertIndex]?.changes || 0) < 1) {
      // A paid campaign must not return success unless both debit and campaign
      // insertion landed. The guarded transaction normally makes this impossible;
      // a constraint/runtime failure is reported rather than hiding it.
      console.error("[admin ads] campaign insert was skipped", { campaignId, paymentMode });
      return NextResponse.json({ error: "Could not create campaign; no campaign was funded" }, { status: 500 });
    }
  } catch (err) {
    if (paymentMode === "paid") {
      const wallet = await db.get<{ wallet_balance_cents: number }>(
        "SELECT wallet_balance_cents FROM users WHERE id = ?",
        user.id
      );
      const balance = Number(wallet?.wallet_balance_cents || 0);
      if (balance < budget) {
        return NextResponse.json(
          {
            error: "Insufficient wallet balance for this Paid campaign",
            code: "insufficient_wallet",
            wallet_balance_cents: balance,
            needed_cents: budget,
          },
          { status: 402 }
        );
      }
    }
    console.error("[admin ads] atomic campaign creation failed", err);
    return NextResponse.json({ error: "Could not create campaign" }, { status: 500 });
  }

  const details = `${format} ${paymentMode} by ${advertiser}${paymentMode === "paid" ? ` ($${(budget / 100).toFixed(2)} funded from admin wallet)` : ""}`;
  try {
    await logAudit(user.id, "ads.create", "ad_campaign", campaignId, details);
  } catch (err) {
    // The campaign and (for Paid) its debit are already committed atomically;
    // an audit-log outage must not make the client retry and fund it twice.
    console.error("[admin ads] campaign audit log failed", err);
  }

  return NextResponse.json({
    ok: true,
    campaignId,
    ...(poll ? { postId: poll.postId } : {}),
    payment_mode: paymentMode,
    funded_cents: paymentMode === "paid" ? budget : 0,
  });
}
