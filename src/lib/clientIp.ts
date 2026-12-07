import type { NextRequest } from "next/server";

/**
 * The caller's IP address, for rate limiting and for the ad-viewer key.
 *
 * Cloudflare is authoritative: `cf-connecting-ip` is set by the edge and a client
 * cannot forge it, so it wins outright.
 *
 * Behind any other proxy the only header is `x-forwarded-for`, which is
 * client-appendable. Taking its LEFT-most entry — the obvious reading, and what
 * this codebase used to do in three separate places — lets a client send
 * `X-Forwarded-For: 1.2.3.4` and choose its own rate-limit bucket, which defeats
 * the limit entirely. The right-most entry is the one the closest proxy appended,
 * so that is what we use. When there is a single entry it makes no difference.
 *
 * Returns "local" when nothing is present (local dev, `next start` without a
 * proxy), which is fine: the key only has to be stable, not routable.
 */
export function clientIp(req: Request | NextRequest): string {
  const cf = req.headers.get("cf-connecting-ip");
  if (cf) return cf.trim();

  const forwarded = req.headers.get("x-forwarded-for") || "";
  const hops = forwarded
    .split(",")
    .map((h) => h.trim())
    .filter(Boolean);
  if (hops.length === 0) return "local";
  return hops[hops.length - 1];
}
