import type { MetadataRoute } from "next";

import { BRAND_DOMAIN } from "@/lib/brand";

/**
 * The crawler contract for a private-messaging product.
 *
 * The public surface is deliberately small: the shell, the APK download page,
 * the legal pages and the ad library. Everything else — profiles, posts,
 * invites, events, polls, quizzes, stores — is either login-gated or a
 * share-link surface whose URL is itself the access control. WhatsApp-style
 * privacy means a link anyone can forward should not also be a link Google
 * can serve to strangers, so those prefixes are disallowed here rather than
 * noindex'd page by page.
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
          "/post/",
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
