import { cache } from "react";
import { getDb } from "@/lib/db";
import { ringPush } from "@/lib/serverRing";

const RECENT_CAMPAIGN_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

export interface PublicAdLibraryAd {
  id: string;
  advertiser: string;
  sponsor: string;
  format: string;
  creativeType: string;
  creativeUrl: string;
  headline: string;
  brandLogoUrl: string;
  status: string;
  startedAt: number;
  targeting: {
    gender: string;
    ageMin: number;
    ageMax: number;
    locations: string;
    interests: string;
    audience: string;
  };
  impressionsBand: string;
}

interface AdLibraryRow {
  id: string;
  advertiser_name: string;
  sponsor_username: string;
  format: string;
  creative_type: string;
  creative_url: string;
  headline: string;
  brand_logo_url: string;
  status: string;
  starts_at: number;
  ends_at: number;
  created_at: number;
  target_gender: string;
  target_age_min: number;
  target_age_max: number;
  target_locations: string;
  target_interests: string;
  target_audience: string;
  imps: number;
}

/** The same public-eligibility rule is used by the page, API, and sitemap. */
function publicCampaignFilter(alias = "c"): string {
  const column = (name: string) => `${alias}.${name}`;
  return `(${column("status")} = 'active'
    OR (${column("status")} = 'ended'
        AND COALESCE(NULLIF(${column("ends_at")}, 0), ${column("updated_at")}, ${column("created_at")}) >= ?))`;
}

function impressionsBand(n: number): string {
  if (n < 1000) return "<1k";
  if (n < 10000) return "1k–10k";
  if (n < 50000) return "10k–50k";
  if (n < 100000) return "50k–100k";
  return "100k+";
}

/**
 * Public campaigns, newest first. Search is bounded and parameterized; the
 * page's initial request uses the full list so crawlers receive the disclosure
 * cards in server-rendered HTML, while the interactive search reuses this API.
 */
export async function getPublicAdLibraryAds(query = ""): Promise<PublicAdLibraryAd[]> {
  const db = await getDb();
  const cutoff = Date.now() - RECENT_CAMPAIGN_WINDOW_MS;
  const search = `%${String(query || "").trim().slice(0, 60)}%`;

  const rows = await db.all<AdLibraryRow>(
    `SELECT c.id, c.advertiser_name, COALESCE(u.username, '') as sponsor_username, c.format, c.creative_type,
            c.creative_url, c.headline, c.brand_logo_url, c.status, c.starts_at, c.ends_at, c.created_at,
            COALESCE(c.target_gender, '') as target_gender, COALESCE(c.target_age_min, 0) as target_age_min,
            COALESCE(c.target_age_max, 0) as target_age_max, COALESCE(c.target_locations, '') as target_locations,
            COALESCE(c.target_interests, '') as target_interests, COALESCE(c.target_audience, 'all') as target_audience,
            (SELECT COUNT(*) FROM ad_impressions i WHERE i.campaign_id = c.id) as imps
     FROM ad_campaigns c
     LEFT JOIN users u ON u.id = c.created_by_user_id
     WHERE ${publicCampaignFilter("c")}
       AND (c.advertiser_name LIKE ? OR c.headline LIKE ?)
     ORDER BY c.created_at DESC
     LIMIT 100`,
    cutoff,
    search,
    search
  );

  return rows.map((row) => ({
    id: row.id,
    advertiser: row.advertiser_name,
    sponsor: row.sponsor_username ? `@${row.sponsor_username}` : "",
    format: row.format,
    creativeType: row.creative_type,
    creativeUrl: row.creative_type === "image" ? row.creative_url : "",
    headline: row.headline,
    brandLogoUrl: row.brand_logo_url,
    status: row.status,
    startedAt: Number(row.starts_at || row.created_at || 0),
    targeting: {
      gender: row.target_gender || "",
      ageMin: Number(row.target_age_min || 0),
      ageMax: Number(row.target_age_max || 0),
      locations: row.target_locations || "",
      interests: row.target_interests || "",
      audience: row.target_audience || "all",
    },
    impressionsBand: impressionsBand(Number(row.imps || 0)),
  }));
}

/**
 * True only when the page has a campaign it can display. Fail closed for
 * indexing if the database cannot be read: the page renders a helpful
 * unavailable state with noindex, and the sitemap omits it for this request.
 */
export async function hasPublicAdLibraryAds(): Promise<boolean> {
  try {
    const db = await getDb();
    const cutoff = Date.now() - RECENT_CAMPAIGN_WINDOW_MS;
    const row = await db.get<{ id: string }>(
      `SELECT c.id
       FROM ad_campaigns c
       WHERE ${publicCampaignFilter("c")}
       LIMIT 1`,
      cutoff
    );
    return Boolean(row?.id);
  } catch (error) {
    ringPush("ad-library-sitemap-read-failed", String((error as Error)?.message || error));
    return false;
  }
}

export interface PublicAdLibrarySnapshot {
  ads: PublicAdLibraryAd[];
  available: boolean;
}

/**
 * Request-scoped snapshot shared by the route's metadata and page render, so
 * they agree about whether there is indexable content without two full reads.
 */
export const getPublicAdLibrarySnapshot = cache(async (): Promise<PublicAdLibrarySnapshot> => {
  try {
    return { ads: await getPublicAdLibraryAds(), available: true };
  } catch (error) {
    ringPush("ad-library-page-read-failed", String((error as Error)?.message || error));
    return { ads: [], available: false };
  }
});
