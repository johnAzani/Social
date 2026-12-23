import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";
import { getCurrentUser, logAudit, createNotification } from "@/lib/auth";
import { AD_FORMATS, FORMAT_CREATIVE_TYPES, MIN_CPV_CENTS, MIN_USER_BUDGET_CENTS, validateCreative, type AdFormat } from "@/lib/ads";
import { parseCreativeRef, scanLanding, screenAdText, type CreativeRef } from "@/lib/ad-policy";
import { validCategoryIds } from "@/lib/ad-taxonomy";
import { isSupportedFundCurrency } from "@/lib/fx";
import { getFlutterwaveTransferRate } from "@/lib/fx-live";

export const dynamic = "force-dynamic";

const MAX_NAME = 80;
const MAX_HEADLINE = 120;
const MAX_URL = 400;
const MAX_CONTENT = 2000;

function cleanUrl(raw: unknown, max = MAX_URL): string {
  const v = String(raw || "").trim().slice(0, max);
  return /^https:\/\/.+/i.test(v) || /^https?:\/\/.+/i.test(v) ? v : "";
}

export async function POST(req: Request) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "Sign in to create an ad" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  if (Object.prototype.hasOwnProperty.call(body, "payment_mode")) {
    return NextResponse.json({ error: "payment_mode can only be set from the admin console" }, { status: 400 });
  }
  const format = String(body.format || "").trim() as AdFormat;
  const advertiser = String(body.advertiser_name || me.display_name || me.username).trim().slice(0, MAX_NAME);
  const budget = Math.floor(Number(body.budget_cents || 0));
  const cpv = Math.floor(Number(body.cpv_cents ?? 2));
  const sharePct = Math.max(0, Math.min(100, Math.floor(Number(body.creator_share_pct ?? 50))));
  // Audience demographics: '' / 0 mean "everyone".
  const rawGender = String(body.target_gender || "").trim().toLowerCase();
  const targetGender = rawGender === "female" || rawGender === "male" || rawGender === "other" ? rawGender : "";
  const targetAgeMin = Math.max(0, Math.min(120, Math.floor(Number(body.target_age_min || 0))));
  const targetAgeMax = Math.max(0, Math.min(120, Math.floor(Number(body.target_age_max || 0))));
  if (targetAgeMin > 0 && targetAgeMax > 0 && targetAgeMin > targetAgeMax) {
    return NextResponse.json({ error: "Age targeting: minimum must be ≤ maximum" }, { status: 400 });
  }
  const headline = String(body.headline || "").trim().slice(0, MAX_HEADLINE);
  const brandLogo = cleanUrl(body.brand_logo_url);
  const ctaText = String(body.cta_text || "Visit").trim().slice(0, 24) || "Visit";

  if (!AD_FORMATS.includes(format)) return NextResponse.json({ error: "Unknown format" }, { status: 400 });
  if (!Number.isFinite(budget) || budget < MIN_USER_BUDGET_CENTS) {
    return NextResponse.json({ error: `Minimum ad budget is $${(MIN_USER_BUDGET_CENTS / 100).toFixed(2)}` }, { status: 400 });
  }
  if (!Number.isFinite(cpv) || cpv < MIN_CPV_CENTS) {
    return NextResponse.json({ error: `$${(MIN_CPV_CENTS / 100).toFixed(2)} per view minimum (2¢)` }, { status: 400 });
  }
  if (!advertiser) return NextResponse.json({ error: "advertiser_name is required" }, { status: 400 });

  const db = await getDb();
  const now = Date.now();
  const campaignId = newId("adc");
  const isPoll = format === "sponsored_poll";

  // Validate creative / poll specifics before taking money
  let creativeType = String(body.creative_type || "image").trim();
  let creativeUrl = "";
  let creativeRef: CreativeRef | null = null;
  let ctaUrl = "";
  let question = "";
  let options: string[] = [];
  let content = "";
  if (isPoll) {
    question = String(body.question || "").trim().slice(0, 280);
    options = (Array.isArray(body.options) ? body.options : [])
      .map((o: unknown) => String(o || "").trim().slice(0, 120))
      .filter(Boolean)
      .slice(0, 4);
    content = String(body.content || "").trim().slice(0, MAX_CONTENT);
    if (question.length < 5 || options.length < 2) {
      return NextResponse.json({ error: "A poll ad needs a question (5+ chars) and 2–4 options" }, { status: 400 });
    }
  } else {
    if (!["image", "video", "audio"].includes(creativeType)) creativeType = "image";
    const allowedTypes = FORMAT_CREATIVE_TYPES[format] || [];
    if (allowedTypes.length > 0 && !allowedTypes.includes(creativeType as "image" | "video" | "audio")) {
      return NextResponse.json(
        { error: `${format.replace(/_/g, " ")} campaigns need a ${allowedTypes.join(" or ")} creative` },
        { status: 400 }
      );
    }
    // A creative is either an https link or something the advertiser uploaded
    // here — the ad form's upload picker produces /api/media/<id>.
    creativeRef = parseCreativeRef(body.creative_url);
    creativeUrl = creativeRef?.url || "";
    ctaUrl = cleanUrl(body.cta_url);
    if (!creativeRef) {
      return NextResponse.json({ error: "creative_url must be an https link or a file uploaded to Elsku" }, { status: 400 });
    }
    if (!ctaUrl) return NextResponse.json({ error: "cta_url must be a valid https URL" }, { status: 400 });
  }

  // Interests are taxonomy categories now (legacy free-text is dropped);
  // segments are first-party audiences (followers/clickers/converters/lookalike).
  const rawInterests = Array.isArray(body.target_interests)
    ? body.target_interests.map((x: unknown) => String(x))
    : String(body.target_interests || "").split(",");
  const interestIds = validCategoryIds(rawInterests);
  const storedInterests = interestIds.join(",");
  const rawSegment = String(body.target_segment || "").trim().toLowerCase();
  const targetSegment = ["followers", "clickers", "converters", "lookalike"].includes(rawSegment) ? rawSegment : "";

  // KYB: advertisers crossing $2,000 lifetime spend must be verified (or awaiting review).
  const KYB_THRESHOLD_CENTS = 200_000;
  const kybRow = await db.get<{ kyb_status: string }>(
    "SELECT COALESCE(kyb_status, '') as kyb_status FROM users WHERE id = ?",
    me.id
  );
  const lifetime = await db.get<{ s: number }>(
    "SELECT COALESCE(SUM(budget_cents), 0) as s FROM ad_campaigns WHERE created_by_user_id = ? AND COALESCE(payment_mode, 'standard') = 'standard'",
    me.id
  );
  const kybStatus = String(kybRow?.kyb_status || "");
  if (Number(lifetime?.s || 0) + budget > KYB_THRESHOLD_CENTS && kybStatus !== "verified" && kybStatus !== "pending") {
    return NextResponse.json(
      { error: "kyb_required", detail: "Business verification (KYB) is required before funding campaigns above $2,000 lifetime spend." },
      { status: 400 }
    );
  }

  // Flight schedule + dayparting (server-local hours window, e.g. "8-20").
  const startsAt = body.starts_at ? Math.max(0, Math.floor(Number(body.starts_at))) : 0;
  const endsAt = body.ends_at ? Math.max(0, Math.floor(Number(body.ends_at))) : 0;
  if (startsAt && endsAt && endsAt <= startsAt) {
    return NextResponse.json({ error: "Flight end must be after its start" }, { status: 400 });
  }
  const rawHours = String(body.active_hours || "").trim();
  const hm = /^(\d{1,2})-(\d{1,2})$/.exec(rawHours);
  const activeHours = hm && Number(hm[1]) <= 23 && Number(hm[2]) <= 24 && Number(hm[2]) > Number(hm[1]) ? `${Number(hm[1])}-${Number(hm[2])}` : "";

  // Ad policy: prohibited categories are refused before any money moves.
  const policyHits = screenAdText(headline, advertiser, ctaText, question, content, options.join(" "));
  if (policyHits.length) {
    return NextResponse.json(
      { error: `Ad policy: ${policyHits.map((h) => h.label).join("; ")} — not allowed on Elsku`, policy: policyHits },
      { status: 400 }
    );
  }
  // LEAN creative validation (type, weight and duration) before money moves.
  let creativeScanJson = "";
  let creativeDurationMs = 0;
  if (!isPoll && creativeRef) {
    const verdict = await validateCreative(db, creativeRef, creativeType);
    if (verdict.scan) creativeScanJson = JSON.stringify(verdict.scan);
    creativeDurationMs = verdict.durationMs;
    if (!verdict.ok) {
      return NextResponse.json(
        { error: verdict.error || "Creative failed checks", creative_scan: verdict.scan },
        { status: 400 }
      );
    }
  }

  // Landing-page scan (reachability + safety flags) for CTA campaigns.
  let landingScanJson = "";
  if (!isPoll && ctaUrl) {
    const scan = await scanLanding(ctaUrl, headline, ctaText);
    landingScanJson = JSON.stringify(scan);
    if (!scan.ok) {
      return NextResponse.json(
        {
          error: scan.flags.length
            ? `Landing page failed checks: ${scan.flags.join("; ")}`
            : "Landing page unreachable — fix the CTA URL",
          landing_scan: scan,
        },
        { status: 400 }
      );
    }
  }

  // Escrow: debit the full budget from the wallet up front (atomic).
  // Per-view charges draw it down; the unspent remainder is refundable on end/reject.
  const debit = await db.run(
    "UPDATE users SET wallet_balance_cents = wallet_balance_cents - ?, updated_at = ? WHERE id = ? AND wallet_balance_cents >= ?",
    budget,
    now,
    me.id,
    budget
  );
  if (debit.changes < 1) {
    const row = await db.get<{ wallet_balance_cents: number }>("SELECT wallet_balance_cents FROM users WHERE id = ?", me.id);
    return NextResponse.json(
      {
        error: "insufficient_wallet",
        wallet_balance_cents: Number(row?.wallet_balance_cents || 0),
        needed_cents: budget,
      },
      { status: 402 }
    );
  }

  const refundEscrow = async () => {
    await db.run(
      "UPDATE users SET wallet_balance_cents = wallet_balance_cents + ?, updated_at = ? WHERE id = ?",
      budget,
      Date.now(),
      me.id
    );
  };

  try {
  const insertSpendTx = (postId: string | null) =>
    db.run(
      `INSERT INTO transactions (id, tx_ref, user_id, recipient_id, post_id, type, amount_cents, platform_fee_cents, creator_earning_cents, currency, status, created_at)
       VALUES (?, ?, ?, ?, ?, 'ad_spend', ?, 0, 0, 'USD', 'completed', ?)`,
      newId("tx"),
      `ads_${crypto.randomBytes(12).toString("hex")}`,
      me.id,
      me.id,
      postId,
      budget,
      now
    );

  if (isPoll) {
    const postId = newId("pst");
    const pollId = newId("pol");
    await db.run(
      `INSERT INTO posts (id, author_id, content, post_type, created_at, updated_at, is_ad, ad_campaign_id)
       VALUES (?, ?, ?, 'poll', ?, ?, 1, ?)`,
      postId,
      me.id,
      content || question,
      now,
      now,
      campaignId
    );
    await db.run(
      "INSERT INTO polls (id, post_id, question, expires_at) VALUES (?, ?, ?, ?)",
      pollId,
      postId,
      question,
      now + 30 * 24 * 60 * 60 * 1000
    );
    for (let i = 0; i < options.length; i++) {
      await db.run(
        "INSERT INTO poll_options (id, poll_id, label, position) VALUES (?, ?, ?, ?)",
        newId("opt"),
        pollId,
        options[i],
        i + 1
      );
    }
    await db.run(
      `INSERT INTO ad_campaigns (id, advertiser_name, contact, format, status, creative_type, creative_url, headline, brand_logo_url, cta_text, cta_url, budget_cents, spent_cents, cpv_cents, creator_share_pct, target_gender, target_age_min, target_age_max, post_id, starts_at, ends_at, created_at, updated_at, created_by_user_id)
       VALUES (?, ?, ?, 'sponsored_poll', 'pending', 'image', ?, ?, ?, ?, '', ?, 0, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?)`,
      campaignId,
      advertiser,
      "",
      brandLogo,
      headline || question.slice(0, MAX_HEADLINE),
      brandLogo,
      ctaText,
      budget,
      cpv,
      sharePct,
      targetGender,
      targetAgeMin,
      targetAgeMax,
      postId,
      now,
      now,
      me.id
    );
    await insertSpendTx(postId);
    await logAudit(me.id, "ads.create", "ad_campaign", campaignId, `user sponsored_poll by ${advertiser} ($${(budget / 100).toFixed(2)} funded)`);
  } else {
    await db.run(
      `INSERT INTO ad_campaigns (id, advertiser_name, contact, format, status, creative_type, creative_url, creative_duration_ms, headline, brand_logo_url, cta_text, cta_url, budget_cents, spent_cents, cpv_cents, creator_share_pct, target_gender, target_age_min, target_age_max, starts_at, ends_at, created_at, updated_at, created_by_user_id)
       VALUES (?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?)`,
      campaignId,
      advertiser,
      "",
      format,
      creativeType,
      creativeUrl,
      creativeDurationMs,
      headline,
      brandLogo,
      ctaText,
      ctaUrl,
      budget,
      cpv,
      sharePct,
      targetGender,
      targetAgeMin,
      targetAgeMax,
      now,
      now,
      me.id
    );
    await insertSpendTx(null);
    await logAudit(me.id, "ads.create", "ad_campaign", campaignId, `user ${format} by ${advertiser} ($${(budget / 100).toFixed(2)} funded)`);
  }

  // Nudge admins that a campaign awaits review (best effort — never fail the request over a notification)
  try {
    const admins = await db.all<{ id: string }>("SELECT id FROM users WHERE role = 'admin' AND is_suspended = 0");
    for (const admin of admins) {
      await createNotification({
        userId: admin.id,
        actorId: me.id,
        type: "ad_pending_review",
        entityId: campaignId,
        message: `@${me.username} submitted “${advertiser}” (${format.replace(/_/g, " ")}) for ad review`,
      });
    }
  } catch (notifyErr) {
    console.error("ad_pending_review notification failed (non-fatal)", notifyErr);
  }

  await db
    .run(
      "UPDATE ad_campaigns SET landing_scan = ?, creative_scan = ?, target_segment = ?, target_interests = ?, starts_at = ?, ends_at = ?, active_hours = ? WHERE id = ?",
      landingScanJson,
      creativeScanJson,
      targetSegment,
      storedInterests,
      startsAt,
      endsAt,
      activeHours,
      campaignId
    )
    .catch(() => undefined);

  // Invoice (multi-currency display): booked at funding time with the live FX quote.
  try {
    const bill = await db.get<{ billing_currency: string; business_name: string; tax_id: string; billing_country: string }>(
      "SELECT COALESCE(billing_currency, 'USD') as billing_currency, COALESCE(business_name, '') as business_name, COALESCE(tax_id, '') as tax_id, COALESCE(billing_country, '') as billing_country FROM users WHERE id = ?",
      me.id
    );
    let currency = String(bill?.billing_currency || "USD").toUpperCase();
    if (!isSupportedFundCurrency(currency)) currency = "USD";
    let fxRate = 1;
    if (currency !== "USD") {
      const quote = await getFlutterwaveTransferRate({ sourceCurrency: "USD", destinationCurrency: currency, destinationAmount: Math.max(1, budget / 100) });
      if (quote && Number.isFinite(quote.rate) && quote.rate > 0) fxRate = quote.rate;
      else currency = "USD"; // display-only fallback; money always moves in USD cents
    }
    await db.run(
      "INSERT INTO ad_invoices (id, campaign_id, user_id, amount_cents, currency, fx_rate, business_name, tax_id, country, issued_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      newId("inv"),
      campaignId,
      me.id,
      budget,
      currency,
      fxRate,
      String(bill?.business_name || ""),
      String(bill?.tax_id || ""),
      String(bill?.billing_country || ""),
      now
    );
  } catch (invErr) {
    console.error("ad invoice booking failed (non-fatal)", invErr);
  }

  return NextResponse.json({ ok: true, campaignId, status: "pending", funded_cents: budget });
  } catch (err) {
    console.error("ads/create fulfillment failed — refunding escrow", err);
    await refundEscrow();
    return NextResponse.json(
      { error: "Something went wrong — your escrow was refunded. Please try again." },
      { status: 500 }
    );
  }
}
