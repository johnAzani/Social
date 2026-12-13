/**
 * Ad policy engine (IAB/DSA-inspired): prohibited-category screening over every
 * advertiser-facing string, plus a landing-page scanner with SSRF guards.
 * Runs at creation time; results are stored on the campaign for admin review.
 */

import { durationSeconds, formatDuration, probeDurationMs, probeMp4TailMs } from "./media-duration";
import { maxAdSecondsFor } from "./ad-limits";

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

/** LEAN-style creative limits (IAB): light payloads, correct type, https. */
const CREATIVE_MAX_BYTES: Record<string, number> = {
  image: 200_000, // 200 KB
  audio: 5_000_000,
  video: 15_000_000,
};

// The maximum lengths live in ./ad-limits, which is dependency-free so the ad
// form can import the same numbers without pulling this file — and the container
// parsers behind it — into the browser bundle. Re-exported so server callers keep
// a single import site.
export { MAX_AD_AUDIO_SECONDS, MAX_AD_VIDEO_SECONDS, maxAdSecondsFor } from "./ad-limits";

/** The breach message for an over-long creative, or null when it fits. */
export function durationBreach(creativeType: string, durationMs: number | null): string | null {
  const max = maxAdSecondsFor(creativeType);
  if (max === null || durationMs === null) return null;
  const seconds = durationSeconds(durationMs) ?? 0;
  if (seconds <= max) return null;
  return `${creativeType} ad is too long (${formatDuration(durationMs)} > ${max}s maximum)`;
}

/** What an advertiser is told when a file's duration cannot be read at all. */
export function durationUnreadableMessage(creativeType: string): string {
  const formats = creativeType === "audio" ? "MP3, WAV, OGG or WebM" : "MP4 or WebM";
  return `Could not read how long this ${creativeType} file is. Re-export it as ${formats} and upload it again.`;
}

/**
 * A creative is either an https URL or an asset uploaded to Elsku. The upload
 * picker in the ad form produces the second form (/api/media/<id>), which the
 * scanner cannot fetch — it is read from storage instead.
 */
export type CreativeRef = { kind: "url"; url: string } | { kind: "asset"; assetId: string; url: string };

const ASSET_PATH = /^\/api\/media\/([A-Za-z0-9_-]{1,64})$/;

export function parseCreativeRef(raw: unknown): CreativeRef | null {
  const v = String(raw || "").trim().slice(0, 1000);
  if (!v) return null;
  const asset = ASSET_PATH.exec(v);
  if (asset) return { kind: "asset", assetId: asset[1], url: v };
  return /^https?:\/\/.+/i.test(v) ? { kind: "url", url: v } : null;
}

/** The row an uploaded creative is checked against. */
export interface AssetCreative {
  mime_type: string;
  purpose: string;
  size_bytes: number;
  duration_ms: number;
}

/**
 * Check a creative that was uploaded to Elsku rather than linked: the media kind
 * has to match the creative type, the asset has to be publicly servable (chat
 * and store files are gated, so viewers could not load them), and its measured
 * duration has to fit the cap. Fails closed when the duration is unknown — an
 * unmeasurable file is not evidence that it is short.
 */
