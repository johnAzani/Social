import type { MetadataRoute } from "next";

import { BRAND_DOMAIN } from "@/lib/brand";

/**
 * The crawler contract for a private-messaging product with a public voice.
 *
 * Login-gated and link-secret surfaces — profiles, invites, events, polls,
 * quizzes, stores — stay disallowed: their URL is itself the access control,
 * and a link anyone can forward should not also be a link Google can serve
 * to strangers.
 *
 * /post/ IS crawlable (2026-12, product decision: public posts are the
 * discovery engine — organic search is how the world finds Elsku content).
 * The privacy line moved from "no post is indexed" to "only genuinely public
 * posts are indexed": the sitemap lists only posts with no community and a
 * public, non-suspended author, and every other post page ships a noindex
 * meta at render time. Crawling is allowed broadly; indexing is gated
 * precisely, page by page.
 *
 * Cloudflare's Bot Preference Sync prepends its own directives at the edge;
 * this file is the origin-layer half of the same contract.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: [
          "/api/",
          "/u/",
          "/invite/",
          "/event/",
          "/poll/",
          "/quiz/",
          "/ads/invoice/",
        ],
      },
    ],
    sitemap: `https://${BRAND_DOMAIN}/sitemap.xml`,
  };
}
