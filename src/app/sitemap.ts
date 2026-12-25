import type { MetadataRoute } from "next";

import { BRAND_DOMAIN } from "@/lib/brand";
import { getDb } from "@/lib/db";
import { hasPublicAdLibraryAds } from "@/lib/public-ad-library";

/**
 * The sitemap mirrors the robots.txt contract, with two deliberate
 * expansions: /ads/library is listed only while an eligible campaign exists,
 * and genuinely public posts are listed so search engines can discover them
 * without following share links. "Public" means the same thing everywhere:
 * not attached to a community, author not private and not suspended.
 * (Posts are hard-deleted in this schema — DELETE FROM posts — so there is
 * no is_deleted flag to filter on.) Community-scoped posts and private-account posts are excluded
 * here AND noindex'd at render time in src/app/post/[id]/page.tsx — the
 * sitemap gate is for discovery, the noindex gate is for anything that
 * reaches the page by URL anyway.
 *
 * Cap: newest 5,000 posts. A single sitemap file may hold 50k URLs; when the
 * catalogue outgrows 5k this should graduate to a sitemap index (Next supports
 * returning multiple sitemaps from generateSitemaps) rather than growing one
 * file indefinitely — crawlers re-fetch big files less eagerly.
 *
 * Force-dynamic: the sitemap must reflect the production database at request
 * time. A build-time snapshot would freeze the post list (and could even bake
 * in whatever the local build database happened to contain), so this route
 * renders per request against D1 — cheap, and crawlers fetch sitemaps rarely.
 */
export const dynamic = "force-dynamic";

interface PostRow {
  id: string;
  created_at: number;
}

async function publicPostEntries(): Promise<MetadataRoute.Sitemap> {
  try {
    const db = await getDb();
    const rows = await db.all<PostRow>(
      `SELECT p.id, p.created_at
       FROM posts p
       JOIN users u ON u.id = p.author_id
       WHERE p.community_id IS NULL
         AND u.is_private = 0
         AND u.is_suspended = 0
         -- A flagged post 404s for every crawler and every visitor, so listing
         -- it here would hand search engines a dead URL for up to a week.
         AND COALESCE(p.flagged_at, 0) = 0
       ORDER BY p.created_at DESC
       LIMIT 5000`
    );
    return rows.map((row) => ({
      url: `https://${BRAND_DOMAIN}/post/${row.id}`,
      // created_at is epoch milliseconds.
      lastModified: new Date(row.created_at),
      changeFrequency: "weekly" as const,
      priority: 0.6,
    }));
  } catch {
    // A sitemap that omits posts still serves the core pages; a sitemap that
    // 500s serves nobody. Degrade, do not fail.
    return [];
  }
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const now = new Date();
  const adLibraryEntries: MetadataRoute.Sitemap = (await hasPublicAdLibraryAds())
    ? [
        {
          url: `https://${BRAND_DOMAIN}/ads/library`,
          lastModified: now,
          changeFrequency: "weekly",
          priority: 0.5,
        },
      ]
    : [];
  const staticEntries: MetadataRoute.Sitemap = [
    {
      url: `https://${BRAND_DOMAIN}/`,
      lastModified: now,
      changeFrequency: "weekly",
      priority: 1,
    },
    {
      url: `https://${BRAND_DOMAIN}/download`,
      lastModified: now,
      changeFrequency: "monthly",
      priority: 0.8,
    },
    ...adLibraryEntries,
    {
      url: `https://${BRAND_DOMAIN}/legal/terms`,
      lastModified: now,
      changeFrequency: "yearly",
      priority: 0.3,
    },
    {
      url: `https://${BRAND_DOMAIN}/legal/privacy`,
      lastModified: now,
      changeFrequency: "yearly",
      priority: 0.3,
    },
  ];
  return [...staticEntries, ...(await publicPostEntries())];
}
