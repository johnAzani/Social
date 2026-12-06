import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";
import { getCurrentUser, logAudit, createNotification } from "@/lib/auth";
import { AD_FORMATS, MIN_CPV_NGN, MIN_USER_BUDGET_NGN, type AdFormat } from "@/lib/ads";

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
  const format = String(body.format || "").trim() as AdFormat;
  const advertiser = String(body.advertiser_name || me.display_name || me.username).trim().slice(0, MAX_NAME);
  const budget = Math.floor(Number(body.budget_ngn || 0));
  const cpv = Math.floor(Number(body.cpv_ngn ?? 2));
  const sharePct = Math.max(0, Math.min(100, Math.floor(Number(body.creator_share_pct ?? 50))));
  const headline = String(body.headline || "").trim().slice(0, MAX_HEADLINE);
  const brandLogo = cleanUrl(body.brand_logo_url);
  const ctaText = String(body.cta_text || "Visit").trim().slice(0, 24) || "Visit";

  if (!AD_FORMATS.includes(format)) return NextResponse.json({ error: "Unknown format" }, { status: 400 });
  if (!Number.isFinite(budget) || budget < MIN_USER_BUDGET_NGN) {
    return NextResponse.json({ error: `Minimum ad budget is ₦${MIN_USER_BUDGET_NGN}` }, { status: 400 });
  }
  if (!Number.isFinite(cpv) || cpv < MIN_CPV_NGN) {
    return NextResponse.json({ error: `₦${MIN_CPV_NGN} per view minimum` }, { status: 400 });
  }
  if (!advertiser) return NextResponse.json({ error: "advertiser_name is required" }, { status: 400 });

  const db = await getDb();
  const now = Date.now();
  const campaignId = newId("adc");
  const isPoll = format === "sponsored_poll";

  // Validate creative / poll specifics before taking money
  let creativeType = String(body.creative_type || "image").trim();
  let creativeUrl = "";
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
    creativeUrl = cleanUrl(body.creative_url);
    ctaUrl = cleanUrl(body.cta_url);
    if (!creativeUrl) return NextResponse.json({ error: "creative_url must be a valid https URL" }, { status: 400 });
    if (!ctaUrl) return NextResponse.json({ error: "cta_url must be a valid https URL" }, { status: 400 });
  }

  // Escrow: debit the full budget from the wallet up front (atomic).
  // Per-view charges draw it down; the unspent remainder is refundable on end/reject.
  const debit = await db.run(
    "UPDATE users SET wallet_balance_ngn = wallet_balance_ngn - ?, updated_at = ? WHERE id = ? AND wallet_balance_ngn >= ?",
    budget,
    now,
    me.id,
    budget
  );
  if (debit.changes < 1) {
    const row = await db.get<{ wallet_balance_ngn: number }>("SELECT wallet_balance_ngn FROM users WHERE id = ?", me.id);
    return NextResponse.json(
      {
        error: "insufficient_wallet",
        wallet_balance_ngn: Number(row?.wallet_balance_ngn || 0),
        needed_ngn: budget,
      },
      { status: 402 }
    );
  }

  const insertSpendTx = (postId: string | null) =>
    db.run(
      `INSERT INTO transactions (id, tx_ref, user_id, recipient_id, post_id, type, amount_ngn, platform_fee_ngn, creator_earning_ngn, currency, status, created_at)
       VALUES (?, ?, ?, ?, ?, 'ad_spend', ?, 0, 0, 'NGN', 'completed', ?)`,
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
      `INSERT INTO ad_campaigns (id, advertiser_name, contact, format, status, creative_type, creative_url, headline, brand_logo_url, cta_text, cta_url, budget_ngn, spent_ngn, cpv_ngn, creator_share_pct, post_id, starts_at, ends_at, created_at, updated_at, created_by_user_id)
       VALUES (?, ?, ?, 'sponsored_poll', 'pending', 'image', ?, ?, ?, ?, '', ?, 0, ?, ?, ?, 0, 0, ?, ?, ?)`,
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
      postId,
      now,
      now,
      me.id
    );
    await insertSpendTx(postId);
    await logAudit(me.id, "ads.create", "ad_campaign", campaignId, `user sponsored_poll by ${advertiser} (₦${budget} funded)`);
  } else {
    await db.run(
      `INSERT INTO ad_campaigns (id, advertiser_name, contact, format, status, creative_type, creative_url, headline, brand_logo_url, cta_text, cta_url, budget_ngn, spent_ngn, cpv_ngn, creator_share_pct, starts_at, ends_at, created_at, updated_at, created_by_user_id)
       VALUES (?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 0, 0, ?, ?, ?)`,
      campaignId,
      advertiser,
      "",
      format,
      creativeType,
      creativeUrl,
      headline,
      brandLogo,
      ctaText,
      ctaUrl,
      budget,
      cpv,
      sharePct,
      now,
      now,
      me.id
    );
    await insertSpendTx(null);
    await logAudit(me.id, "ads.create", "ad_campaign", campaignId, `user ${format} by ${advertiser} (₦${budget} funded)`);
  }

  // Nudge admins that a campaign awaits review (best effort)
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

  return NextResponse.json({ ok: true, campaignId, status: "pending", funded_ngn: budget });
}
