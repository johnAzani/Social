import { createHash } from "node:crypto";
import { normalizeLqip } from "./lqip";
import { normalizeHexColor } from "./dominant-color";
import { getCloudflareBindings, getDb, newId } from "./db";
import { durationBreach, durationUnreadableMessage } from "./ad-policy";
import { probeDurationMs } from "./media-duration";
import { sniffCodecBuffer } from "./video-autopsy";
import { MEDIA_TYPES, mediaKindForMime, sizeRefusal, type MediaKind } from "./media-limits";

// Re-exported so the server-side callers keep importing the kind lookup from
// here, while the definition lives beside the caps it must never contradict.
export { mediaKindForMime };

/**
 * Kind and cap come from `media-limits`, the table the offline blob store reads
 * before it will keep a byte on a phone: one policy, two enforcers. What the
 * server owns alone is the extension, because only the server names the file it
 * writes to R2. A type in the shared table with no extension here is left out of
 * ALLOWED_TYPES and therefore refused — drift can only ever fail closed.
 */
const EXT_BY_MIME: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "video/mp4": ".mp4",
  "video/webm": ".webm",
  "audio/mpeg": ".mp3",
  "audio/webm": ".weba",
  "audio/ogg": ".ogg",
  "audio/wav": ".wav",
  // Digital-store deliverables — only reachable via purpose=store uploads
  "application/pdf": ".pdf",
  "application/zip": ".zip",
  "application/x-zip-compressed": ".zip",
  "application/epub+zip": ".epub",
};

const ALLOWED_TYPES: Record<string, { ext: string; maxBytes: number; kind: MediaKind }> = Object.fromEntries(
  Object.entries(MEDIA_TYPES)
    .filter(([mime]) => Boolean(EXT_BY_MIME[mime]))
    .map(([mime, spec]) => [mime, { ext: EXT_BY_MIME[mime], maxBytes: spec.maxBytes, kind: spec.kind }])
);

function verifyMagicBytes(buf: Buffer, mime: string): boolean {
  if (buf.length < 4) return false;
  if (mime === "image/jpeg") return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if (mime === "image/png") return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  if (mime === "image/gif") return buf.subarray(0, 3).toString("ascii") === "GIF";
  if (mime === "image/webp") return buf.length >= 12 && buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP";
  if (mime === "video/mp4") return buf.length >= 8 && buf.subarray(4, 8).toString("ascii") === "ftyp";
  if (mime === "video/webm" || mime === "audio/webm") return buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
  if (mime === "audio/ogg") return buf.subarray(0, 4).toString("ascii") === "OggS";
  if (mime === "audio/wav") return buf.subarray(0, 4).toString("ascii") === "RIFF";
  if (mime === "audio/mpeg") return (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0);
  if (mime === "application/pdf") return buf.subarray(0, 5).toString("latin1") === "%PDF-";
  if (mime === "application/zip" || mime === "application/x-zip-compressed" || mime === "application/epub+zip")
    return buf[0] === 0x50 && buf[1] === 0x4b && (buf[2] === 0x03 || buf[2] === 0x05 || buf[2] === 0x07);
  return false;
}

/**
 * Read a stored asset's bytes back, from R2 or the local-disk fallback. Null
 * when the file cannot be read (gone, or no bucket bound in this runtime).
 */
async function readStoredBytes(storagePath: string): Promise<Uint8Array | null> {
  try {
    if (storagePath.startsWith("r2://")) {
      const { MEDIA_BUCKET } = await getCloudflareBindings();
      if (!MEDIA_BUCKET) return null;
      const obj = await MEDIA_BUCKET.get(storagePath.slice("r2://".length));
      if (!obj) return null;
      return new Uint8Array(await obj.arrayBuffer());
    }
    const fs = await import("node:fs");
    if (!fs.existsSync(storagePath)) return null;
    return new Uint8Array(fs.readFileSync(storagePath));
  } catch {
    return null;
  }
}

/**
 * The measured length of a stored asset in milliseconds, or null.
 *
 * Uploads are measured as they arrive, so this is normally a column read. It
 * falls back to reading the file and probing it — and writes the answer back —
 * for anything stored before durations were recorded, so an older upload can
 * still be used as an ad creative instead of being refused as unmeasurable.
 */
export async function measureStoredAssetDuration(assetId: string): Promise<number | null> {
  const db = await getDb();
  const asset = await db.get<{ storage_path: string; mime_type: string; duration_ms: number }>(
    "SELECT storage_path, mime_type, COALESCE(duration_ms, 0) as duration_ms FROM media_assets WHERE id = ?",
    assetId
  );
  if (!asset) return null;
  const stored = Number(asset.duration_ms) || 0;
  if (stored > 0) return stored;
  const bytes = await readStoredBytes(asset.storage_path);
  if (!bytes) return null;
  const ms = probeDurationMs(bytes, asset.mime_type);
  if (ms === null || ms <= 0) return null;
  await db.run("UPDATE media_assets SET duration_ms = ? WHERE id = ?", ms, assetId);
  return ms;
}

