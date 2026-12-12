/**
 * Media duration probing, with no dependencies and no native binaries.
 *
 * Ad creatives are capped by duration (see MAX_AD_CREATIVE_SECONDS in
 * ad-policy.ts), and a cap is only real if the server can measure the file
 * itself: a duration the client declares is a duration the client can lie
 * about. ffprobe is not available on the Workers runtime this deploys to, so
 * the containers the uploader already allows are parsed here directly.
 *
 * The container is sniffed from magic bytes rather than taken from the MIME
 * type, for the same reason saveUploadedMedia() verifies magic bytes: the
 * declared type is an claim, the bytes are the evidence. The MIME type is used
 * only as a hint when the bytes are ambiguous.
 *
 * Every parser is bounded — it reads headers, never the whole payload — and
 * returns null rather than guessing when a duration genuinely is not present.
 * Callers decide what "unknown" means for them (ad uploads refuse it, the
 * remote-URL scanner records it as a flag for the admin who approves).
 */

/** Container families this knows how to read. */
export type MediaFamily = "mp4" | "webm" | "wav" | "mp3" | "ogg";

/** Big enough to hold any header this reads; payloads are never scanned whole. */
const SCAN_LIMIT = 4 * 1024 * 1024;

function ascii(b: Uint8Array, at: number, len: number): string {
  let out = "";
  for (let i = 0; i < len; i += 1) out += String.fromCharCode(b[at + i] || 0);
  return out;
}

/** Identify the container from its first bytes. */
export function sniffFamily(b: Uint8Array): MediaFamily | null {
  if (b.length < 12) return null;
  // ISO base media: any brand, 'ftyp' at offset 4. Covers .mp4/.m4a/.mov.
  if (ascii(b, 4, 4) === "ftyp") return "mp4";
  // EBML header — Matroska and WebM (audio/webm and video/webm alike).
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return "webm";
  if (ascii(b, 0, 4) === "OggS") return "ogg";
  if (ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "WAVE") return "wav";
  if (ascii(b, 0, 3) === "ID3") return "mp3";
  if (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) return "mp3";
  return null;
}

/** Map a MIME type to a family, used as a hint when sniffing comes up empty. */
export function familyForMime(mime: string): MediaFamily | null {
  const m = String(mime || "").toLowerCase().split(";")[0].trim();
  if (m === "video/mp4" || m === "audio/mp4" || m === "video/quicktime" || m === "audio/x-m4a" || m === "video/x-m4v") return "mp4";
  if (m === "video/webm" || m === "audio/webm" || m === "video/x-matroska" || m === "audio/x-matroska") return "webm";
  if (m === "audio/wav" || m === "audio/x-wav" || m === "audio/wave") return "wav";
  if (m === "audio/mpeg" || m === "audio/mp3") return "mp3";
  if (m === "audio/ogg" || m === "video/ogg" || m === "application/ogg" || m === "audio/opus") return "ogg";
  return null;
}

/* ── ISO base media (MP4 / MOV / M4A) ────────────────────────────────────────
 * Boxes are [size:u32][type:4cc][payload]. size==1 means a 64-bit largesize
 * follows; size==0 means the box runs to the end of the file. The duration
 * lives in moov/mvhd as (duration / timescale) seconds. Streamed files
 * ("fragmented" MP4) often carry mvhd.duration = 0, so the per-track mdhd
 * durations are collected as a fallback.
 */
const MP4_CONTAINERS = new Set(["moov", "trak", "mdia", "minf", "stbl", "edts", "dinf", "udta"]);

