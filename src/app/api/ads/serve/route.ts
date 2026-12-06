import { NextResponse } from "next/server";
import { AD_FORMATS, serveAd, type AdFormat } from "@/lib/ads";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const format = url.searchParams.get("format") as AdFormat | null;
  const postId = (url.searchParams.get("postId") || "").trim().slice(0, 64) || null;
  if (!format || !AD_FORMATS.includes(format)) {
    return NextResponse.json({ error: "format must be one of " + AD_FORMATS.join(", ") }, { status: 400 });
  }
  const ad = await serveAd(format, postId, req);
  return NextResponse.json({ ad }, { headers: { "Cache-Control": "no-store" } });
}
