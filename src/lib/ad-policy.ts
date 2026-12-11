/**
 * Ad policy engine (IAB/DSA-inspired): prohibited-category screening over every
 * advertiser-facing string, plus a landing-page scanner with SSRF guards.
 * Runs at creation time; results are stored on the campaign for admin review.
 */

export interface PolicyHit {
  id: string;
  label: string;
}

const PROHIBITED: { id: string; label: string; re: RegExp }[] = [
  { id: "payday_loans", label: "Payday / predatory loans", re: /\bpayday loan|\bloan now\b|\bcash advance\b/i },
  { id: "guaranteed_returns", label: "Guaranteed profit / investment returns", re: /guaranteed (profit|return|gain)|risk[- ]free (profit|return)|double your money/i },
  { id: "gambling", label: "Gambling / casino", re: /\bcasino\b|\bbet now\b|\bjackpot\b|sports ?betting/i },
  { id: "medical_cures", label: "Medical cure claims", re: /\bcures?\b.{0,24}\b(cancer|diabetes|hiv|aids)|\bmiracle (cure|pill|remedy)\b/i },
  { id: "weight_loss", label: "Weight-loss pills / fast slimming", re: /weight[- ]loss (pill|tea|fast|quick)|lose \d+ (kg|lbs|pounds) (fast|quick)|\bslim in \d/i },
  { id: "adult", label: "Adult content", re: /\bporn\b|\bxxx\b|\bhookers?\b|\bsex toys?\b/i },
  { id: "weapons_drugs", label: "Weapons / regulated substances", re: /buy (guns?|ammo|firearms?)|\bweed for sale\b|\bcocaine\b|\bopioids?\b/i },
  { id: "political", label: "Political / election advertising", re: /\bvote for\b|\belect\b.{0,20}\b(president|governor|senator|minister)|\bcampaign donation\b/i },
  { id: "crypto_schemes", label: "Crypto get-rich schemes", re: /crypto (giveaway|doubling)|\bairdrop worth\b|\bmining profits\b/i },
  { id: "fake_engagement", label: "Fake engagement / followers", re: /buy (followers|likes|views|votes)|\bbot followers\b/i },
];

/** Screen advertiser-facing copy for prohibited categories. */
export function screenAdText(...fields: string[]): PolicyHit[] {
  const text = fields.join("\n");
  if (!text.trim()) return [];
  return PROHIBITED.filter((p) => p.re.test(text)).map(({ id, label }) => ({ id, label }));
}

/** SSRF guard: never let the scanner touch loopback/private/link-local/metadata hosts. */
export function isBlockedHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/\.$/, "");
  if (!h || !h.includes(".")) return true;
  if (h === "localhost" || h.endsWith(".local") || h.endsWith(".internal") || h.endsWith(".localhost")) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return true; // IPv4 literal
  if (h.includes(":")) return true; // IPv6 literal
  if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|127\.|0\.)/.test(h)) return true;
  return false;
}

export interface LandingScan {
  ok: boolean;
  status: number;
  finalUrl: string;
  flags: string[];
  scannedAt: number;
  error?: string;
}

/**
 * Fetch the CTA landing page and run safety checks: reachable, sane scheme/host,
 * no redirects into blocked hosts, no prohibited-category copy, no password
 * harvesting form. Failures block creation (the advertiser sees the reason).
 */
export async function scanLanding(rawUrl: string, ...extraText: string[]): Promise<LandingScan> {
  const scannedAt = Date.now();
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return { ok: false, status: 0, finalUrl: "", flags: ["invalid url"], scannedAt, error: "invalid url" };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return { ok: false, status: 0, finalUrl: rawUrl, flags: ["bad scheme"], scannedAt, error: "bad scheme" };
  }
  if (isBlockedHost(url.hostname)) {
    return { ok: false, status: 0, finalUrl: rawUrl, flags: ["blocked host"], scannedAt, error: "blocked host" };
  }
  try {
    const res = await fetch(url.href, {
      redirect: "follow",
      signal: AbortSignal.timeout(8000),
      headers: { "user-agent": "KoraAdScanner/1.0 (ad-policy)" },
    });
    const finalUrl = res.url || url.href;
    let finalHost = url.hostname;
    try {
      finalHost = new URL(finalUrl).hostname;
    } catch {
      // keep original
    }
    const flags: string[] = [];
    if (isBlockedHost(finalHost)) flags.push("redirect into blocked host");
    const ctype = res.headers.get("content-type") || "";
    const body = ctype.includes("text/html") || ctype.includes("text/plain") ? await res.text() : "";
    const sample = body.slice(0, 20000);
    for (const hit of screenAdText(sample, ...extraText)) flags.push(`prohibited: ${hit.label}`);
    if (/input[^>]+type=["']password/i.test(sample)) flags.push("password form on landing page");
    if (!res.ok) flags.push(`http ${res.status}`);
    return { ok: flags.length === 0, status: res.status, finalUrl, flags, scannedAt };
  } catch (e) {
    return {
      ok: false,
      status: 0,
      finalUrl: rawUrl,
      flags: ["unreachable"],
      scannedAt,
      error: String((e as Error)?.message || e).slice(0, 120),
    };
  }
}
