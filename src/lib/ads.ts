import crypto from "node:crypto";
import { getDb, newId, type SqlParam } from "./db";
import { getCurrentUser } from "./auth";
import { canViewPost, type PostReadContext } from "./circles";
import { clientIp } from "./clientIp";
import { interestMatch, tagsForText } from "./ad-taxonomy";
import { pickCreativeArm } from "./ad-variants";
import { checkAssetCreative, scanCreative, type AssetCreative, type CreativeRef, type CreativeScan } from "./ad-policy";
import { measureStoredAssetDuration } from "./media";

export type AdFormat =
  | "video_preroll"
  | "audio_preroll"
  | "image_banner"
  | "sponsored_poll"
  | "story_interstitial"
  | "rewarded_video";
type Db = Awaited<ReturnType<typeof getDb>>;

export interface CreativeVerdict {
  ok: boolean;
  /** What to tell the advertiser when ok is false. */
  error: string | null;
  /** Stored on the campaign as creative_scan, whichever source it came from. */
  scan: CreativeScan | null;
  /** Measured length in ms; 0 when the creative has no length or none was read. */
  durationMs: number;
  url: string;
}

/**
 * Check a campaign's creative, whichever way it arrived.
 *
 * An uploaded asset is verified against the stored file: the media kind has to
 * match the creative type, the asset has to be publicly servable, and its
 * measured duration has to fit the cap. A link is fetched and scanned for type,
 * LEAN weight and duration. Both produce the same CreativeScan, so it can be
 * stored on the campaign and shown to whoever reviews it without knowing which
 * path the creative took.
 */
export async function validateCreative(db: Db, ref: CreativeRef, creativeType: string): Promise<CreativeVerdict> {
  if (ref.kind === "url") {
    const scan = await scanCreative(ref.url, creativeType);
    return {
      ok: scan.ok,
      error: scan.ok ? null : `Creative failed checks: ${scan.flags.join("; ") || "unreachable"}`,
      scan,
      durationMs: scan.durationMs ?? 0,
      url: ref.url,
    };
  }

  const asset = await db.get<AssetCreative>(
    "SELECT mime_type, COALESCE(purpose, '') as purpose, size_bytes, COALESCE(duration_ms, 0) as duration_ms FROM media_assets WHERE id = ?",
    ref.assetId
  );
  if (!asset) {
    return { ok: false, error: "That uploaded creative is no longer available. Upload it again.", scan: null, durationMs: 0, url: ref.url };
  }
  // Stored before durations were recorded: measure it from the file rather than
  // refusing it as unknown.
  if (Number(asset.duration_ms) <= 0 && (creativeType === "video" || creativeType === "audio")) {
    const measured = await measureStoredAssetDuration(ref.assetId);
    if (measured !== null) asset.duration_ms = measured;
  }
  const checked = checkAssetCreative(asset, creativeType);
  return { ok: checked.ok, error: checked.error, scan: checked.scan, durationMs: checked.durationMs ?? 0, url: ref.url };
}

export const AD_FORMATS: AdFormat[] = [
  "video_preroll",
  "audio_preroll",
  "image_banner",
  "sponsored_poll",
  "story_interstitial",
  "rewarded_video",
];

/** Which creative media types each format accepts (enforced at creation and per variant). */
export const FORMAT_CREATIVE_TYPES: Record<AdFormat, Array<"image" | "video" | "audio">> = {
  // A pre-roll may be a video or a static card — the player renders both.
  video_preroll: ["video", "image"],
  audio_preroll: ["audio"],
  image_banner: ["image"],
  story_interstitial: ["image", "video"],
  rewarded_video: ["image", "video"],
  sponsored_poll: [],
};

export interface AdCreative {
  /** Reserved (uncharged) impression id; the client's viewability beacon charges it. */
  serveId?: string;
  /** Which A/B creative variant was served ("" = the campaign's own creative). */
  creativeId?: string;
  /** Transparency: why this viewer matched this campaign. */
  whyReasons?: string[];
  /** Whether personalisation was allowed for this viewer at serve time. */
  personalized?: boolean;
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
  target_locations?: string;
  target_gender?: string;
  target_age_min?: number;
  target_age_max?: number;
  target_interests?: string;
  target_audience?: string;
  budget_cents?: number;
  spent_cents?: number;
  refunded_cents?: number;
  payment_mode?: string;
  starts_at?: number;
  ends_at?: number;
  created_at?: number;
  created_by_user_id?: string;
  target_segment?: string;
  active_hours?: string;
}

const DEDUPE_MS = 30 * 60 * 1000; // same viewer + campaign + post counts once per 30 minutes
/** MRC-style frequency cap: served impressions per campaign+viewer per UTC day. */
export const FREQ_CAP_PER_DAY = 3;
/** How long a reserved impression waits for its viewability beacon before it can't be charged. */
export const VIEW_BEACON_WINDOW_MS = 10 * 60 * 1000;
/** Rewarded ads: share of the price the viewer earns back on a verified completion. */
export const REWARD_SHARE_PCT = 50;
/** Rewarded ads: completions a viewer may claim per UTC day. */
export const REWARD_CAP_PER_DAY = 10;
/** Rewarded ads: minimum time between serve and claim, so a completion can't be instant. */
export const REWARD_MIN_ELAPSED_MS = 15 * 1000;
/** Rewarded ads: a serve stops being claimable after this. */
export const REWARD_WINDOW_MS = 60 * 60 * 1000;
/** Version string recorded with each ad-targeting consent grant. */
export const AD_CONSENT_VERSION = "v1";

