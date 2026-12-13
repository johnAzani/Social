/**
 * Fund-currency catalogue only. There is deliberately NO static FX rate table
 * here — Elsku settles in USD, and every FX conversion in the app is priced by
 * Flutterwave's live transfers/rates endpoint (see src/lib/fx-live.ts, server
 * only) at the moment money moves. If that endpoint is unreachable, money
 * does not move. (Removed by product decision 2026-12: a stale static rate
 * could shortchange users or Elsku in either direction.)
 */

export const FUND_CURRENCIES: { code: string; symbol: string; label: string; locale: string }[] = [
  { code: "NGN", symbol: "₦", label: "Nigeria (₦ NGN)", locale: "en-NG" },
  { code: "GHS", symbol: "₵", label: "Ghana (₵ GHS)", locale: "en-GH" },
  { code: "KES", symbol: "KSh", label: "Kenya (KSh KES)", locale: "en-KE" },
  { code: "ZAR", symbol: "R", label: "South Africa (R ZAR)", locale: "en-ZA" },
  { code: "UGX", symbol: "USh", label: "Uganda (USh UGX)", locale: "en-UG" },
  { code: "TZS", symbol: "TSh", label: "Tanzania (TSh TZS)", locale: "en-TZ" },
  { code: "XOF", symbol: "CFA", label: "Côte d'Ivoire / UEMOA (CFA XOF)", locale: "fr-CI" },
  { code: "USD", symbol: "$", label: "United States ($ USD)", locale: "en-US" },
  { code: "GBP", symbol: "£", label: "United Kingdom (£ GBP)", locale: "en-GB" },
  { code: "EUR", symbol: "€", label: "Eurozone (€ EUR)", locale: "de-DE" },
];

/** Supported means: listed here and payable via Flutterwave. Rates are never local. */
export function isSupportedFundCurrency(currency: string): boolean {
  return FUND_CURRENCIES.some((c) => c.code === String(currency || "").toUpperCase());
}
