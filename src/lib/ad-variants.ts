/**
 * Creative A/B testing (industry-standard variant rotation).
 *
 * A campaign can carry several creatives. Every served impression records the
 * variant it used, so impressions/clicks/CTR can be reported per variant. Traffic
 * is split epsilon-greedy on a smoothed CTR: most serves go to the current leader,
 * a slice keeps exploring so a slow start can't bury a better creative. Once one
 * variant has enough data and a clear margin it is auto-promoted to "winner" and
 * takes 100% of traffic — the same promotion rule an ad server applies when an
 * experiment concludes.
 */
import { getDb, newId, type SqlParam } from "./db";

/** Hard cap on variants per campaign (keeps the experiment readable). */
export const MAX_VARIANTS = 4;
/** Share of serves that keep exploring instead of exploiting the leader. */
export const VARIANT_EXPLORE_RATE = 0.25;
/** Impressions the leader needs before it can be auto-promoted. */
export const PROMOTE_MIN_IMPRESSIONS = 200;
/** Runner-up impressions required before a comparison is meaningful. */
export const PROMOTE_MIN_RUNNERUP = 50;
/** Leader must beat the runner-up's smoothed CTR by this factor. */
export const PROMOTE_CTR_MARGIN = 1.2;

export type VariantStatus = "active" | "winner" | "retired";

export interface VariantArm {
  id: string;
  campaign_id: string;
  creative_type: "image" | "video" | "audio";
  creative_url: string;
  headline: string;
  cta_text: string;
  status: VariantStatus;
  base: number;
  /** Measured length of this arm's creative in ms; 0 when it has none. */
  duration_ms: number;
  created_at: number;
  impressions: number;
  views: number;
  clicks: number;
}

const ARM_SELECT = `SELECT cr.id, cr.campaign_id, cr.creative_type, cr.creative_url, cr.headline, cr.cta_text,
       COALESCE(cr.status, 'active') as status, COALESCE(cr.base, 0) as base,
       COALESCE(cr.duration_ms, 0) as duration_ms, cr.created_at,
       (SELECT COUNT(*) FROM ad_impressions i WHERE i.creative_id = cr.id) AS impressions,
       (SELECT COUNT(*) FROM ad_impressions i WHERE i.creative_id = cr.id AND i.charged = 1) AS views,
       (SELECT COUNT(*) FROM ad_clicks k WHERE k.creative_id = cr.id) AS clicks
FROM ad_creatives cr`;

/** Bayesian-smoothed CTR so a variant with two lucky clicks can't dominate. */
function smoothedCtr(arm: VariantArm): number {
  return (Number(arm.clicks) + 1) / (Number(arm.impressions) + 40);
}

/**
 * The campaign's own creative, registered as variant 0 the first time anyone
 * touches its variant set — so every arm (including the original) has real ids and
 * gets attributed traffic. Idempotent.
 */
export async function ensureBaseArm(campaignId: string): Promise<void> {
  const db = await getDb();
  const existing = await db.get<{ n: number }>("SELECT COUNT(*) as n FROM ad_creatives WHERE campaign_id = ?", campaignId);
  if (Number(existing?.n || 0) > 0) return;
  const camp = await db.get<{ creative_type: string; creative_url: string; headline: string; cta_text: string; creative_duration_ms: number }>(
    "SELECT creative_type, creative_url, headline, cta_text, COALESCE(creative_duration_ms, 0) as creative_duration_ms FROM ad_campaigns WHERE id = ?",
    campaignId
  );
  if (!camp?.creative_url) return;
  await db.run(
    `INSERT INTO ad_creatives (id, campaign_id, creative_type, creative_url, headline, cta_text, status, base, duration_ms, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'active', 1, ?, 0)`,
    newId("adv"),
    campaignId,
    String(camp.creative_type || "image"),
    camp.creative_url,
    String(camp.headline || ""),
    String(camp.cta_text || ""),
    Number(camp.creative_duration_ms) || 0
  );
}

interface WinnerRow {
  id: string;
  creative_type: "image" | "video" | "audio";
  creative_url: string;
  headline: string;
  cta_text: string;
  status: VariantStatus;
  impressions: number;
  clicks: number;
}

/**
 * Choose which creative to serve, and auto-promote the winner when the experiment
 * has concluded. Returns null when the campaign has no usable variants (caller then
 * falls back to the creative stored on the campaign itself).
 */
export async function pickCreativeArm(camp: {
  id: string;
  creative_type: "image" | "video" | "audio";
  creative_url: string;
  headline: string;
  cta_text: string;
}): Promise<WinnerRow | null> {
  const db = await getDb();
  await ensureBaseArm(camp.id);
  const arms = (await db.all(ARM_SELECT + " WHERE cr.campaign_id = ? ORDER BY cr.created_at ASC, cr.id ASC", camp.id)) as VariantArm[];
  const live = arms.filter((a) => a.status !== "retired");
  if (live.length === 0) return null;

  const winner = live.find((a) => a.status === "winner");
  if (winner) {
    return {
      id: winner.id,
      creative_type: winner.creative_type,
      creative_url: winner.creative_url,
      headline: winner.headline,
      cta_text: winner.cta_text,
      status: winner.status,
      impressions: Number(winner.impressions),
      clicks: Number(winner.clicks),
    };
  }

  // Epsilon-greedy: explore keeps weaker arms in the race until data settles.
  const pick =
    Math.random() < VARIANT_EXPLORE_RATE
      ? live[Math.floor(Math.random() * live.length)]
      : live.reduce((best, a) => (smoothedCtr(a) > smoothedCtr(best) ? a : best), live[0]);

  // Auto-promotion: clear leader with enough data takes all the traffic.
  if (live.length > 1) {
    const ranked = [...live].sort((a, b) => smoothedCtr(b) - smoothedCtr(a));
    const [first, second] = ranked;
    if (
      Number(first.impressions) >= PROMOTE_MIN_IMPRESSIONS &&
      Number(second.impressions) >= PROMOTE_MIN_RUNNERUP &&
      smoothedCtr(first) >= smoothedCtr(second) * PROMOTE_CTR_MARGIN
    ) {
      await db
        .run("UPDATE ad_creatives SET status = 'winner' WHERE id = ?", first.id)
        .catch(() => undefined);
    }
  }

  return {
    id: pick.id,
    creative_type: pick.creative_type,
    creative_url: pick.creative_url,
    headline: pick.headline,
    cta_text: pick.cta_text,
    status: pick.status,
    impressions: Number(pick.impressions),
    clicks: Number(pick.clicks),
  };
}

/** All variants with their performance, grouped by campaign, for one advertiser. */
export async function variantsForAdvertiser(userId: string): Promise<Record<string, VariantArm[]>> {
  const db = await getDb();
  const rows = (await db.all(
    ARM_SELECT + " JOIN ad_campaigns c ON c.id = cr.campaign_id WHERE c.created_by_user_id = ? ORDER BY cr.created_at ASC, cr.id ASC",
    userId as SqlParam
  )) as VariantArm[];
  const out: Record<string, VariantArm[]> = {};
  for (const r of rows) {
    (out[r.campaign_id] ||= []).push(r);
  }
  return out;
}

/** One campaign's variants (ownership enforced by the caller). */
export async function variantsForCampaign(campaignId: string): Promise<VariantArm[]> {
  const db = await getDb();
  await ensureBaseArm(campaignId);
  const rows = (await db.all(ARM_SELECT + " WHERE cr.campaign_id = ? ORDER BY cr.created_at ASC, cr.id ASC", campaignId)) as VariantArm[];
  return rows;
}