// Auction priors (Bayesian smoothing): a brand-new campaign starts at the
// house view-rate / CTR and earns its true score as data arrives.
const PVIEW_PRIOR = 0.7;
const PVIEW_WEIGHT = 5;
const PCTR_PRIOR = 0.02;
const PCTR_WEIGHT = 20;
/** 1-in-10 serves explores a random eligible campaign so new advertisers can learn. */
const EXPLORE_RATE = 0.1;

const sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

/**
 * Pick one eligible active campaign for a format and reserve a budgeted serve
 * (deduplicated per viewer+post per 30 min). Paid/standard views can pay an eligible
 * creator the configured share; Free views only advance the delivery cap.
 * Returns the creative to render, or null when nothing is eligible / viewer is the creator.
 */
/** Exact age in whole years from a full ISO birth date, or null when unknown/implausible. */
export function viewerAge(birthDate: string, now = Date.now()): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(birthDate || "").trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y < 1900 || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  if (Number.isNaN(Date.parse(`${m[1]}-${m[2]}-${m[3]}T00:00:00Z`))) return null;
  const nowD = new Date(now);
  let age = nowD.getUTCFullYear() - y;
  const hadBirthday = nowD.getUTCMonth() + 1 > mo || (nowD.getUTCMonth() + 1 === mo && nowD.getUTCDate() >= d);
  if (!hadBirthday) age -= 1;
  return age >= 0 && age < 130 ? age : null;
}

/**
 * Gender + age-range gate shared by campaign serving, sponsored-poll charges and
 * boosted-post ranking. Empty/0 means "everyone"; a set criterion only matches
 * viewers whose profile actually declares it (unknown never matches a target).
 */
export function matchesDemographics(
  t: { target_gender?: string; target_age_min?: number; target_age_max?: number },
  viewer: { gender?: string | null; birth_date?: string | null }
): boolean {
  const g = String(t.target_gender || "").toLowerCase();
  if (g && String(viewer.gender || "").toLowerCase() !== g) return false;
  const min = Number(t.target_age_min || 0);
  const max = Number(t.target_age_max || 0);
  if (min > 0 || max > 0) {
    const age = viewerAge(String(viewer.birth_date || ""));
    if (age === null) return false;
    if (min > 0 && age < min) return false;
    if (max > 0 && age > max) return false;
  }
  return true;
}