export async function saveUploadedMedia(
  uploaderId: string,
  file: File,
  purpose: string = "",
  dims: { w: number; h: number; bg?: string; lqip?: string } = { w: 0, h: 0, bg: "", lqip: "" }
) {
  const spec = ALLOWED_TYPES[file.type];
  if (!spec) {
    throw new Error(`Unsupported file type: ${file.type || "unknown"}`);
  }
  // One sentence, shared with the phone that refused the same bytes offline.
  const tooBig = sizeRefusal(file.type, file.size);
  if (tooBig) throw new Error(tooBig);

  const arrayBuffer = await file.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);

  if (!verifyMagicBytes(buffer, file.type)) {
    throw new Error("File content does not match declared file type");
  }

  // Computed once, here, and stored: serving needs it to answer If-None-Match
  // without re-hashing every request.
  const contentHash = createHash("sha256").update(buffer).digest("hex");

  // Length read out of the file's own container — never a number the client
  // sent. Stored for every media kind (a voice note or a post video gets an
  // honest duration too), and enforced for ad creatives, where length is a
  // policy limit rather than a detail.
  const timed = spec.kind === "video" || spec.kind === "audio";
  const durationMs = timed ? probeDurationMs(buffer, file.type) : null;
  // The FourCC, named from the bytes already in hand: the ledger learns what
  // it holds at the door, so a scheduled conversion can find every clip whose
  // format some phone's paint path will refuse, and the feed can one day
  // carry the answer instead of the stage sniffing it.
  const codec = spec.kind === "video" ? sniffCodecBuffer(new Uint8Array(arrayBuffer)) : "";
  const surface = purpose.trim().toLowerCase();
  if (surface === "ad" && timed) {
    // Fail closed. An unreadable duration is not evidence that a file is short,
    // and this is the one place the bytes are certainly on hand.
    const breach = durationBreach(spec.kind, durationMs);
    if (breach) throw new Error(breach.charAt(0).toUpperCase() + breach.slice(1));
    if (durationMs === null) throw new Error(durationUnreadableMessage(spec.kind));
  }

  // Interrupted-upload recovery. The commonest upload failure is not a
  // refusal — it is a successful write whose response died on a flaky link,
  // after which every honest retry used to mint a second asset and charge
  // the same bytes twice (the first copy then waited a day for the sweep).
  // A retry resends the identical form — same bytes, same purpose, same
  // declared shape — so recognise it here, after every validation above has
  // passed exactly as it would for a fresh upload, and answer with the asset
  // already written instead of paying for the bytes again. Scoped to the
  // uploader: dedupe never crosses between members.
  const clampedW = Math.min(20000, Math.max(0, Math.round(dims.w) || 0));
  const clampedH = Math.min(20000, Math.max(0, Math.round(dims.h) || 0));
  const cleanBg = normalizeHexColor(dims.bg);
  const cleanLqip = normalizeLqip(dims.lqip);
  const db = await getDb();
  const existing = await db.get<{
    id: string;
    mime_type: string;
    duration_ms: number;
    width: number;
    height: number;
    bg_color: string;
    lqip: string;
  }>(
    `SELECT id, mime_type, duration_ms, width, height, bg_color, lqip
       FROM media_assets
      WHERE uploader_id = ? AND content_hash = ? AND purpose = ?
        AND width = ? AND height = ? AND bg_color = ? AND lqip = ?
      ORDER BY created_at ASC
      LIMIT 1`,
    uploaderId,
    contentHash,
    surface,
    clampedW,
    clampedH,
    cleanBg,
    cleanLqip
  );
  if (existing) {
    return {
      id: existing.id,
      url: `/api/media/${existing.id}`,
      mimeType: file.type,
      kind: spec.kind,
      sizeBytes: buffer.length,
      durationMs,
      width: Number(existing.width || 0),
      height: Number(existing.height || 0),
      bgColor: cleanBg,
      lqip: cleanLqip,
    };
  }

  const id = newId("med");
  const filename = `${id}${spec.ext}`;
  const { MEDIA_BUCKET } = await getCloudflareBindings();

  let storagePath: string;
  if (MEDIA_BUCKET) {
    // Store natively in Cloudflare R2
    await MEDIA_BUCKET.put(filename, new Uint8Array(arrayBuffer), {
      httpMetadata: { contentType: file.type },
    });
    storagePath = `r2://${filename}`;
  } else {
    // Local disk fallback
    const fs = await import("node:fs");
    const path = await import("node:path");
    const uploadDir = process.env.KORA_UPLOAD_DIR || path.join(process.cwd(), "data", "uploads");
    if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });
    const fullPath = path.join(uploadDir, filename);
    fs.writeFileSync(fullPath, buffer);
    storagePath = fullPath;
  }

  await db.run(
    `INSERT INTO media_assets (id, uploader_id, filename, mime_type, size_bytes, storage_path, purpose, content_hash, duration_ms, width, height, bg_color, lqip, codec, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    uploaderId,
    filename,
    file.type,
    buffer.length,
    storagePath,
    surface,
    contentHash,
    durationMs ?? 0,
    // Layout hints, not policy: unlike duration (read from the container,
    // never trusted from a client) a wrong dimension only reserves a slightly
    // off box — the clamped stage absorbs it.
    clampedW,
    clampedH,
    // Validated here, on the server, because this string ends up inside a style
    // attribute on somebody else's screen: anything that is not a hex colour is
    // dropped, and the neutral skeleton takes over.
    cleanBg,
    // Validated at the door and again here: a thumbnail is a data URL headed
    // for an <img src>, so anything that is not a small raster image is stored
    // as empty and the wash / skeleton takes over.
    cleanLqip,
    codec,
    Date.now()
  );

  return {
    id,
    url: `/api/media/${id}`,
    mimeType: file.type,
    kind: spec.kind,
    sizeBytes: buffer.length,
    /** Milliseconds, or null when the container does not declare a length. */
    durationMs,
    width: clampedW,
    height: clampedH,
    /** The dominant colour, or "" when it was not measured or not a hex. */
    bgColor: cleanBg,
    /** The blur-up thumbnail, or "" when it was not made or not accepted. */
    lqip: cleanLqip,
  };
}
