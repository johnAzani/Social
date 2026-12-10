export interface SocialLink {
  url: string;
  label: string;
}

export const MAX_SOCIAL_LINKS = 6;

/** Accepts the stored JSON string (or an already-parsed array) and returns clean links. */
export function parseSocialLinks(raw: unknown): SocialLink[] {
  let arr: unknown = raw;
  if (typeof raw === "string") {
    const s = raw.trim();
    if (!s) return [];
    try {
      arr = JSON.parse(s);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(arr)) return [];
  const out: SocialLink[] = [];
  for (const item of arr) {
    if (!item || typeof item !== "object") continue;
    const url = normalizeSocialUrl(String((item as { url?: unknown }).url ?? ""));
    if (!url || out.some((l) => l.url === url)) continue;
    const label = String((item as { label?: unknown }).label ?? "").trim().slice(0, 40);
    out.push({ url, label });
  }
  return out.slice(0, MAX_SOCIAL_LINKS);
}

/** Adds a scheme when missing and returns a safe http(s) URL — or null. */
export function normalizeSocialUrl(input: string): string | null {
  let s = String(input || "").trim();
  if (!s) return null;
  if (!/^https?:\/\//i.test(s)) {
    // Any other scheme (mailto:, javascript:, data:…) is not a social link.
    if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return null;
    s = "https://" + s;
  }
  let url: URL;
  try {
    url = new URL(s);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  const host = url.hostname;
  if (!host || !host.includes(".") || host.endsWith(".")) return null;
  // Shared profile links must never carry credentials.
  if (url.username || url.password) return null;
  return url.href;
}

/** "https://www.docoga.com.ng/?utm_source=instagram" → "docoga.com.ng/?utm_source=instagram" */
export function prettyUrl(url: string): string {
  return url.replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/$/, "");
}

export function platformName(url: string): string {
  let host = "";
  try {
    host = new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "Link";
  }
  if (host.endsWith("instagram.com")) return "Instagram";
  if (host.endsWith("x.com") || host.endsWith("twitter.com")) return "X";
  if (host.endsWith("tiktok.com")) return "TikTok";
  if (host.endsWith("youtube.com") || host === "youtu.be") return "YouTube";
  if (host.endsWith("facebook.com") || host === "fb.com") return "Facebook";
  if (host.endsWith("linkedin.com")) return "LinkedIn";
  if (host.endsWith("github.com")) return "GitHub";
  if (host.endsWith("t.me") || host.endsWith("telegram.me")) return "Telegram";
  if (host.endsWith("wa.me") || host.endsWith("whatsapp.com")) return "WhatsApp";
  if (host.endsWith("threads.net")) return "Threads";
  if (host.endsWith("snapchat.com")) return "Snapchat";
  return "Website";
}

/** Stored links plus the legacy single `website` field when it isn't listed already. */
export function effectiveLinks(profile: { social_links?: unknown; website?: string | null }): SocialLink[] {
  const links = parseSocialLinks(profile.social_links);
  const legacy = normalizeSocialUrl(profile.website || "");
  if (legacy && !links.some((l) => l.url === legacy)) links.push({ url: legacy, label: "" });
  return links;
}