export async function serveAd(format: AdFormat, postId: string | null, req: Request): Promise<AdCreative | null> {
  const me = await getCurrentUser();
  const viewerKey = adViewerKey(req, me?.id || null);
  const db = await getDb();
  const now = Date.now();

  // Publisher controls: creators can switch ads off on their content entirely,
  // or block interest categories they don't want monetizing their posts.
  // Context eligibility is checked first: a guessed post id must not serve ads,
  // create billable impressions, or use private Circle text for targeting.
  let publisherGate: { adsOn: number; blocked: string[] } | null = null;
  let postContext = "";
  if (postId) {
    const post = await db.get<{
      id: string;
      author_id: string;
      community_id: string | null;
      community_visibility: string;
      flagged_at: number;
      author_is_private: number;
      author_is_suspended: number;
      ads_on_my_content: number;
      ad_blocked_categories: string;
      community: string;
      category: string;
      content: string;
    }>(
      `SELECT p.id, p.author_id, p.community_id,
              COALESCE(p.community_visibility, 'public') as community_visibility,
              COALESCE(p.flagged_at, 0) as flagged_at,
              COALESCE(u.is_private, 0) as author_is_private,
              COALESCE(u.is_suspended, 0) as author_is_suspended,
              COALESCE(u.ads_on_my_content, 1) as ads_on_my_content,
              COALESCE(u.ad_blocked_categories, '') as ad_blocked_categories,
              COALESCE(cm.name, '') as community, COALESCE(cm.category, '') as category,
              COALESCE(p.content, '') as content
       FROM posts p
       JOIN users u ON u.id = p.author_id
       LEFT JOIN communities cm ON cm.id = p.community_id
       WHERE p.id = ?`,
      postId
    );
    if (!post || Number(post.flagged_at) > 0 || !(await canViewPost(db, post as PostReadContext, me?.id))) return null;
    // Serving on your own content is still forbidden — it would fake monetized views.
    if (me && post.author_id === me.id) return null;
    if (Number(post.ads_on_my_content) === 0) return null;
    publisherGate = {
      adsOn: Number(post.ads_on_my_content),
      blocked: String(post.ad_blocked_categories || "").split(",").map((s) => s.trim()).filter(Boolean),
    };
    postContext = `${post.content} ${post.community} ${post.category}`.toLowerCase();
  }

  const candidates = await db.all<CampaignRow>(
    `SELECT id, advertiser_name, format, creative_type, creative_url, headline, brand_logo_url, cta_text, cta_url, cpv_cents, creator_share_pct,
            budget_cents, spent_cents, COALESCE(refunded_cents, 0) as refunded_cents,
            COALESCE(payment_mode, 'standard') as payment_mode, starts_at, ends_at, created_at, created_by_user_id,
            COALESCE(target_segment, '') as target_segment,
            COALESCE(active_hours, '') as active_hours,
            COALESCE(target_locations, '') as target_locations,
            COALESCE(target_gender, '') as target_gender,
            COALESCE(target_age_min, 0) as target_age_min,
            COALESCE(target_age_max, 0) as target_age_max,
            COALESCE(target_interests, '') as target_interests,
            COALESCE(target_audience, 'all') as target_audience
     FROM ad_campaigns
     WHERE format = ? AND status = 'active'
       AND (starts_at = 0 OR starts_at <= ?)
       AND (ends_at = 0 OR ends_at >= ?)
       AND (budget_cents - spent_cents - COALESCE(refunded_cents, 0)) >= cpv_cents
       AND (? = 0 OR COALESCE(payment_mode, 'standard') = 'standard')`,
    format,
    now,
    now,
    format === 'rewarded_video' && !postId ? 1 : 0
  );
  if (!candidates.length) return null;

  const userLocation = String((me as { location?: string } | null)?.location || "").toLowerCase();
  const userBio = String((me as { bio?: string } | null)?.bio || "").toLowerCase();
  const interestHaystack = `${postContext} ${userBio}`.trim();
  const viewerTags = tagsForText(userBio);

  // Frequency cap per campaign+viewer for today (UTC).
  const dayStart = new Date(now).setUTCHours(0, 0, 0, 0);
  const freqRows = await db.all<{ campaign_id: string; c: number }>(
    "SELECT campaign_id, COUNT(*) as c FROM ad_impressions WHERE viewer_key = ? AND created_at >= ? GROUP BY campaign_id",
    viewerKey,
    dayStart
  );
  const freq = new Map(freqRows.map((r) => [r.campaign_id, Number(r.c || 0)]));

  // Personalisation requires an account with consent granted and the switch on.
  // Signed-out viewers and opted-out users only ever see untargeted campaigns.
  const canPersonalize =
    Boolean(me) &&
    Number((me as { personalized_ads?: number }).personalized_ads ?? 1) === 1 &&
    Number((me as { ad_consent_at?: number }).ad_consent_at || 0) > 0;

  const matching: CampaignRow[] = [];
  const reasonsByCamp = new Map<string, string[]>();
  for (const c of candidates) {
    if ((freq.get(c.id) || 0) >= FREQ_CAP_PER_DAY) continue;
    const hasAnyTarget =
      Boolean(String(c.target_gender || "")) ||
      Number(c.target_age_min || 0) > 0 ||
      Number(c.target_age_max || 0) > 0 ||
      Boolean(String(c.target_locations || "").trim()) ||
      Boolean(String(c.target_interests || "").trim()) ||
      String(c.target_audience || "all").toLowerCase() !== "all";
    if (!canPersonalize && hasAnyTarget) continue;
    const reasons: string[] = [];
    if (!matchesDemographics(c, me || {})) continue;
    if (String(c.target_gender || "")) {
      reasons.push(`Your private gender setting matches this advertiser's audience`);
    }
    if (Number(c.target_age_min || 0) > 0 || Number(c.target_age_max || 0) > 0) {
      reasons.push(
        `Your age falls inside the advertiser's range (${Number(c.target_age_min || 0) || "any"}–${Number(c.target_age_max || 0) || "any"})`
      );
    }
    const audience = String(c.target_audience || "all").toLowerCase();
    if (audience === "verified" && !Number((me as { is_verified?: number } | null)?.is_verified || 0)) continue;
    if (audience === "pro" && Number((me as { pro_until?: number } | null)?.pro_until || 0) <= now) continue;
    if (audience === "verified") reasons.push("The advertiser chose to reach verified accounts");
    if (audience === "pro") reasons.push("The advertiser chose to reach Elsku Pro subscribers");
    const locs = String(c.target_locations || "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (locs.length > 0) {
      const hit = locs.find((l) => userLocation.includes(l));
      if (!userLocation || !hit) continue;
      reasons.push(`Your profile location matches “${hit}”`);
    }
    // Dayparting: "8-20" style local-hour window; empty = all day.
    const hours = String(c.active_hours || "");
    if (hours) {
      const [hs, he] = hours.split("-").map((x) => Number(x));
      const hr = new Date(now).getHours();
      if (Number.isFinite(hs) && Number.isFinite(he) && he > hs && (hr < hs || hr >= he)) continue;
    }
    const im = interestMatch(String(c.target_interests || ""), viewerTags, interestHaystack);
    if (!im.matched) continue;
    if (publisherGate && publisherGate.blocked.length) {
      const campIds = String(c.target_interests || "").split(",").map((s) => s.trim()).filter(Boolean);
      const clash = campIds.some((id) => publisherGate!.blocked.includes(id)) ||
        // untargeted campaigns still respect a creator who blocked the post's own context? keep: only category clashes
        false;
      if (clash) continue;
    }
    if (im.via) reasons.push(`Matches your interest category: ${im.via}`);
    const seg = String(c.target_segment || "");
    if (seg && !(await segmentMatches(seg, c.created_by_user_id || "", me, viewerTags))) continue;
    if (seg === "followers") reasons.push("You follow this advertiser on Elsku");
    if (seg === "clickers") reasons.push("You interacted with this advertiser's ads before");
    if (seg === "converters") reasons.push("You took an action on this advertiser's site before");
    if (seg === "lookalike") reasons.push("You're similar to this advertiser's best customers");
    if (!reasons.length) {
      reasons.push(
        canPersonalize
          ? "Broad campaign — no personalisation was used to show you this ad"
          : "Untargeted campaign — shown to everyone"
      );
    }
    matching.push(c);
    reasonsByCamp.set(c.id, reasons);
  }

  if (!matching.length) return null;

  // Linear pacing: a campaign may not spend faster than 125% of its even
  // flight pace, so budgets last the whole flight instead of dying at dawn.
  const paced = matching.filter((c) => pacingAllowed(c, now));
  if (!paced.length) return null;

  // eCPM-ranked auction: score = bid x predicted view-rate x quality(CTR).
  const ph = paced.map(() => "?").join(",");
  const statRows = await db.all<{ campaign_id: string; serves: number; views: number }>(
    `SELECT campaign_id, COUNT(*) as serves, COALESCE(SUM(charged), 0) as views
     FROM ad_impressions WHERE campaign_id IN (${ph}) GROUP BY campaign_id`,
    ...paced.map((c) => c.id)
  );
  const clickRows = await db.all<{ campaign_id: string; c: number }>(
    `SELECT campaign_id, COUNT(*) as c FROM ad_clicks WHERE campaign_id IN (${ph}) GROUP BY campaign_id`,
    ...paced.map((c) => c.id)
  );
  const stats = new Map(statRows.map((r) => [r.campaign_id, r]));
  const clicks = new Map(clickRows.map((r) => [r.campaign_id, Number(r.c || 0)]));
  const scored = paced.map((c) => {
    const st = stats.get(c.id);
    const serves = Number(st?.serves || 0);
    const views = Number(st?.views || 0);
    const kl = clicks.get(c.id) || 0;
    const pView = (views + PVIEW_WEIGHT * PVIEW_PRIOR) / (serves + PVIEW_WEIGHT);
    const pCTR = (kl + PCTR_WEIGHT * PCTR_PRIOR) / (views + PCTR_WEIGHT);
    const quality = Math.max(0.75, Math.min(1.3, pCTR / PCTR_PRIOR));
    return { c, pView, score: Math.max(1, Math.floor(c.cpv_cents)) * pView * quality };
  });
  scored.sort((a, b) => b.score - a.score);
  const winner = Math.random() < EXPLORE_RATE ? scored[Math.floor(Math.random() * scored.length)] : scored[0];
  // Generalised second price: the minimum bid that would still have won,
  // converted back through the winner's view-rate; floored and capped.
  const runner = scored.find((s) => s !== winner);
  const bid = Math.max(1, Math.floor(winner.c.cpv_cents));
  const price = runner
    ? Math.max(MIN_CPV_CENTS, Math.min(bid, Math.round(runner.score / Math.max(winner.pView, 0.01))))
    : bid;
  const camp = winner.c;
  const auctionPrice = price;

  // A/B creative rotation: the campaign may carry several variants; every served
  // impression is attributed to the one actually shown.
  const arm = await pickCreativeArm(camp).catch(() => null);
  const creative: AdCreative = {
    campaignId: camp.id,
    advertiser: camp.advertiser_name,
    format: camp.format,
    creativeType: arm?.creative_type || camp.creative_type,
    creativeUrl: arm?.creative_url || camp.creative_url,
    headline: arm?.headline || camp.headline,
    brandLogoUrl: camp.brand_logo_url,
    ctaText: arm?.cta_text || camp.cta_text || "Visit",
    ctaUrl: camp.cta_url,
    creativeId: arm?.id || "",
  };


  // Reserve the impression; the client's viewability beacon (/api/ads/view) charges it
  // only after the creative was actually seen (MRC-style viewability).
  creative.serveId = await recordServe(camp, format, postId, viewerKey, me?.id || null, auctionPrice, creative.creativeId || "");
  creative.whyReasons = reasonsByCamp.get(camp.id) || [];
  creative.personalized = canPersonalize;
  return creative;
}