export function checkAssetCreative(
  asset: AssetCreative,
  creativeType: string
): { ok: boolean; durationMs: number | null; error: string | null; scan: CreativeScan } {
  const scannedAt = Date.now();
  const mime = String(asset.mime_type || "");
  const family = mime.startsWith("video/") ? "video" : mime.startsWith("audio/") ? "audio" : mime.startsWith("image/") ? "image" : "";
  const purpose = String(asset.purpose || "").toLowerCase();
  const durationMs = Number(asset.duration_ms) > 0 ? Number(asset.duration_ms) : null;
  const scan: CreativeScan = {
    ok: false,
    bytes: Number(asset.size_bytes) || 0,
    contentType: mime,
    durationMs,
    flags: [],
    warnings: [],
    scannedAt,
    source: "upload",
  };

  if (family !== creativeType) {
    return { ok: false, durationMs, error: `That file is ${family || "not"} media, but this campaign needs a ${creativeType} creative`, scan };
  }
  if (purpose === "chat" || purpose === "store") {
    return {
      ok: false,
      durationMs,
      error: "That file belongs to a chat or a store product, so viewers could not load it as an ad. Upload it again as an ad creative.",
      scan,
    };
  }
  const breach = durationBreach(creativeType, durationMs);
  if (breach) {
    scan.flags.push(breach);
    return { ok: false, durationMs, error: breach, scan };
  }
  if (maxAdSecondsFor(creativeType) !== null && durationMs === null) {
    const message = durationUnreadableMessage(creativeType);
    scan.flags.push("duration could not be read");
    return { ok: false, durationMs, error: message, scan };
  }
  scan.ok = true;
  return { ok: true, durationMs, error: null, scan };
}

export interface CreativeScan {
  ok: boolean;
  bytes: number;
  contentType: string;
  /** Measured length of a video/audio creative in ms, or null when unknown. */
  durationMs: number | null;
  /** Blocking problems. */
  flags: string[];
  /**
   * Things the reviewer should see that do not by themselves block the campaign
   * — a linked creative whose duration could not be verified, for instance. The
   * campaign still needs an admin's approval before it can serve, so an
   * unverifiable link is a review item rather than a refusal.
   */
  warnings: string[];
  scannedAt: number;
  /** Where the creative came from: a fetched link or an uploaded Elsku asset. */
  source?: "url" | "upload";
}

/** Enough bytes to hold any container header this knows how to read. */
const PROBE_BYTES = 262_144;

const SCANNER_UA = "ElskuAdScanner/1.0 (creative-check)";

/**
 * Read at most maxBytes of a response body and stop. A creative link can point
 * at a file far larger than the LEAN weight limit, and the scanner is not a
 * downloader: it takes what it needs to read a header and cancels the rest.
 */
async function readAtMost(res: Response, maxBytes: number): Promise<Uint8Array> {
  const reader = res.body?.getReader();
  if (!reader) return new Uint8Array(await res.arrayBuffer());
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      chunks.push(value);
      total += value.byteLength;
      if (total >= maxBytes) break;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.byteLength;
  }
  return out;
}

/**
 * The size of the whole resource. On a 206 the content-length is the length of
 * the slice, so the total has to come from content-range instead — otherwise a
 * ranged read of a 40 MB video would look like a 256 KB one and pass the weight
 * check.
 */
function totalLengthOf(res: Response): number {
  const range = res.headers.get("content-range") || "";
  const m = /\/(\d+)\s*$/.exec(range);
  if (m) return Number(m[1]);
  return Number(res.headers.get("content-length") || 0);
}

/**
 * Measure a linked creative's duration from a ranged read: the head first, and
 * then the tail, because a file that is not "faststart" keeps its MP4 moov box
 * at the end. Returns null when the duration genuinely cannot be read.
 */
async function measureLinkedDuration(url: URL, contentType: string, creativeType: string, totalBytes: number): Promise<number | null> {
  const hint = contentType || (creativeType === "video" ? "video/mp4" : "audio/mpeg");
  try {
    const head = await fetch(url.href, {
      signal: AbortSignal.timeout(10000),
      headers: { "user-agent": SCANNER_UA, range: `bytes=0-${PROBE_BYTES - 1}` },
    });
    if (!head.ok && head.status !== 206) {
      await head.body?.cancel().catch(() => undefined);
      return null;
    }
    const ranged = head.status === 206;
    const headBytes = await readAtMost(head, PROBE_BYTES);
    const ms = probeDurationMs(headBytes, hint, { totalBytes });
    if (ms !== null) return ms;
    // Only worth asking for the tail if the server honoured the range and there
    // is more file out there than the head already covered.
    if (!ranged || !(totalBytes > PROBE_BYTES)) return null;
    const from = Math.max(0, totalBytes - PROBE_BYTES);
    const tail = await fetch(url.href, {
      signal: AbortSignal.timeout(10000),
      headers: { "user-agent": SCANNER_UA, range: `bytes=${from}-${totalBytes - 1}` },
    });
    if (!tail.ok && tail.status !== 206) {
      await tail.body?.cancel().catch(() => undefined);
      return null;
    }
    const tailBytes = await readAtMost(tail, PROBE_BYTES);
    return probeMp4TailMs(tailBytes) ?? probeDurationMs(tailBytes, hint, { totalBytes });
  } catch {
    return null;
  }
}

