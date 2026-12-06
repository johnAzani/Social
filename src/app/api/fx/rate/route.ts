import { NextRequest, NextResponse } from "next/server";
import { getFlutterwaveTransferRate } from "@/lib/fx-live";
import { FUND_CURRENCIES } from "@/lib/fx";

export const dynamic = "force-dynamic";

/**
 * Read-only live FX quote for the UI. Server-cached for 5 minutes per currency
 * so the client can price funding/withdraw displays without hammering
 * Flutterwave. Never used to move money — the money paths re-quote server-side.
 */
const CACHE_MS = 5 * 60 * 1000;
const cache = new Map<string, { rate: number; at: number }>();

export async function GET(req: NextRequest) {
  const ccy = String(req.nextUrl.searchParams.get("currency") || "USD").trim().toUpperCase().slice(0, 8);
  if (ccy === "USD") {
    return NextResponse.json({ currency: "USD", rate: 1, source: "fixed" });
  }
  if (!FUND_CURRENCIES.some((c) => c.code === ccy)) {
    return NextResponse.json({ error: `Unsupported currency '${ccy}'` }, { status: 400 });
  }
  const hit = cache.get(ccy);
  if (hit && Date.now() - hit.at < CACHE_MS) {
    return NextResponse.json({ currency: ccy, rate: hit.rate, source: "flutterwave_live_cached", as_of: hit.at });
  }
  const live = await getFlutterwaveTransferRate({ sourceCurrency: "USD", destinationCurrency: ccy, destinationAmount: 100 });
  if (!live) {
    return NextResponse.json({ error: "Live rate unavailable right now" }, { status: 503 });
  }
  cache.set(ccy, { rate: live.rate, at: Date.now() });
  return NextResponse.json({ currency: ccy, rate: live.rate, source: "flutterwave_live", as_of: Date.now() });
}