/**
 * First-party segments: followers of the advertiser, past clickers, past
 * converters, or lookalikes (viewers sharing the seed audience's top interest
 * tags). Consent-gated upstream — these only run for personalised viewers.
 */
async function segmentMatches(
  seg: string,
  ownerId: string,
  me: { id: string } | null,
  viewerTags: string[]
): Promise<boolean> {
  if (!me || !ownerId) return false;
  const db = await getDb();
  if (seg === "followers") {
    return Boolean(await db.get("SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?", me.id, ownerId));
  }
  if (seg === "clickers") {
    return Boolean(
      await db.get(
        "SELECT 1 FROM ad_clicks k JOIN ad_campaigns c ON c.id = k.campaign_id WHERE k.user_id = ? AND c.created_by_user_id = ? LIMIT 1",
        me.id,
        ownerId
      )
    );
  }
  if (seg === "converters") {
    return Boolean(
      await db.get(
        `SELECT 1 FROM ad_conversions v
         JOIN ad_clicks k ON k.id = v.click_id
         JOIN ad_campaigns c ON c.id = k.campaign_id
         WHERE k.user_id = ? AND c.created_by_user_id = ? LIMIT 1`,
        me.id,
        ownerId
      )
    );
  }
  if (seg === "lookalike") {
    const seeds = await db.all<{ bio: string }>(
      `SELECT COALESCE(u.bio, '') as bio FROM ad_clicks k
       JOIN ad_campaigns c ON c.id = k.campaign_id
       JOIN users u ON u.id = k.user_id
       WHERE c.created_by_user_id = ? AND k.user_id IS NOT NULL
       GROUP BY u.id LIMIT 200`,
      ownerId
    );
    if (!seeds.length) return false;
    const counts = new Map<string, number>();
    for (const s of seeds) for (const t of tagsForText(s.bio)) counts.set(t, (counts.get(t) || 0) + 1);
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([t]) => t);
    return top.some((t) => viewerTags.includes(t));
  }
  return true;
}

/** Even-flight pacing gate: spend may run at most 25% ahead of linear pace. */
function pacingAllowed(c: CampaignRow, now: number): boolean {
  const budget = Math.max(0, Number(c.budget_cents || 0) - Number(c.refunded_cents || 0));
  const spent = Number(c.spent_cents || 0);
  if (budget <= 0) return true;
  const start = Number(c.starts_at || 0) || Number(c.created_at || now);
  const end = Number(c.ends_at || 0) || start + 7 * 24 * 3600 * 1000;
  if (end <= start) return true;
  const frac = Math.min(1, Math.max(0, (now - start) / (end - start)));
  return spent <= budget * frac * 1.25 + Number(c.cpv_cents || 0);
}