/** Read the duration declared by the boxes inside [start, end). */
function mp4DurationIn(b: Uint8Array, start: number, end: number): number | null {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let mvhd: number | null = null;
  let bestTrack = 0;

  const CONTAINERS = MP4_CONTAINERS;

  const walk = (start: number, end: number, depth: number): void => {
    if (depth > 6 || mvhd !== null) return;
    let at = start;
    while (at + 8 <= end) {
      let size = dv.getUint32(at);
      const type = ascii(b, at + 4, 4);
      let header = 8;
      if (size === 1) {
        if (at + 16 > end) return;
        // 64-bit largesize. Files this size are not something an ad creative is.
        const hi = dv.getUint32(at + 8);
        const lo = dv.getUint32(at + 12);
        if (hi > 0) return;
        size = lo;
        header = 16;
      } else if (size === 0) {
        size = end - at; // box extends to end of container
      }
      if (size < header || at + size > end) return; // truncated or corrupt: stop
      const payload = at + header;
      const boxEnd = at + size;

      if (type === "mvhd" || type === "mdhd") {
        // Version 1 widens creation/modification to 64 bits and the duration to
        // 64 bits, so how far it is safe to read depends on the version byte.
        const version = b[payload];
        const needed = version === 1 ? 32 : 20;
        if (boxEnd >= payload + needed) {
          const timescale = version === 1 ? dv.getUint32(payload + 20) : dv.getUint32(payload + 12);
          const units = version === 1 ? Number(dv.getBigUint64(payload + 24)) : dv.getUint32(payload + 16);
          if (timescale > 0 && units > 0) {
            const ms = (units / timescale) * 1000;
            if (type === "mvhd") mvhd = ms;
            else bestTrack = Math.max(bestTrack, ms);
          }
        }
      } else if (CONTAINERS.has(type)) {
        walk(payload, boxEnd, depth + 1);
        if (mvhd !== null) return;
      }
      at = boxEnd;
    }
  };

  walk(start, end, 0);
  const ms = mvhd && mvhd > 0 ? mvhd : bestTrack;
  return ms > 0 ? Math.round(ms) : null;
}

function mp4DurationMs(b: Uint8Array): number | null {
  return mp4DurationIn(b, 0, Math.min(b.length, SCAN_LIMIT));
}

/**
 * Find a moov box anywhere in the buffer and read its duration.
 *
 * For when only the tail of a remote creative could be fetched: a file that is
 * not "faststart" keeps moov at the end, after mdat, and moov is
 * self-contained, so the tail alone is enough to measure it. Scanning for the
 * 4cc instead of walking boxes from offset 0 is the whole point — a tail starts
 * mid-mdat, where the box structure means nothing until moov appears.
 */
export function probeMp4TailMs(bytes: Uint8Array | Buffer): number | null {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (!b || b.length < 16) return null;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const limit = Math.min(b.length, SCAN_LIMIT);
  for (let i = 4; i + 4 <= limit; i += 1) {
    if (ascii(b, i, 4) !== "moov") continue;
    const boxStart = i - 4;
    let size = dv.getUint32(boxStart);
    let header = 8;
    if (size === 1) {
      if (boxStart + 16 > limit) continue;
      if (dv.getUint32(boxStart + 8) > 0) continue; // beyond any real creative
      size = dv.getUint32(boxStart + 12);
      header = 16;
    }
    if (size < header || boxStart + size > limit) continue;
    const ms = mp4DurationIn(b, boxStart + header, boxStart + size);
    if (ms !== null) return ms;
  }
  return null;
}

/* ── WebM / Matroska (EBML) ──────────────────────────────────────────────────
 * Elements are [id:vint][size:vint][payload]. Segment/Info carries
 * TimecodeScale (nanoseconds per unit, default 1e6) and Duration (float, in
 * those units), so the length is Duration * TimecodeScale / 1e6 milliseconds.
 */
function readVint(b: Uint8Array, at: number, keepMarker: boolean): { value: number; len: number } | null {
  if (at >= b.length) return null;
  const first = b[at];
  if (first === 0) return null;
  let len = 1;
  while (len <= 8 && (first & (0x80 >> (len - 1))) === 0) len += 1;
  if (len > 8 || at + len > b.length) return null;
  let value = keepMarker ? first : first & (0xff >> len);
  let allOnes = (first & (0xff >> len)) === (0xff >> len);
  for (let i = 1; i < len; i += 1) {
    value = value * 256 + b[at + i];
    if (b[at + i] !== 0xff) allOnes = false;
  }
  // A size whose every value bit is 1 means "unknown — runs to end of parent".
  return { value: !keepMarker && allOnes ? -1 : value, len };
}

