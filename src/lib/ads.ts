import crypto from "node:crypto";
import { getDb, newId } from "./db";
import { getCurrentUser } from "./auth";
import { clientIp } from "./clientIp";

export type AdFormat = "video_preroll" | "audio_preroll" | "image_banner" | "sponsored_poll";
export const AD_FORMATS: AdFormat[] = ["video_preroll", "audio_preroll", "image_banner", "sponsored_poll"];

export interface AdCreative {
  campaignId: string;
  advertiser: string;
  format: AdFormat;
  creativeType: "image" | "video" | "audio";
  creativeUrl: string;
  headline: string;
  brandLogoUrl: string;
  ctaText: string;
  ctaUrl: string;
}

interface CampaignRow {
  id: string;
  advertiser_name: string;
  format: AdFormat;
  creative_type: "image" | "video" | "audio";
  creative_url: string;
  headline: string;
  brand_logo_url: string;
  cta_text: string;
  cta_url: string;
  cpv_cents: number;
  creator_share_pct: number;
}

const DEDUPE_MS = 30 * 60 * 1000; // same viewer + campaign + post counts once per 30 minutes

const sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

/**
 * Pick one eligible active campaign for a format, record a monetized impression
 * (deduplicated per viewer+post per 30 min), charge its budget, and pay the creator
 * the configured share of the view cost straight into their Kora wallet.
 * Returns the creative to render, or null when nothing is eligible / viewer is the creator.
 */
export async function serveAd(format: AdFormat, postId: string | null, req: Request): Promise<AdCreative | null> {
  const me = await getCurrentUser();
  const viewerKey = adViewerKey(req, me?.id || null);
  const db = await getDb();
  const now = Date.now();

  // Never serve an ad on the creator's own content (would fake monetized views)
  if (me && postId) {
    const own = await db.get<{ author_id: string }>("SELECT author_id FROM posts WHERE id = ?", postId);
    if (own?.author_id === me.id) return null;
  }

  const camp = await db.get<CampaignRow>(
    `SELECT id, advertiser_name, format, creative_type, creative_url, headline, brand_logo_url, cta_text, cta_url, cpv_cents, creator_share_pct
     FROM ad_campaigns
     WHERE format = ? AND status = 'active'
       AND (starts_at = 0 OR starts_at <= ?)
       AND (ends_at = 0 OR ends_at >= ?)
       AND (budget_cents - spent_cents) >= cpv_cents
     ORDER BY RANDOM()
     LIMIT 1`,
    format,
    now,
    now
  );
  if (!camp) return null;

  const creative: AdCreative = {
    campaignId: camp.id,
    advertiser: camp.advertiser_name,
    format: camp.format,
    creativeType: camp.creative_type,
    creativeUrl: camp.creative_url,
    headline: camp.headline,
    brandLogoUrl: camp.brand_logo_url,
    ctaText: camp.cta_text || "Visit",
    ctaUrl: camp.cta_url,
  };

  // Dedupe: same viewer + campaign + post within 30 min — still show the ad, don't charge again
  const charged = await recordImpression(camp, format, postId, viewerKey, me?.id || null, postId ? true : true);
  void charged;
  return creative;
}

/**
 * Core spend + payout path. Deduped per viewer+campaign+post over 30 minutes by the caller's
 * viewerKey. Returns true when a charge was recorded. `payCreator` is false for sponsored poll
 * posts (the advertiser owns the post) — nobody but a third-party creator earns a share.
 */
export async function recordImpression(
  camp: CampaignRow,
  format: AdFormat,
  postId: string | null,
  viewerKey: string,
  viewerId: string | null,
  payCreator: boolean
): Promise<boolean> {
  const db = await getDb();
  const now = Date.now();

  if (postId) {
    const recent = await db.get<{ id: string }>(
      "SELECT id FROM ad_impressions WHERE campaign_id = ? AND post_id = ? AND viewer_key = ? AND created_at > ? LIMIT 1",
      camp.id,
      postId,
      viewerKey,
      now - DEDUPE_MS
    );
    if (recent) return false;
  }

  const cost = Math.max(0, Math.floor(camp.cpv_cents));
  const share = payCreator && postId ? Math.floor((cost * Math.max(0, Math.min(100, camp.creator_share_pct))) / 100) : 0;
  const fee = cost - share;

  // Budget-guarded charge: never let spent_cents exceed budget_cents, even under
  // concurrent impressions. When the budget is exhausted the ad simply isn't charged.
  const charge = await db.run(
    "UPDATE ad_campaigns SET spent_cents = spent_cents + ?, updated_at = ? WHERE id = ? AND spent_cents + ? <= budget_cents",
    cost,
    now,
    camp.id,
    cost
  );
  if (charge.changes < 1) {
    await db.run("UPDATE ad_campaigns SET status = 'ended', updated_at = ? WHERE id = ? AND spent_cents >= budget_cents", now, camp.id);
    return false;
  }
  await db.run(
    "INSERT INTO ad_impressions (id, campaign_id, user_id, post_id, format, cost_cents, creator_share_cents, viewer_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    newId("adi"),
    camp.id,
    viewerId,
    postId || null,
    format,
    cost,
    share,
    viewerKey,
    now
  );

  if (share > 0 && postId) {
    const postRow = await db.get<{ author_id: string }>("SELECT author_id FROM posts WHERE id = ?", postId);
    const creatorId = postRow?.author_id || null;
    if (creatorId) {
      await db.run(
        "UPDATE users SET wallet_balance_cents = wallet_balance_cents + ?, updated_at = ? WHERE id = ?",
        share,
        now,
        creatorId
      );
      await db.run(
        `INSERT INTO transactions (id, tx_ref, user_id, recipient_id, post_id, type, amount_cents, platform_fee_cents, creator_earning_cents, currency, status, created_at)
         VALUES (?, ?, ?, ?, ?, 'ad_revenue', ?, ?, ?, 'USD', 'completed', ?)`,
        newId("tx"),
        `adv_${crypto.randomBytes(12).toString("hex")}`,
        viewerId || creatorId,
        creatorId,
        postId,
        cost,
        fee,
        share,
        now
      );
    }
  }

  // Auto-end campaigns whose budget is now exhausted
  await db.run("UPDATE ad_campaigns SET status = 'ended', updated_at = ? WHERE id = ? AND spent_cents >= budget_cents", now, camp.id);
  return true;
}