/** Insert an uncharged served-impression row (with its auction price) and return its id. */
async function recordServe(
  camp: CampaignRow,
  format: AdFormat,
  postId: string | null,
  viewerKey: string,
  viewerId: string | null,
  priceCents: number,
  creativeId = ""
): Promise<string> {
  const db = await getDb();
  const id = newId("adi");
  await db.run(
    "INSERT INTO ad_impressions (id, campaign_id, user_id, post_id, format, cost_cents, creator_share_cents, viewer_key, created_at, charged, price_cents, creative_id) VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?, 0, ?, ?)",
    id,
    camp.id,
    viewerId,
    postId || null,
    format,
    viewerKey,
    Date.now(),
    Math.max(0, Math.floor(priceCents)),
    creativeId
  );
  return id;
}

/**
 * Viewability beacon: charges a reserved impression exactly once. The row is claimed
 * first (charged 0→1) so concurrent beacons cannot double-count; delivery budget is
 * advanced and eligible Paid/standard creator earnings are settled like recordImpression.
 */
export async function chargeView(serveId: string): Promise<{ charged: boolean; reason?: string }> {
  const db = await getDb();
  const now = Date.now();
  const row = await db.get<{
    id: string;
    charged: number;
    campaign_id: string;
    post_id: string | null;
    user_id: string | null;
    created_at: number;
    price_cents: number;
  }>("SELECT id, charged, campaign_id, post_id, user_id, created_at, price_cents FROM ad_impressions WHERE id = ?", serveId);
  if (!row) return { charged: false, reason: "unknown serve" };
  if (Number(row.charged) === 1) return { charged: false, reason: "already charged" };
  if (now - Number(row.created_at) > VIEW_BEACON_WINDOW_MS) return { charged: false, reason: "beacon window expired" };

  const claim = await db.run("UPDATE ad_impressions SET charged = 1 WHERE id = ? AND charged = 0", row.id);
  if (claim.changes < 1) return { charged: false, reason: "already charged" };

  const camp = await db.get<CampaignRow & { status: string }>(
    `SELECT id, advertiser_name, format, creative_type, creative_url, headline, brand_logo_url, cta_text, cta_url,
            cpv_cents, creator_share_pct, COALESCE(payment_mode, 'standard') as payment_mode,
            COALESCE(refunded_cents, 0) as refunded_cents, created_by_user_id, status
     FROM ad_campaigns WHERE id = ?`,
    row.campaign_id
  );
  if (!camp || camp.status !== "active") return { charged: false, reason: "campaign not active" };

  // Auction price wins when present (second-price); legacy rows fall back to bid.
  // Free campaigns still consume their delivery cap, but their served impressions
  // have no financial cost and cannot contribute to revenue or user payouts.
  const deliveryCost = Math.max(0, Number(row.price_cents || 0) > 0 ? Number(row.price_cents) : Math.floor(camp.cpv_cents));
  const postId = row.post_id;
  const cost = camp.payment_mode === "free" ? 0 : deliveryCost;
  const share = postId
    ? Math.floor((cost * Math.max(0, Math.min(100, camp.creator_share_pct))) / 100)
    : 0;
  const fee = cost - share;

  const charge = await db.run(
    `UPDATE ad_campaigns SET spent_cents = spent_cents + ?, updated_at = ?
     WHERE id = ? AND status = 'active'
       AND spent_cents + ? + COALESCE(refunded_cents, 0) <= budget_cents`,
    deliveryCost,
    now,
    camp.id,
    deliveryCost
  );
  if (charge.changes < 1) {
    await db.run(
      "UPDATE ad_campaigns SET status = 'ended', updated_at = ? WHERE id = ? AND spent_cents + COALESCE(refunded_cents, 0) >= budget_cents",
      now,
      camp.id
    );
    return { charged: false, reason: "budget exhausted" };
  }
  await db.run("UPDATE ad_impressions SET cost_cents = ?, creator_share_cents = ? WHERE id = ?", cost, share, row.id);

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
        (camp.payment_mode === "paid" && camp.created_by_user_id) || row.user_id || creatorId,
        creatorId,
        postId,
        cost,
        fee,
        share,
        now
      );
    }
  }

  await db.run(
    "UPDATE ad_campaigns SET status = 'ended', updated_at = ? WHERE id = ? AND spent_cents + COALESCE(refunded_cents, 0) >= budget_cents",
    now,
    camp.id
  );
  return { charged: true };
}

/**
 * Rewarded ads: the viewer earns a share of the price the advertiser paid, but only for a
 * verified completion — the impression must already be charged (viewability beacon fired),
 * belong to this viewer, be a rewarded_video serve, and be old enough that nobody can claim
 * instantly. The row is claimed first (rewarded 0→1) so a double-tap can't pay twice, then
 * the daily cap is checked before any money moves.
 */