function readUint(b: Uint8Array, at: number, len: number): number {
  let v = 0;
  for (let i = 0; i < len; i += 1) v = v * 256 + (b[at + i] || 0);
  return v;
}

const EBML_IDS = {
  segment: 0x18538067,
  info: 0x1549a966,
  timecodeScale: 0x2ad7b1,
  duration: 0x4489,
  cluster: 0x1f43b675,
};

function webmDurationMs(b: Uint8Array): number | null {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const limit = Math.min(b.length, SCAN_LIMIT);
  let at = 0;

  // Skip the EBML header element, then step into the Segment.
  const headId = readVint(b, at, true);
  if (!headId) return null;
  at += headId.len;
  const headSize = readVint(b, at, false);
  if (!headSize) return null;
  at += headSize.len + Math.max(0, headSize.value);

  const segId = readVint(b, at, true);
  if (!segId || segId.value !== EBML_IDS.segment) return null;
  at += segId.len;
  const segSize = readVint(b, at, false);
  if (!segSize) return null;
  at += segSize.len;
  const segEnd = segSize.value < 0 ? limit : Math.min(limit, at + segSize.value);

  // Walk the Segment's children looking for Info. Clusters hold the media and
  // can be enormous, so an unknown-size child ends the walk rather than being
  // stepped over blindly.
  let scale = 1_000_000;
  let duration: number | null = null;
  for (let guard = 0; guard < 64 && at + 2 <= segEnd; guard += 1) {
    const id = readVint(b, at, true);
    if (!id) break;
    const idEnd = at + id.len;
    const size = readVint(b, idEnd, false);
    if (!size) break;
    const payload = idEnd + size.len;
    if (size.value < 0) break;
    const childEnd = Math.min(segEnd, payload + size.value);

    if (id.value === EBML_IDS.info) {
      let p = payload;
      for (let g2 = 0; g2 < 32 && p + 2 <= childEnd; g2 += 1) {
        const eid = readVint(b, p, true);
        if (!eid) break;
        const esize = readVint(b, p + eid.len, false);
        if (!esize || esize.value < 0) break;
        const ep = p + eid.len + esize.len;
        if (ep + esize.value > childEnd) break;
        if (eid.value === EBML_IDS.timecodeScale && esize.value <= 8) {
          const v = readUint(b, ep, esize.value);
          if (v > 0) scale = v;
        } else if (eid.value === EBML_IDS.duration && (esize.value === 4 || esize.value === 8)) {
          const v = esize.value === 4 ? dv.getFloat32(ep) : dv.getFloat64(ep);
          if (Number.isFinite(v) && v > 0) duration = v;
        }
        p = ep + esize.value;
      }
      if (duration !== null) break;
    } else if (id.value === EBML_IDS.cluster) {
      break; // media starts here; Info did not precede it
    }
    at = childEnd;
  }

  if (duration === null) return null;
  const ms = (duration * scale) / 1_000_000;
  return Number.isFinite(ms) && ms > 0 ? Math.round(ms) : null;
}

/* ── WAV (RIFF) ──────────────────────────────────────────────────────────────
 * Uncompressed, so the length is exactly data-bytes / byte-rate.
 */
function wavDurationMs(b: Uint8Array): number | null {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const limit = Math.min(b.length, SCAN_LIMIT);
  let byteRate = 0;
  let at = 12;
  while (at + 8 <= limit) {
    const id = ascii(b, at, 4);
    const size = dv.getUint32(at + 4, true);
    const payload = at + 8;
    if (id === "fmt " && payload + 12 <= limit) byteRate = dv.getUint32(payload + 8, true);
    if (id === "data") {
      // The declared chunk size, not the bytes on hand: a ranged read of a WAV
      // delivers the header and a slice of the samples, and measuring the slice
      // would under-report the length and let an over-long creative through.
      const dataBytes = size > 0 ? size : limit - payload;
      if (byteRate > 0 && dataBytes > 0) return Math.round((dataBytes / byteRate) * 1000);
      return null;
    }
    at = payload + size + (size % 2); // chunks are word-aligned
    if (size === 0 && id !== "data") break;
  }
  return null;
}

