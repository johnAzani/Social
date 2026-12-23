/**
 * Normalize the coarse geolocation Cloudflare attaches to a request. Cloudflare
 * exposes city/region on request.cf; cf-city and cf-region are not guaranteed
 * HTTP headers, so those are accepted only as a local trusted-proxy/test seam.
 */
export type EdgeGeography = {
  country: string;
  region: string;
  city: string;
};

type CfLocation = {
  country?: unknown;
  region?: unknown;
  regionCode?: unknown;
  city?: unknown;
};

type TrustedHeaderLocation = {
  country?: unknown;
  region?: unknown;
  city?: unknown;
};

const clean = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max);
const firstText = (max: number, ...values: unknown[]) => {
  for (const value of values) {
    const text = clean(value, max);
    if (text) return text;
  }
  return "";
};

export function edgeGeography(cf?: CfLocation, trustedHeaders?: TrustedHeaderLocation): EdgeGeography {
  const country = firstText(2, cf?.country, trustedHeaders?.country).toUpperCase().replace(/[^A-Z]/g, "");
  const region = firstText(80, cf?.region, cf?.regionCode, trustedHeaders?.region);
  const city = firstText(80, cf?.city, trustedHeaders?.city);
  return { country, region, city };
}

/**
 * Keep the complete serializable Cloudflare request.cf object, rather than a
 * hand-maintained allowlist. This preserves optional, nested, and future fields
 * exactly as they arrive. Missing/non-serializable context degrades to an empty
 * object so telemetry never breaks the app.
 */
export function snapshotCloudflareCf(value: unknown): string {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "{}";
  try {
    return JSON.stringify(value) || "{}";
  } catch {
    return "{}";
  }
}