export async function claimReward(
  serveId: string,
  me: { id: string } | null,
  req: Request
): Promise<{ rewarded: boolean; reward_cents?: number; reason?: string }> {
  const db = await getDb();
  const now = Date.now();
  const row = await db.get<{
    id: string;
    charged: number;
    rewarded: number;
    campaign_id: string;
    user_id: string | null;
    viewer_key: string;
    created_at: number;
    price_cents: number;
    cost_cents: number;
    format: string;
  }>(
    `SELECT id, charged, COALESCE(rewarded, 0) as rewarded, campaign_id, user_id, viewer_key, created_at,
            price_cents, cost_cents, format
     FROM ad_impressions WHERE id = ?`,
    serveId
  );
  if (!row) return { rewarded: false, reason: "unknown serve" };
  if (row.format !== "rewarded_video") return { rewarded: false, reason: "not a rewarded ad" };

  const campaign = await db.get<{ payment_mode: string }>(
    "SELECT COALESCE(payment_mode, 'standard') as payment_mode FROM ad_campaigns WHERE id = ?",
    row.campaign_id
  );
  if (!campaign) return { rewarded: false, reason: "campaign no longer available" };
  if (campaign.payment_mode !== "standard") {
    return { rewarded: false, reason: "This admin campaign does not pay viewers" };
  }

  const viewerKey = adViewerKey(req, me?.id || null);
  const owner = me?.id || null;
  if (owner && row.user_id && row.user_id !== owner) return { rewarded: false, reason: "not your serve" };
  if (!owner && row.viewer_key !== viewerKey) return { rewarded: false, reason: "not your serve" };
  if (Number(row.charged) !== 1) return { rewarded: false, reason: "view not verified yet" };
  if (Number(row.rewarded) === 1) return { rewarded: false, reason: "already rewarded" };
  const age = now - Number(row.created_at);
  if (age > REWARD_WINDOW_MS) return { rewarded: false, reason: "this ad expired" };
  if (age < REWARD_MIN_ELAPSED_MS) return { rewarded: false, reason: "watch the ad to the end" };

  const dayStart = new Date(now).setUTCHours(0, 0, 0, 0);
  const today = await db.get<{ n: number; cents: number }>(
    "SELECT COUNT(*) as n, COALESCE(SUM(reward_cents), 0) as cents FROM ad_impressions WHERE viewer_key = ? AND rewarded = 1 AND created_at >= ?",
    row.viewer_key,
    dayStart
  );
  if (Number(today?.n || 0) >= REWARD_CAP_PER_DAY) {
    return { rewarded: false, reason: `Daily reward limit reached (${REWARD_CAP_PER_DAY}) — come back tomorrow` };
  }

  const paid = Math.max(0, Number(row.cost_cents || 0) || Number(row.price_cents || 0));
  const reward = Math.max(1, Math.round((paid * REWARD_SHARE_PCT) / 100));

  const claim = await db.run(
    "UPDATE ad_impressions SET rewarded = 1, reward_cents = ? WHERE id = ? AND rewarded = 0",
    reward,
    row.id
  );
  if (claim.changes < 1) return { rewarded: false, reason: "already rewarded" };

  if (owner) {
    await db.run(
      "UPDATE users SET wallet_balance_cents = wallet_balance_cents + ?, ad_rewards_total_cents = COALESCE(ad_rewards_total_cents, 0) + ?, updated_at = ? WHERE id = ?",
      reward,
      reward,
      now,
      owner
    );
    await db.run(
      `INSERT INTO transactions (id, tx_ref, user_id, recipient_id, post_id, type, amount_cents, platform_fee_cents, creator_earning_cents, currency, status, created_at)
       VALUES (?, ?, ?, ?, NULL, 'ad_reward', ?, 0, ?, 'USD', 'completed', ?)`,
      newId("tx"),
      `adr_${crypto.randomBytes(12).toString("hex")}`,
      owner,
      owner,
      reward,
      reward,
      now
    );
  }
  return { rewarded: true, reward_cents: reward };
}

/** Today's rewarded-ad position for the signed-in viewer (wallet "Watch & earn" card). */
export async function rewardStatus(me: { id: string } | null, req: Request): Promise<{
  signed_in: boolean;
  remaining_today: number;
  earned_today_cents: number;
  earned_total_cents: number;
  cap_per_day: number;
}> {
  const db = await getDb();
  const now = Date.now();
  const dayStart = new Date(now).setUTCHours(0, 0, 0, 0);
  const viewerKey = adViewerKey(req, me?.id || null);
  const today = await db.get<{ n: number; cents: number }>(
    "SELECT COUNT(*) as n, COALESCE(SUM(reward_cents), 0) as cents FROM ad_impressions WHERE viewer_key = ? AND rewarded = 1 AND created_at >= ?",
    viewerKey,
    dayStart
  );
  const total = me
    ? await db.get<{ cents: number }>("SELECT COALESCE(ad_rewards_total_cents, 0) as cents FROM users WHERE id = ?", me.id)
    : null;
  const claimed = Number(today?.n || 0);
  return {
    signed_in: Boolean(me),
    remaining_today: Math.max(0, REWARD_CAP_PER_DAY - claimed),
    earned_today_cents: Number(today?.cents || 0),
    earned_total_cents: Number(total?.cents || 0),
    cap_per_day: REWARD_CAP_PER_DAY,
  };
}