/* ── MP3 ─────────────────────────────────────────────────────────────────────
 * A Xing/Info or VBRI header gives an exact frame count; without one the file
 * is assumed constant-bitrate and estimated from the first frame's bitrate,
 * which is what every player does for a headerless stream.
 */
const MP3_BITRATES_V1_L3 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const MP3_BITRATES_V2_L3 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const MP3_RATES = {
  mpeg1: [44100, 48000, 32000],
  mpeg2: [22050, 24000, 16000],
  mpeg25: [11025, 12000, 8000],
};

function mp3DurationMs(b: Uint8Array, totalBytes: number): number | null {
  const limit = Math.min(b.length, SCAN_LIMIT);
  let at = 0;
  if (ascii(b, 0, 3) === "ID3" && b.length >= 10) {
    // Syncsafe 28-bit size, excluding the 10-byte header.
    const size = ((b[6] & 0x7f) << 21) | ((b[7] & 0x7f) << 14) | ((b[8] & 0x7f) << 7) | (b[9] & 0x7f);
    at = 10 + size + ((b[5] & 0x10) !== 0 ? 10 : 0); // bit 4: a footer is present
  }

  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  // Find the first real frame header. A bare 0xFFE0 can occur inside data, so
  // the version/layer/bitrate/rate fields are all required to be valid.
  let frame = -1;
  let version = "";
  let sampleRate = 0;
  let bitrate = 0;
  let samplesPerFrame = 1152;
  for (let i = Math.max(0, at); i + 4 <= limit; i += 1) {
    if (b[i] !== 0xff || (b[i + 1] & 0xe0) !== 0xe0) continue;
    const versionBits = (b[i + 1] >> 3) & 0x03;
    const layerBits = (b[i + 1] >> 1) & 0x03;
    const bitrateIndex = (b[i + 2] >> 4) & 0x0f;
    const rateIndex = (b[i + 2] >> 2) & 0x03;
    if (versionBits === 1 || layerBits === 0 || bitrateIndex === 0 || bitrateIndex === 15 || rateIndex === 3) continue;
    version = versionBits === 3 ? "mpeg1" : versionBits === 2 ? "mpeg2" : "mpeg25";
    const rates = version === "mpeg1" ? MP3_RATES.mpeg1 : version === "mpeg2" ? MP3_RATES.mpeg2 : MP3_RATES.mpeg25;
    sampleRate = rates[rateIndex];
    const layer = layerBits === 1 ? 3 : layerBits === 2 ? 2 : 1;
    if (layer === 3) {
      const table = version === "mpeg1" ? MP3_BITRATES_V1_L3 : MP3_BITRATES_V2_L3;
      bitrate = table[bitrateIndex];
      samplesPerFrame = version === "mpeg1" ? 1152 : 576;
    } else if (layer === 2) {
      bitrate = MP3_BITRATES_V1_L3[bitrateIndex] || 0; // close enough for an estimate
      samplesPerFrame = 1152;
    } else {
      bitrate = [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448][bitrateIndex];
      samplesPerFrame = 384;
    }
    if (!sampleRate || !bitrate) continue;
    frame = i;
    break;
  }
  if (frame < 0) return null;

  // Xing / Info: an exact frame count, if the encoder wrote one.
  const window = Math.min(limit, frame + 200);
  for (let i = frame + 4; i + 12 <= window; i += 1) {
    const tag = ascii(b, i, 4);
    if (tag !== "Xing" && tag !== "Info") continue;
    const flags = dv.getUint32(i + 4);
    if (flags & 0x01) {
      const frames = dv.getUint32(i + 8);
      if (frames > 0) return Math.round((frames * samplesPerFrame * 1000) / sampleRate);
    }
    break;
  }
  // VBRI (Fraunhofer) sits at a fixed offset from the frame header.
  if (frame + 52 <= limit && ascii(b, frame + 36, 4) === "VBRI") {
    const frames = dv.getUint32(frame + 36 + 14);
    if (frames > 0) return Math.round((frames * samplesPerFrame * 1000) / sampleRate);
  }

  // Constant-bitrate estimate. totalBytes is the length of the whole file, not
  // of the slice held here: with only the head of a remote creative in memory,
  // measuring the slice would report the slice's length and under-report the
  // ad, which is the one error a duration cap must never make.
  const audioBytes = Math.max(limit, Math.min(totalBytes, SCAN_LIMIT)) - frame;
  if (audioBytes <= 0) return null;
  // bytes * 8 / kbps == milliseconds
  return Math.round((audioBytes * 8) / bitrate);
}

