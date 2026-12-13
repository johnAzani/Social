import { NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";
import { getCurrentUser, logAudit } from "@/lib/auth";
import { AD_FORMATS, validateCreative, type AdFormat } from "@/lib/ads";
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
  const budget = Math.max(0, Math.floor(Number(body.budget_cents || 0)));
  const cpv = Math.max(0, Math.floor(Number(body.cpv_cents ?? 2)));
  const sharePct = Math.max(0, Math.min(100, Math.floor(Number(body.creator_share_pct ?? 50))));
  const headline = String(body.headline || "").trim().slice(0, MAX_HEADLINE);
  const contact = String(body.contact || "").trim().slice(0, 120);
  const brandLogo = cleanUrl(body.brand_logo_url);
  const ctaText = String(body.cta_text || "Visit").trim().slice(0, 24) || "Visit";

  if (!advertiser) return NextResponse.json({ error: "advertiser_name is required" }, { status: 400 });
  if (!AD_FORMATS.includes(format)) return NextResponse.json({ error: "Unknown format" }, { status: 400 });
  if (format !== "sponsored_poll" && !ctaUrl) return NextResponse.json({ error: "cta_url must be a valid http(s) URL" }, { status: 400 });

  const db = await getDb();
  const now = Date.now();
  const campaignId = newId("adc");

  // Sponsored poll: create a real poll post flagged as an ad, then link it to the campaign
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
    const postId = newId("pst");
    const pollId = newId("pol");
    await db.run(
      `INSERT INTO posts (id, author_id, content, post_type, created_at, updated_at, is_ad, ad_campaign_id)
       VALUES (?, ?, ?, 'poll', ?, ?, 1, ?)`,
      postId,
      user.id,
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
      `INSERT INTO ad_campaigns (id, advertiser_name, contact, format, status, creative_type, creative_url, headline, brand_logo_url, cta_text, cta_url, budget_cents, spent_cents, cpv_cents, creator_share_pct, post_id, starts_at, ends_at, created_at, updated_at, created_by_user_id)
       VALUES (?, ?, ?, 'sponsored_poll', 'active', 'image', ?, ?, ?, ?, '', ?, 0, ?, ?, ?, 0, 0, ?, ?, NULL)`,
      campaignId,
      advertiser,
      contact,
      cleanUrl(body.creative_url),
      headline || question.slice(0, MAX_HEADLINE),
      brandLogo,
      ctaText,
      budget,
      cpv,
      sharePct,
      postId,
      now,
      now
    );
    await logAudit(user.id, "ads.create", "ad_campaign", campaignId, `sponsored_poll by ${advertiser}`);
    return NextResponse.json({ ok: true, campaignId, postId });
  }

  const creativeType = String(body.creative_type || "image");
  if (!["image", "video", "audio"].includes(creativeType)) {
    return NextResponse.json({ error: "creative_type must be image, video or audio" }, { status: 400 });
  }
  // The same LEAN checks an advertiser's campaign gets: media type, weight and
  // the duration cap. Creating a campaign here is a write grant, not an
  // exemption from platform policy.
  const creativeRef = parseCreativeRef(body.creative_url);
  if (!creativeRef) {
    return NextResponse.json({ error: "creative_url must be an https link or a file uploaded to Elsku" }, { status: 400 });
  }
  const verdict = await validateCreative(db, creativeRef, creativeType);
  if (!verdict.ok) {
    return NextResponse.json({ error: verdict.error || "Creative failed checks", creative_scan: verdict.scan }, { status: 400 });
  }
  // A campaign created here goes live straight away, so there is no review step
  // that would later catch a creative whose length could not be read.
  if ((verdict.scan?.warnings || []).some((w) => w.includes("could not be verified"))) {
    return NextResponse.json(
      {
        error: `Could not verify how long that ${creativeType} creative is, and campaigns created here go live without review. Upload the file to Elsku instead of linking it.`,
        creative_scan: verdict.scan,
      },
      { status: 400 }
    );
  }
  const creativeUrl = creativeRef.url;
  const creativeDurationMs = verdict.durationMs;

  await db.run(
    `INSERT INTO ad_campaigns (id, advertiser_name, contact, format, status, creative_type, creative_url, creative_duration_ms, headline, brand_logo_url, cta_text, cta_url, budget_cents, spent_cents, cpv_cents, creator_share_pct, starts_at, ends_at, created_at, updated_at, created_by_user_id)
     VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, NULL)`,
    campaignId,
    advertiser,
    contact,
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
    Math.max(0, Math.floor(Number(body.starts_at || 0))),
    Math.max(0, Math.floor(Number(body.ends_at || 0))),
    now,
    now
  );
  await logAudit(user.id, "ads.create", "ad_campaign", campaignId, `${format} by ${advertiser}`);
  return NextResponse.json({ ok: true, campaignId });
}
