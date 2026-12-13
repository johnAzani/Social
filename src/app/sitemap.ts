import type { MetadataRoute } from "next";

import { BRAND_DOMAIN } from "@/lib/brand";

/**
 * The sitemap mirrors the robots.txt contract: only the pages a stranger
 * may see are listed. User content stays out of search entirely — see
 * src/app/robots.ts for why share-link surfaces are disallowed instead.
 *
 * Keep this list in step with the public routes in src/app/. Anything
 * login-gated or link-secret does not belong here.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date();
  return [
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
    {
      url: `https://${BRAND_DOMAIN}/ads/library`,
      lastModified: now,
      changeFrequency: "weekly",
      priority: 0.5,
    },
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
}
