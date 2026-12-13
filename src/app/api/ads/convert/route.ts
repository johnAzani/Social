import { NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";
import { rateLimit } from "@/lib/rate-limit";
import { clientIp } from "@/lib/clientIp";

/** 1x1 transparent GIF for conversion pixels. */
const PIXEL = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");

/** 7-day click attribution window. */
const CONVERSION_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Conversion postback pixel for advertisers:
 *   <img src="https://<host>/api/ads/convert?click=__KORA_CLICK_ID__&event=purchase">
 * The click id arrives on the landing page as ?elskucid= (see /api/ads/go).
 * Deduped per click+event, attributed only within 7 days of the click.
 */
export async function GET(req: Request) {
  const gif = () =>
    new Response(new Uint8Array(PIXEL), {
      headers: { "content-type": "image/gif", "cache-control": "no-store, max-age=0" },
    });

  const q = new URL(req.url).searchParams;
  const clickId = String(q.get("click") || "").slice(0, 64);
  const event = String(q.get("event") || "conversion").trim().slice(0, 40) || "conversion";
  if (!clickId) return gif();

  const ip = clientIp(req);
  const limit = await rateLimit(`adconv:${ip}`, 60, 60_000);
  if (!limit.allowed) return gif();

  const db = await getDb();
  const click = await db.get<{ id: string; campaign_id: string; created_at: number }>(
    "SELECT id, campaign_id, created_at FROM ad_clicks WHERE id = ?",
    clickId
  );
  if (!click || Date.now() - Number(click.created_at || 0) > CONVERSION_WINDOW_MS) return gif();

  await db
    .run(
      "INSERT INTO ad_conversions (id, click_id, campaign_id, event, created_at) VALUES (?, ?, ?, ?, ?)",
      newId("cnv"),
      click.id,
      click.campaign_id,
      event,
      Date.now()
    )
    .catch(() => undefined); // unique(click_id, event) dedupe

  return gif();
}
