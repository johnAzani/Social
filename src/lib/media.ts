import { createHash } from "node:crypto";
import { getCloudflareBindings, getDb, newId } from "./db";

const ALLOWED_TYPES: Record<string, { ext: string; maxBytes: number; kind: "image" | "video" | "audio" | "file" }> = {
  "image/jpeg": { ext: ".jpg", maxBytes: 5 * 1024 * 1024, kind: "image" },
  "image/png": { ext: ".png", maxBytes: 5 * 1024 * 1024, kind: "image" },
  "image/webp": { ext: ".webp", maxBytes: 5 * 1024 * 1024, kind: "image" },
  "image/gif": { ext: ".gif", maxBytes: 5 * 1024 * 1024, kind: "image" },
  "video/mp4": { ext: ".mp4", maxBytes: 25 * 1024 * 1024, kind: "video" },
  "video/webm": { ext: ".webm", maxBytes: 25 * 1024 * 1024, kind: "video" },
  "audio/mpeg": { ext: ".mp3", maxBytes: 5 * 1024 * 1024, kind: "audio" },
  "audio/webm": { ext: ".weba", maxBytes: 5 * 1024 * 1024, kind: "audio" },
  "audio/ogg": { ext: ".ogg", maxBytes: 5 * 1024 * 1024, kind: "audio" },
  "audio/wav": { ext: ".wav", maxBytes: 5 * 1024 * 1024, kind: "audio" },
  // Digital-store deliverables — only reachable via purpose=store uploads
  "application/pdf": { ext: ".pdf", maxBytes: 25 * 1024 * 1024, kind: "file" },
  "application/zip": { ext: ".zip", maxBytes: 25 * 1024 * 1024, kind: "file" },
  "application/x-zip-compressed": { ext: ".zip", maxBytes: 25 * 1024 * 1024, kind: "file" },
  "application/epub+zip": { ext: ".epub", maxBytes: 25 * 1024 * 1024, kind: "file" },
};

export function mediaKindForMime(mime: string): "image" | "video" | "audio" | "file" | null {
  return ALLOWED_TYPES[mime]?.kind ?? null;
}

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

export async function saveUploadedMedia(
  uploaderId: string,
  file: File,
  purpose: string = ""
) {
  const spec = ALLOWED_TYPES[file.type];
  if (!spec) {
    throw new Error(`Unsupported file type: ${file.type || "unknown"}`);
  }
  if (file.size <= 0 || file.size > spec.maxBytes) {
    throw new Error(`File size must be between 1 byte and ${Math.round(spec.maxBytes / (1024 * 1024))}MB`);
  }

  const arrayBuffer = await file.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);

  if (!verifyMagicBytes(buffer, file.type)) {
    throw new Error("File content does not match declared file type");
  }

  // Computed once, here, and stored: serving needs it to answer If-None-Match
  // without re-hashing every request.
  const contentHash = createHash("sha256").update(buffer).digest("hex");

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

  const db = await getDb();
  await db.run(
    `INSERT INTO media_assets (id, uploader_id, filename, mime_type, size_bytes, storage_path, purpose, content_hash, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    uploaderId,
    filename,
    file.type,
    buffer.length,
    storagePath,
    purpose.trim().toLowerCase(),
    contentHash,
    Date.now()
  );

  return {
    id,
    url: `/api/media/${id}`,
    mimeType: file.type,
    kind: spec.kind,
    sizeBytes: buffer.length,
  };
}
