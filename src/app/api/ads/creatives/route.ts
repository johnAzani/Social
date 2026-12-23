import { NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { parseCreativeRef } from "@/lib/ad-policy";
import { MAX_VARIANTS, ensureBaseArm, variantsForCampaign } from "@/lib/ad-variants";
import { validateCreative } from "@/lib/ads";

export const dynamic = "force-dynamic";

import { FORMAT_CREATIVE_TYPES, type AdFormat } from "@/lib/ads";

async function ownedCampaign(db: Awaited<ReturnType<typeof getDb>>, campaignId: string, userId: string) {
  if (!campaignId) return null;
  return db.get<{ id: string; format: string; status: string; creative_type: string; creative_url: string; headline: string; cta_text: string; cta_url: string }>(
    `SELECT id, format, status, creative_type, creative_url, headline, cta_text, cta_url
     FROM ad_campaigns
     WHERE id = ? AND created_by_user_id = ? AND COALESCE(payment_mode, 'standard') = 'standard'`,
    campaignId,
    userId
  );
}

/** GET /api/ads/creatives?campaign_id=… — this advertiser's variants + per-variant performance. */
export async function GET(req: Request) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const campaignId = String(new URL(req.url).searchParams.get("campaign_id") || "").slice(0, 64);
  const db = await getDb();
  const camp = await ownedCampaign(db, campaignId, me.id);
  if (!camp) return NextResponse.json({ error: "Campaign not found" }, { status: 404 });
  return NextResponse.json({ campaign_id: camp.id, variants: await variantsForCampaign(camp.id), max_variants: MAX_VARIANTS });
}

/** POST /api/ads/creatives — add an A/B variant (LEAN-checked before it can serve). */
export async function POST(req: Request) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const limit = await rateLimit(`advariants:${me.id}`, 10, 60_000);
  if (!limit.allowed) return NextResponse.json({ error: "Slow down" }, { status: 429 });

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const campaignId = String(body.campaign_id || "").slice(0, 64);
  const creativeUrl = String(body.creative_url || "").trim().slice(0, 1000);
  const headline = String(body.headline || "").trim().slice(0, 120);
  const ctaText = String(body.cta_text || "").trim().slice(0, 40);

  const db = await getDb();
  const camp = await ownedCampaign(db, campaignId, me.id);
  if (!camp) return NextResponse.json({ error: "Campaign not found" }, { status: 404 });

  const allowed = FORMAT_CREATIVE_TYPES[camp.format as AdFormat] || [];
  if (allowed.length === 0) {
    return NextResponse.json({ error: "This format has no creative variants (sponsored polls use the poll itself)" }, { status: 400 });
  }
  const wantType = allowed.includes(String(body.creative_type || "") as "image" | "video" | "audio")
    ? (String(body.creative_type) as "image" | "video" | "audio")
    : allowed[0];
  if (camp.status === "ended" || camp.status === "rejected") {
    return NextResponse.json({ error: "That campaign is no longer running" }, { status: 400 });
  }
  if (!creativeUrl) return NextResponse.json({ error: "A creative URL is required" }, { status: 400 });
  if (body.creative_type && !allowed.includes(String(body.creative_type) as "image" | "video" | "audio")) {
    return NextResponse.json({ error: `This campaign serves ${allowed.join(" or ")} creatives` }, { status: 400 });
  }

  const existing = await variantsForCampaign(camp.id);
  if (existing.length >= MAX_VARIANTS) {
    return NextResponse.json({ error: `Up to ${MAX_VARIANTS} variants per campaign — retire one first` }, { status: 400 });
  }
  if (existing.some((v) => v.creative_url === creativeUrl)) {
    return NextResponse.json({ error: "That creative is already in the test" }, { status: 400 });
  }

  // Same LEAN validation a new campaign gets: media type, weight limits and the
  // duration cap. A variant is a creative in its own right, so a link that is
  // too long is refused here even when the campaign's own creative was fine.
  const ref = parseCreativeRef(creativeUrl);
  if (!ref) {
    return NextResponse.json({ error: "creative_url must be an https link or a file uploaded to Elsku" }, { status: 400 });
  }
  const verdict = await validateCreative(db, ref, wantType);
  if (!verdict.ok) {
    return NextResponse.json(
      { error: verdict.error || "Creative failed checks", creative_scan: verdict.scan },
      { status: 400 }
    );
  }
  const scan = verdict.scan;

  const id = newId("adv");
  await db.run(
    `INSERT INTO ad_creatives (id, campaign_id, creative_type, creative_url, headline, cta_text, status, base, duration_ms, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'active', 0, ?, ?)`,
    id,
    camp.id,
    wantType,
    ref.url,
    headline || camp.headline,
    ctaText || camp.cta_text || "Visit",
    verdict.durationMs,
    Date.now()
  );
  return NextResponse.json({ id, variants: await variantsForCampaign(camp.id), creative_scan: scan }, { status: 201 });
}

/**
 * PATCH /api/ads/creatives — {id, action: retire|restore|promote|reset}: stop serving a
 * loser, bring it back, hand-pick a winner, or reopen a concluded experiment.
 */
export async function PATCH(req: Request) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const id = String(body.id || "").slice(0, 64);
  const action = String(body.action || "");
  if (!["retire", "restore", "promote", "reset"].includes(action)) {
    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  }

  const db = await getDb();
  const row = await db.get<{ id: string; campaign_id: string }>(
    `SELECT cr.id, cr.campaign_id FROM ad_creatives cr
     JOIN ad_campaigns c ON c.id = cr.campaign_id
     WHERE cr.id = ? AND c.created_by_user_id = ? AND COALESCE(c.payment_mode, 'standard') = 'standard'`,
    id,
    me.id
  );
  if (!row) return NextResponse.json({ error: "Variant not found" }, { status: 404 });

  if (action === "retire") {
    await db.run("UPDATE ad_creatives SET status = 'retired' WHERE id = ?", id);
  } else if (action === "restore") {
    await db.run("UPDATE ad_creatives SET status = 'active' WHERE id = ?", id);
  } else if (action === "promote") {
    await db.run("UPDATE ad_creatives SET status = 'active' WHERE campaign_id = ?", row.campaign_id);
    await db.run("UPDATE ad_creatives SET status = 'winner' WHERE id = ?", id);
  } else {
    await db.run("UPDATE ad_creatives SET status = 'active' WHERE campaign_id = ?", row.campaign_id);
  }
  await ensureBaseArm(row.campaign_id);
  return NextResponse.json({ ok: true, variants: await variantsForCampaign(row.campaign_id) });
}