/**
 * Core delivery-budget + payout path. Deduped per viewer+campaign+post over 30 minutes by
 * the caller's viewerKey. `payCreator` is false for sponsored poll posts (the advertiser
 * owns the post), so only third-party content creators can earn a share.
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

  const deliveryCost = Math.max(0, Math.floor(camp.cpv_cents));
  // Free house ads use their budget as a delivery cap, not an advertiser balance.
  const cost = camp.payment_mode === "free" ? 0 : deliveryCost;
  const share = payCreator && postId
    ? Math.floor((cost * Math.max(0, Math.min(100, camp.creator_share_pct))) / 100)
    : 0;
  const fee = cost - share;

  // Budget-guarded charge: never let delivery usage plus already-refunded funds
  // exceed the campaign budget, even under concurrent impressions or reactivation.
  const charge = await db.run(
    `UPDATE ad_campaigns SET spent_cents = spent_cents + ?, updated_at = ?
     WHERE id = ? AND status = 'active'
       AND spent_cents + ? + COALESCE(refunded_cents, 0) <= budget_cents`,
    deliveryCost,
    now,
    camp.id,
    deliveryCost
  );
  if (charge.changes < 1) {
    await db.run(
      "UPDATE ad_campaigns SET status = 'ended', updated_at = ? WHERE id = ? AND spent_cents + COALESCE(refunded_cents, 0) >= budget_cents",
      now,
      camp.id
    );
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
        (camp.payment_mode === "paid" && camp.created_by_user_id) || viewerId || creatorId,
        creatorId,
        postId,
        cost,
        fee,
        share,
        now
      );
    }
  }

  // Auto-end campaigns whose delivery cap is now exhausted.
  await db.run(
    "UPDATE ad_campaigns SET status = 'ended', updated_at = ? WHERE id = ? AND spent_cents + COALESCE(refunded_cents, 0) >= budget_cents",
    now,
    camp.id
  );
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
  // Sponsored-poll impressions belong to the campaign's own poll only. Without
  // this binding, a caller can rotate arbitrary post ids to evade dedupe and
  // spend the campaign budget on content that never displayed the ad.
  if (!postId) return false;
  const camp = await db.get<CampaignRow & { post_id: string }>(
    `SELECT id, advertiser_name, format, creative_type, creative_url, headline, brand_logo_url, cta_text, cta_url,
            cpv_cents, creator_share_pct, COALESCE(payment_mode, 'standard') as payment_mode,
            COALESCE(refunded_cents, 0) as refunded_cents, created_by_user_id, status, post_id,
            COALESCE(target_gender, '') as target_gender, COALESCE(target_age_min, 0) as target_age_min, COALESCE(target_age_max, 0) as target_age_max,
            COALESCE(target_locations, '') as target_locations, COALESCE(target_interests, '') as target_interests, COALESCE(target_audience, 'all') as target_audience
     FROM ad_campaigns
     WHERE id = ? AND post_id = ? AND format = 'sponsored_poll' AND status = 'active'
       AND (starts_at = 0 OR starts_at <= ?)
       AND (ends_at = 0 OR ends_at >= ?)
       AND (budget_cents - spent_cents - COALESCE(refunded_cents, 0)) >= cpv_cents`,
    campaignId,
    postId,
    now,
    now
  );
  if (!camp) return false;

  const post = await db.get<PostReadContext & { ad_campaign_id: string; is_ad: number }>(
    `SELECT p.id, p.author_id, p.community_id,
            COALESCE(p.community_visibility, 'public') as community_visibility,
            COALESCE(p.flagged_at, 0) as flagged_at,
            COALESCE(u.is_private, 0) as author_is_private,
            COALESCE(u.is_suspended, 0) as author_is_suspended,
            p.ad_campaign_id, COALESCE(p.is_ad, 0) as is_ad
     FROM posts p JOIN users u ON u.id = p.author_id
     WHERE p.id = ? AND p.ad_campaign_id = ? AND COALESCE(p.is_ad, 0) = 1`,
    postId,
    campaignId
  );
  if (
    !post ||
    Number(post.flagged_at) > 0 ||
    (me && post.author_id === me.id) ||
    !(await canViewPost(db, post, me?.id))
  ) return false;
  // Off-target viewers see the post organically but never cost the advertiser.
  if (!matchesDemographics(camp, me || {})) return false;
  // Frequency cap + consent gate (same rules as serveAd).
  const dayStart = new Date(now).setUTCHours(0, 0, 0, 0);
  const seen = await db.get<{ c: number }>(
    "SELECT COUNT(*) as c FROM ad_impressions WHERE campaign_id = ? AND viewer_key = ? AND created_at >= ?",
    camp.id,
    viewerKey,
    dayStart
  );
  if (Number(seen?.c || 0) >= FREQ_CAP_PER_DAY) return false;
  const canPersonalize =
    Boolean(me) &&
    Number((me as { personalized_ads?: number }).personalized_ads ?? 1) === 1 &&
    Number((me as { ad_consent_at?: number }).ad_consent_at || 0) > 0;
  const hasAnyTarget =
    Boolean(String(camp.target_gender || "")) ||
    Number(camp.target_age_min || 0) > 0 ||
    Number(camp.target_age_max || 0) > 0 ||
    Boolean(String(camp.target_locations || "").trim()) ||
    Boolean(String(camp.target_interests || "").trim()) ||
    String(camp.target_audience || "all").toLowerCase() !== "all";
  if (!canPersonalize && hasAnyTarget) return false;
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
  payment_mode?: string;
}

/**
 * Close a campaign and return any applicable funding to its wallet owner.
 *
 * Existing advertiser-funded campaigns keep their established full-budget settlement.
 * Admin-created Paid campaigns follow their explicit escrow rule: only `budget − spent`
 * is returned, so delivered-view spend stays charged. Free admin campaigns never took
 * wallet funds, so closing them does not create a refund or money-ledger row.
 *
 * Paid refunds re-read and guard both `spent_cents` and `refunded_cents` in the same
 * batch as the wallet credit and ledger row. If a verified view races the first read,
 * retry with the new spend; closing an escrow can never return money already paid out.
 */
export async function refundCampaignUnspent(camp: CampaignFundingRow): Promise<number> {
  return refundCampaign(camp.id);
}

