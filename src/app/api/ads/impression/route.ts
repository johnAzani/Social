import { NextResponse } from "next/server";
import { recordSponsoredPollImpression } from "@/lib/ads";
import { rateLimit } from "@/lib/rate-limit";
import { clientIp } from "@/lib/clientIp";

/**
 * Impression ping for a sponsored poll. Public on purpose — anonymous readers
 * still see the ad, so the charge cannot require a session — but it is the one
 * endpoint where an unauthenticated caller can move an advertiser's money, so it
 * has to be bounded from the outside.
 *
 * Why a rate limit and not just the dedupe: the dedupe in recordImpression is
 * keyed on (campaign, post, viewer), so sending a different postId for the same
 * campaign produces a fresh billable impression every time. That is correct
 * behaviour for genuine reads of different posts, and an unbounded spend lever
 * for anyone who loops over post ids. The per-IP ceiling is what makes the
 * difference: a real reader triggers a handful of pings a minute at most.
 */
export async function POST(req: Request) {
  // Validate before throttling: a malformed request should be told what is wrong,
  // and should not burn a caller's budget of impressions on a 400.
  const body = await req.json().catch(() => ({}));
  const campaignId = String(body.campaignId || "").slice(0, 64);
  const postId = String(body.postId || "").slice(0, 64) || null;
  if (!campaignId) return NextResponse.json({ error: "campaignId required" }, { status: 400 });

  const ip = clientIp(req);
  const limit = await rateLimit(`adimp:${ip}`, 30, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { ok: false, error: "Too many impression pings" },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
    );
  }

  const charged = await recordSponsoredPollImpression(campaignId, postId, req);
  return NextResponse.json({ ok: true, charged });
}
