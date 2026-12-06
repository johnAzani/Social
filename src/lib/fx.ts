/**
 * Static Dec-2026 USD FX table — local units per 1 USD, used to:
 *  - quote the local-currency amount to charge at checkout, and
 *  - convert the verified charged amount back to USD cents for the wallet.
 *
 * Kora settles in USD, so there is exactly ONE FX step: local → USD at credit
 * time. This static table is a LAST-RESORT fallback only — both server money
 * paths (withdraw and wallet_fund) first query Flutterwave's live
 * transfers/rates endpoint (see src/lib/fx-live.ts) and only use this table
 * when it is unreachable. Rates here also drift; override at runtime with the
 * KORA_FX_RATES_JSON env var (e.g. {"NGN":1520,"GHS":15.1}) without a redeploy.
 */
export const DEFAULT_FX_RATES: Record<string, number> = {
  USD: 1,
  NGN: 1500, // naira per $1
  GHS: 14.5, // cedi per $1
  KES: 129, // shilling per $1
  ZAR: 17.6, // rand per $1
  UGX: 3700,
  TZS: 2350,
  XOF: 600, // CFA franc per $1
  GBP: 0.79,
  EUR: 0.92,
};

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

export function fxRates(): Record<string, number> {
  try {
    const raw = process.env.KORA_FX_RATES_JSON;
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const merged = { ...DEFAULT_FX_RATES };
      for (const [k, v] of Object.entries(parsed)) {
        const n = Number(v);
        if (Number.isFinite(n) && n > 0) merged[k.toUpperCase()] = n;
      }
      return merged;
    }
  } catch {
    // fall through to defaults
  }
  return { ...DEFAULT_FX_RATES };
}

export function localPerUsd(currency: string): number {
  return fxRates()[String(currency || "").toUpperCase()] ?? 0;
}

/** USD cents equivalent of `localAmount` major units of `currency`. */
export function toUsdCents(localAmount: number, currency: string): number {
  const rate = localPerUsd(currency);
  if (!rate) return 0;
  return Math.round((Number(localAmount) / rate) * 100);
}

/** Local major-unit amount for `usdCents` USD cents at the current rate. */
export function usdCentsToLocal(usdCents: number, currency: string): number {
  const rate = localPerUsd(currency);
  if (!rate) return 0;
  return Math.round((Number(usdCents) / 100) * rate);
}

export function isSupportedFundCurrency(currency: string): boolean {
  return localPerUsd(currency) > 0;
}