/* ── Ogg (Opus / Vorbis) ─────────────────────────────────────────────────────
 * Duration comes from the granule position of the last complete page: it is a
 * sample count at 48 kHz for Opus and at the stream's own rate for Vorbis.
 */
function oggDurationMs(b: Uint8Array): number | null {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const limit = Math.min(b.length, SCAN_LIMIT);
  let at = 0;
  let sampleRate = 48000;
  let preSkip = 0;
  let isOpus = false;
  let identified = false;
  let lastGranule = -1;
  let complete = false;

  for (let guard = 0; guard < 200000 && at + 27 <= limit; guard += 1) {
    if (ascii(b, at, 4) !== "OggS") break;
    const pageStart = at;
    const granule = dv.getBigUint64(at + 6, true);
    const segments = b[at + 26];
    if (at + 27 + segments > limit) break;
    let dataSize = 0;
    for (let i = 0; i < segments; i += 1) dataSize += b[at + 27 + i];
    const payload = at + 27 + segments;
    if (payload + dataSize > limit) break;

    if (!identified && dataSize > 0) {
      if (ascii(b, payload, 8) === "OpusHead" && payload + 14 <= limit) {
        isOpus = true;
        identified = true;
        preSkip = dv.getUint16(payload + 10, true);
        sampleRate = 48000; // Opus granules are always 48 kHz
      } else if (b[payload] === 0x01 && ascii(b, payload + 1, 6) === "vorbis" && payload + 16 <= limit) {
        identified = true;
        sampleRate = dv.getUint32(payload + 12, true) || 48000;
      }
    }
    // -1 (all bits set) marks a continued/placeholder page, not a position.
    if (granule !== 0xffffffffffffffffn && granule > 0n) lastGranule = Number(granule);
    at = payload + dataSize;
    // The end-of-stream flag, or running exactly out of buffer, means the whole
    // stream was seen. Anything else is a partial read: the last granule found
    // is then somewhere in the middle of the media, not at its end.
    // header_type bit 0x04 marks the end of the stream.
    complete = (b[pageStart + 5] & 0x04) !== 0 || at >= limit;
  }

  if (!complete || lastGranule < 0 || sampleRate <= 0) return null;
  const samples = isOpus ? Math.max(0, lastGranule - preSkip) : lastGranule;
  if (samples <= 0) return null;
  return Math.round((samples / sampleRate) * 1000);
}

/**
 * Measure a media file's duration in whole milliseconds, or null when the
 * container holds no duration this can read.
 */
export function probeDurationMs(
  bytes: Uint8Array | Buffer,
  mime = "",
  opts: { totalBytes?: number } = {}
): number | null {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (!b || b.length < 12) return null;
  // How long the whole file is, when only part of it was read. Defaults to the
  // bytes in hand, which is the right answer for an upload.
  const totalBytes = Math.max(b.length, Number(opts.totalBytes) || 0);
  const family = sniffFamily(b) || familyForMime(mime);
  switch (family) {
    case "mp4":
      return mp4DurationMs(b);
    case "webm":
      return webmDurationMs(b);
    case "wav":
      return wavDurationMs(b);
    case "mp3":
      return mp3DurationMs(b, totalBytes);
    case "ogg":
      return oggDurationMs(b);
    default:
      return null;
  }
}

/** Seconds, rounded up — a 30.4s clip is over a 30s cap, not under it. */
export function durationSeconds(ms: number | null): number | null {
  return ms === null ? null : Math.ceil(ms / 1000);
}

/** "0:42" / "1:07" — for messages and console labels. */
export function formatDuration(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms) || ms < 0) return "—";
  const total = Math.round(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}