/** Re-read, settle, and close; the caller's previously-read row may already be stale. */
async function refundCampaign(campaignId: string): Promise<number> {
  const db = await getDb();

  for (let attempt = 0; attempt < 5; attempt++) {
    const camp = await db.get<{
      id: string;
      advertiser_name: string;
      budget_cents: number;
      spent_cents: number;
      refunded_cents: number;
      created_by_user_id: string | null;
      payment_mode: string;
      status: string;
    }>(
      `SELECT id, advertiser_name, budget_cents, spent_cents, refunded_cents, created_by_user_id,
              COALESCE(payment_mode, 'standard') as payment_mode, status
       FROM ad_campaigns WHERE id = ?`,
      campaignId
    );
    if (!camp || camp.status === "ended") return 0;

    const budget = Math.max(0, Math.floor(Number(camp.budget_cents || 0)));
    const spent = Math.max(0, Math.floor(Number(camp.spent_cents || 0)));
    const already = Math.max(0, Math.floor(Number(camp.refunded_cents || 0)));
    const mode = camp.payment_mode || "standard";
    const nextTotal =
      mode === "free"
        ? already
        : mode === "paid"
        ? Math.max(already, budget - spent)
        : Math.max(already, budget);
    const refund = nextTotal - already;
    const now = Date.now();

    if (refund <= 0) {
      const closed = await db.run(
        `UPDATE ad_campaigns SET status = 'ended', updated_at = ?
         WHERE id = ? AND refunded_cents = ? AND spent_cents = ? AND status != 'ended'`,
        now,
        camp.id,
        already,
        spent
      );
      if (closed.changes > 0) return 0;
      continue; // a view/refund/status change raced the read; recalculate
    }

    // Statement 1 is the claim. The following ledger and wallet writes are gated on
    // this exact new total and spend snapshot; the transaction makes them all-or-none.
    const claim = "EXISTS (SELECT 1 FROM ad_campaigns WHERE id = ? AND refunded_cents = ? AND spent_cents = ? AND status = 'ended')";
    const statements: Array<{ sql: string; params?: SqlParam[] }> = [
      {
        sql: `UPDATE ad_campaigns SET refunded_cents = ?, status = 'ended', updated_at = ?
              WHERE id = ? AND refunded_cents = ? AND spent_cents = ? AND status != 'ended'`,
        params: [nextTotal, now, camp.id, already, spent],
      },
      {
        sql: `INSERT INTO transactions (id, tx_ref, user_id, recipient_id, post_id, type, amount_cents,
                                        platform_fee_cents, creator_earning_cents, currency, status, created_at)
              SELECT ?, ?, ?, ?, NULL, 'ad_refund', ?, 0, ?, 'USD', 'completed', ?
              WHERE ${claim}`,
        params: [
          newId("tx"),
          `adr_${crypto.randomBytes(12).toString("hex")}`,
          // Ownerless legacy house campaigns have no wallet to credit; retain the
          // historical platform ledger identity for their non-Free refunds.
          camp.created_by_user_id || camp.id,
          camp.created_by_user_id || camp.id,
          refund,
          refund,
          now,
          camp.id,
          nextTotal,
          spent,
        ],
      },
    ];
    if (camp.created_by_user_id) {
      statements.push({
        sql: `UPDATE users SET wallet_balance_cents = wallet_balance_cents + ?, updated_at = ?
              WHERE id = ? AND ${claim}`,
        params: [refund, now, camp.created_by_user_id, camp.id, nextTotal, spent],
      });
    }

    const results = await db.batch(statements);
    if (Number(results[0]?.changes || 0) < 1) continue;
    return refund;
  }

  return 0;
}

/**
 * Un-fund the ad campaigns paid for by money that has since been refunded.
 *
 * A refunded top-up returns cash to the advertiser's card, but the part of it already
 * committed to a campaign lives in **campaign escrow at Elsku**, not in their wallet —
 * so the reversal sweep only claws back what was still in the wallet and the escrow
 * stays behind, ready to buy views with money that no longer exists. Nothing else in
 * the system would ever notice: `escrow_cents` is not a column, it is
 * `budget_cents − spent_cents` on the campaign, and it projects as future ad spend.
 *
 * So when a charge is reversed, every campaign that user is still running is closed and
 * its remaining budget goes back to their wallet. Delivered views are honoured: the
 * creator keeps the share they were paid and the campaign keeps `spent_cents` as its
 * cost. That is a deliberate asymmetry — we do not claw money back from a creator who
 * earned it in good faith, and it costs Elsku the difference.
 *
 * Returns what was closed, for the sweep's own report and for the admin panel.
 */
export async function unfundReversedCampaigns(
  userId: string
): Promise<Array<{ campaignId: string; advertiser: string; refundedCents: number }>> {
  const db = await getDb();
  const open = await db.all<{ id: string; advertiser_name: string }>(
    `SELECT id, advertiser_name FROM ad_campaigns
     WHERE created_by_user_id = ? AND status IN ('active', 'paused', 'pending')
     ORDER BY created_at DESC
     LIMIT 20`,
    userId
  );
  const out: Array<{ campaignId: string; advertiser: string; refundedCents: number }> = [];
  for (const camp of open) {
    const refunded = await refundCampaign(camp.id);
    // Even a campaign with nothing left to return is closed: it must not keep spending
    // money whose source has been refunded.
    const after = await db.get<{ status: string; refunded_cents: number }>(
      "SELECT status, refunded_cents FROM ad_campaigns WHERE id = ?",
      camp.id
    );
    if (after?.status !== "ended") continue;
    out.push({ campaignId: camp.id, advertiser: camp.advertiser_name, refundedCents: refunded });
    try {
      await db.run(
        `INSERT INTO notifications (id, user_id, actor_id, type, entity_id, message, created_at)
         VALUES (?, ?, NULL, 'ad_unfunded', ?, ?, ?)`,
        newId("ntf"),
        userId,
        camp.id,
        refunded > 0
          ? `Your payment was refunded, so your ad campaign “${camp.advertiser_name}” was ended. $${(refunded / 100).toFixed(2)} of budget still unspent has been returned to your Elsku Wallet.`
          : `Your payment was refunded, so your ad campaign “${camp.advertiser_name}” was ended.`,
        Date.now()
      );
    } catch (err) {
      console.error("ad unfund notification failed (non-fatal)", err);
    }
  }
  return out;
}
