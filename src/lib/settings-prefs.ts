/**
 * Appearance and locale preferences — a display contract, not user data.
 *
 * These live in `localStorage` and never reach the database on purpose: they are how
 * *this device* draws the app, and a signed-in user on a borrowed phone should not
 * silently change the theme on their own. The one preference that is account state
 * (`data_saver`) stays on the server where it already lives.
 *
 * Two failure modes shaped this file:
 *
 *  - **Reading during render on the server.** `localStorage` does not exist there, and
 *    a first render that disagrees with the client's causes a hydration mismatch. So
 *    there is a documented default and every read is guarded, and the app adopts the
 *    stored value in an effect on mount.
 *  - **A toggle with no memory.** The theme used to be `useState(true)`, so it reset to
 *    dark on every load and the Settings toggle was the only control that could change
 *    it. `system` is now a real third option, resolved through `matchMedia` and kept in
 *    sync when the OS changes — not just at load.
 */

export type ThemeMode = "light" | "dark" | "system";
export type TextSize = "sm" | "md" | "lg";
export type DateStyle = "auto" | "dmy" | "mdy" | "ymd";
export type CurrencyStyle = "auto" | "local" | "usd";

export interface AppearancePrefs {
  theme: ThemeMode;
  textSize: TextSize;
  dateStyle: DateStyle;
  currencyStyle: CurrencyStyle;
}

export const DEFAULT_APPEARANCE: AppearancePrefs = {
  theme: "system",
  textSize: "md",
  dateStyle: "auto",
  currencyStyle: "auto",
};

const KEYS = {
  theme: "elsku_theme",
  textSize: "elsku_text_size",
  dateStyle: "elsku_date_style",
  currencyStyle: "elsku_currency_style",
} as const;

const THEMES: ThemeMode[] = ["light", "dark", "system"];
const TEXT_SIZES: TextSize[] = ["sm", "md", "lg"];
const DATE_STYLES: DateStyle[] = ["auto", "dmy", "mdy", "ymd"];
const CURRENCY_STYLES: CurrencyStyle[] = ["auto", "local", "usd"];

const pick = <T extends string>(raw: string | null, allowed: T[], fallback: T): T =>
  raw && (allowed as string[]).includes(raw) ? (raw as T) : fallback;

/** Safe on the server and in tests: no `window`, no throw, documented defaults. */
export function readAppearance(): AppearancePrefs {
  if (typeof window === "undefined") return DEFAULT_APPEARANCE;
  try {
    return {
      theme: pick(window.localStorage.getItem(KEYS.theme), THEMES, DEFAULT_APPEARANCE.theme),
      textSize: pick(window.localStorage.getItem(KEYS.textSize), TEXT_SIZES, DEFAULT_APPEARANCE.textSize),
      dateStyle: pick(window.localStorage.getItem(KEYS.dateStyle), DATE_STYLES, DEFAULT_APPEARANCE.dateStyle),
      currencyStyle: pick(window.localStorage.getItem(KEYS.currencyStyle), CURRENCY_STYLES, DEFAULT_APPEARANCE.currencyStyle),
    };
  } catch {
    // Private mode, disabled storage, a locked-down browser: defaults are fine.
    return DEFAULT_APPEARANCE;
  }
}

export function saveAppearance(patch: Partial<AppearancePrefs>): AppearancePrefs {
  const next = { ...readAppearance(), ...patch };
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(KEYS.theme, next.theme);
      window.localStorage.setItem(KEYS.textSize, next.textSize);
      window.localStorage.setItem(KEYS.dateStyle, next.dateStyle);
      window.localStorage.setItem(KEYS.currencyStyle, next.currencyStyle);
    } catch {
      // Non-fatal: the choice applies for this session only.
    }
  }
  return next;
}

/** The theme actually painted, after resolving `system`. */
export function resolveDark(theme: ThemeMode, systemPrefersDark: boolean): boolean {
  if (theme === "dark") return true;
  if (theme === "light") return false;
  return systemPrefersDark;
}

/**
 * Root font size for each text-size choice.
 *
 * The app is written in `text-xs`/`text-sm` etc., which are rem-based, so scaling the
 * root is the one lever that reaches every screen — including the parts of the app this
 * change does not touch. 87.5%/100%/112.5% keeps 1rem = 14/16/18px.
 */
export const TEXT_SIZE_ROOT: Record<TextSize, string> = {
  sm: "87.5%",
  md: "100%",
  lg: "112.5%",
};

/** Locale tag for `toLocaleDateString`, from the chosen style. */
export function dateLocale(style: DateStyle, fallback: string | undefined): string | undefined {
  if (style === "auto") return fallback;
  if (style === "dmy") return "en-GB";
  if (style === "mdy") return "en-US";
  return "sv-SE"; // YYYY-MM-DD, and unambiguously so
}

/**
 * Format an amount of money for display.
 *
 * `currencyStyle: "usd"` is the wallet default (the ledger is USD). `"local"` shows the
 * provisional local figure the funding flow already computes, so a Nigerian user can see
 * naira alongside dollars instead of doing the arithmetic in their head. Anything
 * unclear falls back to the USD figure — the number that is actually owed.
 */
export function formatMoney(
  cents: number,
  opts: { style: CurrencyStyle; locale?: string; local?: { currency: string; amount: number } | null }
): string {
  const usd = `$${(Number(cents || 0) / 100).toLocaleString(opts.locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
  if (opts.style !== "local" || !opts.local) return usd;
  const local = Number(opts.local.amount || 0);
  if (!Number.isFinite(local) || local <= 0) return usd;
  try {
    return `${local.toLocaleString(opts.locale, { maximumFractionDigits: 0 })} ${opts.local.currency} · ${usd}`;
  } catch {
    return usd;
  }
}