/**
 * Validate a creative URL: reachable, right media type, within LEAN weight
 * limits, and — for video and audio — within the maximum duration.
 *
 * An over-long creative is refused outright. A creative whose duration cannot be
 * read from the link is not refused: it is recorded as a warning for the admin
 * who approves the campaign, because guessing a length would be worse than
 * admitting it is unknown. Uploaded creatives are the strict case, and are
 * handled by checkAssetCreative() where the bytes are on hand.
 */
export async function scanCreative(rawUrl: string, creativeType: string): Promise<CreativeScan> {
  const scannedAt = Date.now();
  const fail = (flags: string[], bytes = 0, contentType = "", warnings: string[] = []): CreativeScan => ({
    ok: false,
    bytes,
    contentType,
    durationMs: null,
    flags,
    warnings,
    scannedAt,
    source: "url",
  });
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return fail(["invalid url"]);
  }
  if (url.protocol !== "https:") return fail(["creative must be https"]);
  if (isBlockedHost(url.hostname)) return fail(["blocked host"]);

  const maxSeconds = maxAdSecondsFor(creativeType);
  try {
    // Ask for a slice when there is a duration to measure; otherwise the headers
    // alone are enough and the body is cancelled unread.
    const res = await fetch(url.href, {
      signal: AbortSignal.timeout(10000),
      headers: maxSeconds === null ? { "user-agent": SCANNER_UA } : { "user-agent": SCANNER_UA, range: `bytes=0-${PROBE_BYTES - 1}` },
    });
    if (!res.ok && res.status !== 206) {
      await res.body?.cancel().catch(() => undefined);
      return fail([`http ${res.status}`]);
    }
    const contentType = String(res.headers.get("content-type") || "").split(";")[0].trim();
    const len = totalLengthOf(res);
    const want = creativeType === "video" ? "video/" : creativeType === "audio" ? "audio/" : "image/";
    const flags: string[] = [];
    const warnings: string[] = [];
    if (contentType && !contentType.startsWith(want)) flags.push(`content-type ${contentType || "unknown"} is not ${want.slice(0, -1)}`);
    const max = CREATIVE_MAX_BYTES[creativeType] || CREATIVE_MAX_BYTES.image;
    if (len > 0 && len > max) flags.push(`creative too heavy (${Math.round(len / 1024)} KB > ${Math.round(max / 1024)} KB LEAN limit)`);

    let durationMs: number | null = null;
    if (maxSeconds !== null) {
      durationMs = await measureLinkedDuration(url, contentType, creativeType, len);
      const breach = durationBreach(creativeType, durationMs);
      if (breach) flags.push(breach);
      else if (durationMs === null) warnings.push(`duration of this ${creativeType} creative could not be verified from the link`);
      await res.body?.cancel().catch(() => undefined);
    } else {
      await res.body?.cancel().catch(() => undefined);
    }

    return { ok: flags.length === 0, bytes: len, contentType, durationMs, flags, warnings, scannedAt, source: "url" };
  } catch {
    return fail(["unreachable"]);
  }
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
      headers: { "user-agent": "ElskuAdScanner/1.0 (ad-policy)" },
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
