import { NextResponse } from "next/server";
import { recordSponsoredPollImpression } from "@/lib/ads";

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const campaignId = String(body.campaignId || "").slice(0, 64);
  const postId = String(body.postId || "").slice(0, 64) || null;
  if (!campaignId) return NextResponse.json({ error: "campaignId required" }, { status: 400 });
  const charged = await recordSponsoredPollImpression(campaignId, postId, req);
  return NextResponse.json({ ok: true, charged });
}
