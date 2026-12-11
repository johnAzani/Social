import { NextResponse } from "next/server";
import { chargeView } from "@/lib/ads";
import { rateLimit } from "@/lib/rate-limit";
import { clientIp } from "@/lib/clientIp";

/**
 * Viewability beacon (MRC-style): the client fires this only after the served
 * creative was genuinely in view (≥50% of it for ≥1s display / ≥2s video-audio).
 * Charging moves off the serve path and onto this beacon, so advertisers pay
 * for views, not for fetches. Rate-limited per IP like the impression ping —
 * it is the endpoint where an anonymous caller can move an advertiser's money.
 */
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const serveId = String(body.serveId || "").slice(0, 64);
  if (!serveId) return NextResponse.json({ error: "serveId required" }, { status: 400 });

  const ip = clientIp(req);
  const limit = await rateLimit(`adview:${ip}`, 30, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { ok: false, error: "Too many view beacons" },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
    );
  }

  const res = await chargeView(serveId);
  return NextResponse.json({ ok: true, ...res });
}
