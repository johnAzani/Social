import { NextResponse } from "next/server";
import { claimReward } from "@/lib/ads";
import { getCurrentUser } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { clientIp } from "@/lib/clientIp";

export const dynamic = "force-dynamic";

/**
 * Rewarded-ad completion: pays the viewer their share of what the advertiser paid,
 * once per verified serve (see claimReward for the anti-fraud gates: charged view,
 * ownership, minimum elapsed time, daily cap).
 */
export async function POST(req: Request) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "Sign in to earn rewards" }, { status: 401 });

  const ip = clientIp(req);
  const limit = await rateLimit(`adreward:${me.id}:${ip}`, 20, 60_000);
  if (!limit.allowed) return NextResponse.json({ error: "Too many reward claims" }, { status: 429 });

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const serveId = String(body.serveId || body.serve || "").slice(0, 64);
  if (!serveId) return NextResponse.json({ error: "serveId is required" }, { status: 400 });

  const res = await claimReward(serveId, me, req);
  if (!res.rewarded) {
    return NextResponse.json({ error: res.reason || "Reward not available" }, { status: 400 });
  }
  return NextResponse.json({ rewarded: true, reward_cents: res.reward_cents });
}