export function adViewerKey(req: Request, meId: string | null): string {
  // Signed-in viewers are keyed by account. Anonymous ones by IP, using the shared
  // helper so a forged X-Forwarded-For cannot mint a fresh viewer (and so a fresh
  // billable impression) at will.
  const ip = clientIp(req);
  return meId || (ip && ip !== "local" ? `ip_${sha(ip).slice(0, 24)}` : "anon");
}

/**
 * Impression ping for a sponsored poll post: charge the campaign budget, but never
 * pay a creator share (the advertiser owns that post) and never charge when the
 * post author is viewing it.
 */
export async function recordSponsoredPollImpression(campaignId: string, postId: string | null, req: Request): Promise<boolean> {
  const me = await getCurrentUser();
  const viewerKey = adViewerKey(req, me?.id || null);
  const db = await getDb();
  const now = Date.now();

  if (postId && me) {
    const own = await db.get<{ author_id: string }>("SELECT author_id FROM posts WHERE id = ?", postId);
    if (own?.author_id === me.id) return false;
  }

  const camp = await db.get<CampaignRow>(
    `SELECT id, advertiser_name, format, creative_type, creative_url, headline, brand_logo_url, cta_text, cta_url, cpv_cents, creator_share_pct
     FROM ad_campaigns
     WHERE id = ? AND format = 'sponsored_poll' AND status = 'active'
       AND (starts_at = 0 OR starts_at <= ?)
       AND (ends_at = 0 OR ends_at >= ?)
       AND (budget_cents - spent_cents) >= cpv_cents`,
    campaignId,
    now,
    now
  );
  if (!camp) return false;
  return recordImpression(camp, "sponsored_poll", postId, viewerKey, me?.id || null, false);
}

export const MIN_USER_BUDGET_CENTS = 250; // $2.50
export const MIN_CPV_CENTS = 2; // $0.02 per view (50/50 share → 1¢ to the creator)

export interface CampaignFundingRow {
  id: string;
  budget_cents: number;
  spent_cents: number;
  refunded_cents: number;
  created_by_user_id: string | null;
}

/**
 * Refund the unspent portion of a user-funded (owner) campaign's escrow back to the
 * owner's wallet. House campaigns (no owner) refund nothing. Idempotent across repeat
 * calls thanks to refunded_cents accounting. Returns the refunded amount.
 */
export async function refundCampaignUnspent(camp: CampaignFundingRow): Promise<number> {
  const db = await getDb();
  const now = Date.now();
  const refund = Math.max(0, Math.floor(camp.budget_cents) - Math.floor(camp.spent_cents) - Math.floor(camp.refunded_cents));
  if (refund <= 0) return 0;
  await db.run("UPDATE ad_campaigns SET refunded_cents = refunded_cents + ?, updated_at = ? WHERE id = ?", refund, now, camp.id);
  if (!camp.created_by_user_id) return refund; // house budget — ledger only, no wallet payout
  await db.run(
    "UPDATE users SET wallet_balance_cents = wallet_balance_cents + ?, updated_at = ? WHERE id = ?",
    refund,
    now,
    camp.created_by_user_id
  );
  await db.run(
    `INSERT INTO transactions (id, tx_ref, user_id, recipient_id, post_id, type, amount_cents, platform_fee_cents, creator_earning_cents, currency, status, created_at)
     VALUES (?, ?, ?, ?, NULL, 'ad_refund', ?, 0, ?, 'USD', 'completed', ?)`,
    newId("tx"),
    `adr_${crypto.randomBytes(12).toString("hex")}`,
    camp.created_by_user_id,
    camp.created_by_user_id,
    refund,
    refund,
    now
  );
  return refund;
}
