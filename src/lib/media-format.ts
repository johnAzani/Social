/**
 * Presentation-side facts about an upload: what kind of thing it is, which
 * surface it came from, and how to say its size and length in words.
 *
 * Deliberately free of `node:` and `next/` imports so a client component can
 * use it — `src/lib/media.ts` holds the upload pipeline and pulls in
 * `node:crypto`, which must never reach a browser bundle.
 *
 * The API route and the gallery both read the labels from here. Two copies of
 * "Profile photo" is two chances for the grid to say one thing and the endpoint
 * to mean another.
 */

export const MEDIA_KINDS = ["image", "video", "audio", "file"] as const;
export type MediaKind = (typeof MEDIA_KINDS)[number];

/** Kind by mime prefix — the same buckets the admin storage monitor reports. */
export function kindOfMime(mime: string): MediaKind {
  const m = (mime || "").toLowerCase();
  if (m.startsWith("image/")) return "image";
  if (m.startsWith("video/")) return "video";
  if (m.startsWith("audio/")) return "audio";
  return "file";
}

/** The `purpose` an uploader declared, as the person sees it. */
export const SURFACE_LABELS: Record<string, string> = {
  post: "Post",
  story: "Story",
  avatar: "Profile photo",
  cover: "Cover photo",
  chat: "Chat attachment",
  voice: "Voice note",
  store: "Store product",
  ad: "Ad creative",
};

export function surfaceLabel(purpose: string): string {
  const key = (purpose || "").toLowerCase();
  return SURFACE_LABELS[key] || (key ? key.charAt(0).toUpperCase() + key.slice(1) : "Upload");
}

/** Filter chips, in the order a person reaches for them. */
export const KIND_LABELS: Record<MediaKind, string> = {
  image: "Photos",
  video: "Videos",
  audio: "Audio",
  file: "Files",
};

/** One attached thing, named the way a person names it: "Image", not "Photos". */
export function kindNoun(kind: MediaKind | string): string {
  if (kind === "image") return "Image";
  if (kind === "video") return "Video";
  if (kind === "audio") return "Audio";
  return "File";
}

/** 512 → "512 B", 839680 → "820 KB", 431932416 → "412 MB". */
/**
 * Why the bytes a person just picked cannot be shown, and what to do about it.
 *
 * A picker can hand back a file this browser cannot open: HEIC or HEIF straight
 * off a phone camera, AVIF from a downloader, a cloud-only photo that streamed
 * in empty, a truncated download, a 0-byte share. The element fires `error`, and
 * until now the preview showed the browser's torn-photo glyph on a dark card —
 * which on a phone reads as "nothing happened". Naming the format is the half
 * that is actionable: HEIC has a fix in camera settings, a cloud-only file has a
 * fix in the gallery app, and "try another photo" is a fix for everything else.
 *
 * One sentence per failure, shared by the post composer and chat, so the same
 * problem never has two vocabularies.
 */
export function undecodableMessage(mime: string): string {
  const m = String(mime || "").toLowerCase();
  if (m === "image/heic" || m === "image/heif") {
    return "This phone saved the photo as HEIC, which this browser can't open. Pick a JPEG or PNG, or turn off HEIC (High Efficiency) in your camera settings.";
  }
  if (m === "image/avif") {
    return "This browser can't open AVIF photos. Pick the same photo as a JPEG or PNG and it will preview.";
  }
  if (m.startsWith("image/")) {
    return "That photo couldn't be opened on this device. It may still be in the cloud rather than downloaded, or the file is damaged — try another photo.";
  }
  if (m.startsWith("video/")) {
    return "That video couldn't be opened on this device — this browser may not play the format. An MP4 clip usually works.";
  }
  if (m.startsWith("audio/")) {
    return "That audio couldn't be played on this device — the format may not be supported here. Try recording it again.";
  }
  return "That file couldn't be opened on this device.";
}

export function formatBytes(bytes: number): string {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return "0 B";
  if (n < 1024) return `${Math.round(n)} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = n / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  // Below 10 the second decimal is the difference between "1.4 MB" and "1 MB"
  // for a file somebody is trying to recognise; above it, it is noise.
  return `${value < 10 ? value.toFixed(1).replace(/\.0$/, "") : Math.round(value)} ${units[unit]}`;
}

/** Milliseconds as a clock: 14000 → "0:14", 185000 → "3:05", 3723000 → "1:02:03". */
export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(Number(ms) || 0) / 1000);
  if (total <= 0) return "";
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = Math.floor(total % 60);
  const mm = hours > 0 ? String(minutes).padStart(2, "0") : String(minutes);
  const ss = String(seconds).padStart(2, "0");
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** A stable calendar day: UTC, so the same upload reads the same for everyone. */
export function formatDay(ts: number): string {
  const at = Number(ts);
  if (!Number.isFinite(at) || at <= 0) return "";
  return new Date(at).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** How long ago, coarsely — for the tile corner, where a date is too long. */
export function formatAgo(ts: number, now: number = Date.now()): string {
  const at = Number(ts);
  if (!Number.isFinite(at) || at <= 0) return "";
  const mins = Math.floor((now - at) / 60000);
  if (mins < 1) return "now";
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d`;
  const weeks = Math.floor(days / 7);
  if (weeks < 5) return `${weeks}w`;
  return formatDay(at);
}
