import { NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { clientIp } from "@/lib/clientIp";

/**
 * Click tracker (industry-standard redirect): the ad CTA points here, we mint a
 * click id linked to the served impression, then 302 to the campaign's own CTA
 * URL with ?elskucid=<clickId> appended so the advertiser can fire conversion
 * postbacks (/api/ads/convert). Open-redirect guard: we only ever redirect to
 * the exact cta_url stored on the campaign.
 */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const serve = String(q.get("serve") || "").slice(0, 64);
  const target = String(q.get("url") || "").slice(0, 500);

  const ip = clientIp(req);
  const limit = await rateLimit(`adgo:${ip}`, 40, 60_000);
  if (!limit.allowed) return NextResponse.json({ error: "Too many clicks" }, { status: 429 });

  const db = await getDb();
  const imp = serve
    ? await db.get<{ campaign_id: string; post_id: string | null; creative_id: string }>(
        "SELECT campaign_id, post_id, COALESCE(creative_id, '') as creative_id FROM ad_impressions WHERE id = ?",
        serve
      )
    : null;
  const camp = imp
    ? await db.get<{ id: string; cta_url: string }>("SELECT id, cta_url FROM ad_campaigns WHERE id = ?", imp.campaign_id)
    : null;
  if (!camp || !target || camp.cta_url !== target) {
    return NextResponse.json({ error: "Unknown ad click target" }, { status: 400 });
  }

  const me = await getCurrentUser();
  const clickId = newId("clk");
  await db.run(
    "INSERT INTO ad_clicks (id, campaign_id, user_id, post_id, created_at, serve_id, creative_id) VALUES (?, ?, ?, ?, ?, ?, ?)",
    clickId,
    camp.id,
    me?.id || null,
    imp?.post_id || null,
    Date.now(),
    serve,
    imp?.creative_id || ""
  );

  const dest = new URL(target);
  dest.searchParams.set("elskucid", clickId);
  return NextResponse.redirect(dest.toString(), 302);
}
