import { NextResponse } from "next/server";
import { getPublicAdLibraryAds } from "@/lib/public-ad-library";

export const dynamic = "force-dynamic";

/**
 * Public ad transparency library: active campaigns and campaigns ended in the
 * last 30 days. This uses the same eligibility and mapping as the SSR page so
 * crawlers and the interactive search see the same disclosures.
 */
export async function GET(req: Request) {
  const query = new URL(req.url).searchParams.get("q") || "";
  const ads = await getPublicAdLibraryAds(query);
  return NextResponse.json({ ads });
}
