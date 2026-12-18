/**
 * Media limits, stated once.
 *
 * The server owns these numbers (`src/lib/media.ts` enforces them against the
 * real bytes). This module exists because a second party now needs them before
 * a request is ever made: the offline blob store. Persisting a 40MB photo on
 * somebody's phone, holding it for a day, then uploading it only to be told
 * "File size must be between 1 byte and 5MB" wastes the one resource a phone is
 * always short of. So the store refuses at the same threshold, with the same
 * sentence, before a byte is written.
 *
 * Deliberately dependency-free: no node imports, no db, no crypto. A client
 * bundle may import it and get identical truth, which is the only way two
 * enforcers stay one policy.
 *
 * The server remains the authority. A client-side cap is a courtesy that saves
 * storage and a slow upload; it never decides what lands.
 */

export type MediaKind = "image" | "video" | "audio" | "file";

const MB = 1024 * 1024;

/** Every accepted mime type, with the kind it is and the largest payload. */
export const MEDIA_TYPES: Record<string, { kind: MediaKind; maxBytes: number }> = {
  "image/jpeg": { kind: "image", maxBytes: 5 * MB },
  "image/png": { kind: "image", maxBytes: 5 * MB },
  "image/webp": { kind: "image", maxBytes: 5 * MB },
  "image/gif": { kind: "image", maxBytes: 5 * MB },
  "video/mp4": { kind: "video", maxBytes: 25 * MB },
  "video/webm": { kind: "video", maxBytes: 25 * MB },
  "audio/mpeg": { kind: "audio", maxBytes: 5 * MB },
  "audio/webm": { kind: "audio", maxBytes: 5 * MB },
  "audio/ogg": { kind: "audio", maxBytes: 5 * MB },
  "audio/wav": { kind: "audio", maxBytes: 5 * MB },
  // Digital-store deliverables — only reachable via purpose=store uploads.
  "application/pdf": { kind: "file", maxBytes: 25 * MB },
  "application/zip": { kind: "file", maxBytes: 25 * MB },
  "application/x-zip-compressed": { kind: "file", maxBytes: 25 * MB },
  "application/epub+zip": { kind: "file", maxBytes: 25 * MB },
};

/** Mime → largest accepted payload, in bytes. Derived, so it cannot disagree. */
export const MAX_MEDIA_BYTES: Record<string, number> = Object.fromEntries(
  Object.entries(MEDIA_TYPES).map(([mime, spec]) => [mime, spec.maxBytes])
);

/** The cap for a mime type, or null when the type is not accepted at all. */
export function maxBytesForMime(mime: string): number | null {
  const v = MAX_MEDIA_BYTES[mime];
  return typeof v === "number" ? v : null;
}

/** The kind behind a mime type, or null when the type is not accepted. */
export function mediaKindForMime(mime: string): MediaKind | null {
  return MEDIA_TYPES[mime]?.kind ?? null;
}

export function mbLabel(bytes: number): string {
  return `${Math.round(bytes / MB)}MB`;
}

/**
 * The refusal for a payload that is empty, over its cap, or of an unknown type —
 * one sentence, used by the server and by the phone, so the words a person reads
 * never depend on which of the two turned them away.
 */
export function sizeRefusal(mime: string, sizeBytes: number): string | null {
  const cap = maxBytesForMime(mime);
  if (cap === null) return `Unsupported file type: ${mime || "unknown"}`;
  if (!(sizeBytes > 0) || sizeBytes > cap) {
    return `File size must be between 1 byte and ${mbLabel(cap)}`;
  }
  return null;
}
