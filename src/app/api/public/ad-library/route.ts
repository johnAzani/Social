import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";

/** Impression-count bands (Meta Ad Library / DSA style — exact counts stay private). */
function band(n: number): string {
  if (n < 1000) return "<1k";
  if (n < 10000) return "1k–10k";
  if (n < 50000) return "10k–50k";
  if (n < 100000) return "50k–100k";
  return "100k+";
}

/**
 * Public ad transparency library: every live campaign (and those that ended in
 * the last 30 days) with who paid, what it says, which targeting it uses and a
 * banded impression count. No spend, budget or viewer-level data is exposed.
 */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const search = `%${String(q.get("q") || "").trim().slice(0, 60)}%`;
  const db = await getDb();
  const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;

  const rows = await db.all<{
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
  }>(
    `SELECT c.id, c.advertiser_name, COALESCE(u.username, '') as sponsor_username, c.format, c.creative_type,
            c.creative_url, c.headline, c.brand_logo_url, c.status, c.starts_at, c.ends_at, c.created_at,
            COALESCE(c.target_gender, '') as target_gender, COALESCE(c.target_age_min, 0) as target_age_min,
            COALESCE(c.target_age_max, 0) as target_age_max, COALESCE(c.target_locations, '') as target_locations,
            COALESCE(c.target_interests, '') as target_interests, COALESCE(c.target_audience, 'all') as target_audience,
            (SELECT COUNT(*) FROM ad_impressions i WHERE i.campaign_id = c.id) as imps
     FROM ad_campaigns c
     LEFT JOIN users u ON u.id = c.created_by_user_id
     WHERE (c.status = 'active' OR (c.status = 'ended' AND COALESCE(c.ends_at, c.updated_at, c.created_at) >= ?))
       AND (c.advertiser_name LIKE ? OR c.headline LIKE ?)
     ORDER BY c.created_at DESC
     LIMIT 100`,
    cutoff,
    search,
    search
  );

  return NextResponse.json({
    ads: rows.map((r) => ({
      id: r.id,
      advertiser: r.advertiser_name,
      sponsor: r.sponsor_username ? `@${r.sponsor_username}` : "",
      format: r.format,
      creativeType: r.creative_type,
      creativeUrl: r.creative_type === "image" ? r.creative_url : "",
      headline: r.headline,
      brandLogoUrl: r.brand_logo_url,
      status: r.status,
      startedAt: Number(r.starts_at || r.created_at || 0),
      targeting: {
        gender: r.target_gender || "",
        ageMin: Number(r.target_age_min || 0),
        ageMax: Number(r.target_age_max || 0),
        locations: r.target_locations || "",
        interests: r.target_interests || "",
        audience: r.target_audience || "all",
      },
      impressionsBand: band(Number(r.imps || 0)),
    })),
  });
}
