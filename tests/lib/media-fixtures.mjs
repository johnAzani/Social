/**
 * Hand-built media containers, shared by the duration-probe suite and the ad
 * duration suite.
 *
 * Every byte is written deliberately: the duration goes into a real mvhd / EBML
 * Info / RIFF data chunk / Xing header / Ogg granule, so a parser cannot pass by
 * luck and the same files can be uploaded to the running app to prove the cap is
 * enforced end to end. ffprobe is not available here, and building the headers
 * by hand is the stronger test anyway — it pins the exact offsets being read.
 */
/* ── builders ─────────────────────────────────────────────────────────────── */

/** An ISO base media box: [size:u32][type:4cc][payload], or the 64-bit form. */
export function box(type, payload, { large = false } = {}) {
  const head = Buffer.alloc(large ? 16 : 8);
  const t = Buffer.from(type, "ascii");
  if (large) {
    head.writeUInt32BE(1, 0);
    t.copy(head, 4);
    head.writeUInt32BE(0, 8);
    head.writeUInt32BE(16 + payload.length, 12);
  } else {
    head.writeUInt32BE(8 + payload.length, 0);
    t.copy(head, 4);
  }
  return Buffer.concat([head, payload]);
}

/** Movie header: version 0 (32-bit) or version 1 (64-bit) fields. */
export function mvhd(timescale, duration, version = 0) {
  const p = Buffer.alloc(version === 1 ? 112 : 100);
  p.writeUInt8(version, 0);
  if (version === 1) {
    p.writeUInt32BE(timescale, 20);
    p.writeBigUInt64BE(BigInt(duration), 24);
  } else {
    p.writeUInt32BE(timescale, 12);
    p.writeUInt32BE(duration, 16);
  }
  return p;
}

export const mdhd = mvhd; // identical layout for the fields being read

export function ftyp() {
  return box("ftyp", Buffer.from("isom\u0000\u0000\u0002\u0000mp42isom", "latin1"));
}

/** A minimal EBML size vint, shortest encoding that fits. */
export function sizeVint(n) {
  if (n < 0x7f) return Buffer.from([0x80 | n]);
  if (n < 0x3fff) {
    const b = Buffer.alloc(2);
    b.writeUInt16BE(0x4000 | n);
    return b;
  }
  if (n < 0x1fffff) {
    const b = Buffer.alloc(3);
    b.writeUInt8(0x20 | (n >> 16), 0);
    b.writeUInt16BE(n & 0xffff, 1);
    return b;
  }
  const b = Buffer.alloc(4);
  b.writeUInt32BE(0x10000000 | n);
  return b;
}

export const el = (idBytes, payload) => Buffer.concat([Buffer.from(idBytes), sizeVint(payload.length), payload]);

export function uintBE(n) {
  const bytes = [];
  let v = n;
  do {
    bytes.unshift(v & 0xff);
    v = Math.floor(v / 256);
  } while (v > 0);
  return Buffer.from(bytes);
}

/**
 * WebM: EBML header, then Segment > Info > {TimecodeScale, Duration}.
 * Duration is expressed in TimecodeScale units, so a length in seconds has to be
 * converted: at the default scale of 1e6 (one unit = 1 ms) a 15 s file stores
 * 15000. Writing 15.0 there would mean fifteen milliseconds.
 */
export function webm({ seconds = 15, scale = 1_000_000, float64 = false, unknownSegment = false, withCluster = false } = {}) {
  const duration = (seconds * 1_000_000_000) / scale;
  const ebml = el([0x1a, 0x45, 0xdf, 0xa3], Buffer.from("B\u0081\u0001DocTypeV\u008Bwebm", "latin1"));
  const dur = Buffer.alloc(float64 ? 8 : 4);
  if (float64) dur.writeDoubleBE(duration);
  else dur.writeFloatBE(duration);
  const info = el(
    [0x15, 0x49, 0xa9, 0x66],
    Buffer.concat([el([0x2a, 0xd7, 0xb1], uintBE(scale)), el([0x44, 0x89], dur)])
  );
  const cluster = withCluster ? el([0x1f, 0x43, 0xb6, 0x75], Buffer.alloc(32)) : Buffer.alloc(0);
  const segPayload = Buffer.concat([info, cluster]);
  // 0x1FFFFFFF is the 4-octet "size unknown, runs to the end of the parent".
  const segHead = Buffer.concat([Buffer.from([0x18, 0x53, 0x80, 0x67]), unknownSegment ? Buffer.from([0x1f, 0xff, 0xff, 0xff]) : sizeVint(segPayload.length)]);
  return Buffer.concat([ebml, segHead, segPayload]);
}

export function wav({ seconds = 3, byteRate = 176400 } = {}) {
  const fmt = Buffer.alloc(16);
  fmt.writeUInt16LE(1, 0); // PCM
  fmt.writeUInt16LE(2, 4); // channels
  fmt.writeUInt32LE(44100, 4 * 0 + 4); // sample rate (offset 4)
  fmt.writeUInt32LE(byteRate, 8);
  fmt.writeUInt16LE(4, 12);
  fmt.writeUInt16LE(16, 14);
  const data = Buffer.alloc(byteRate * seconds);
  const body = Buffer.concat([
    Buffer.from("fmt ", "ascii"),
    (() => {
      const s = Buffer.alloc(4);
      s.writeUInt32LE(16);
      return s;
    })(),
    fmt,
    Buffer.from("data", "ascii"),
    (() => {
      const s = Buffer.alloc(4);
      s.writeUInt32LE(data.length);
      return s;
    })(),
    data,
  ]);
  const riff = Buffer.alloc(12);
  riff.write("RIFF", 0, "ascii");
  riff.writeUInt32LE(4 + body.length, 4);
  riff.write("WAVE", 8, "ascii");
  return Buffer.concat([riff, body]);
}

/** An MP3 frame header for MPEG1 Layer III at the given bitrate/rate index. */
export function mp3FrameHeader(bitrateIndex = 9, rateIndex = 0) {
  return Buffer.from([0xff, 0xfb, (bitrateIndex << 4) | (rateIndex << 2), 0x00]);
}

export function mp3({ totalMs = 30000, bitrateKbps = 128, xing = true, id3 = false } = {}) {
  const parts = [];
  if (id3) {
    const tagBody = Buffer.alloc(64);
    const head = Buffer.alloc(10);
    head.write("ID3", 0, "ascii");
    head[3] = 4;
    head[4] = 0;
    head[5] = 0;
    // syncsafe 28-bit size
    let n = tagBody.length;
    head[9] = n & 0x7f;
    n >>= 7;
    head[8] = n & 0x7f;
    n >>= 7;
    head[7] = n & 0x7f;
    n >>= 7;
    head[6] = n & 0x7f;
    parts.push(head, tagBody);
  }
  const header = mp3FrameHeader();
  parts.push(header);

  const sampleRate = 44100;
  const samplesPerFrame = 1152;
  const frames = Math.round((totalMs * sampleRate) / (samplesPerFrame * 1000));
  if (xing) {
    parts.push(Buffer.alloc(32)); // side information, MPEG1 stereo
    const tag = Buffer.alloc(12);
    tag.write("Xing", 0, "ascii");
    tag.writeUInt32BE(0x01, 4); // the frame-count field is present
    tag.writeUInt32BE(frames, 8);
    parts.push(tag);
    // Pad to a plausible file length; the Xing count is what should be read.
    parts.push(Buffer.alloc(Math.max(0, (frames * samplesPerFrame * bitrateKbps) / (sampleRate * 8) - 48)));
  } else {
    const audioBytes = Math.round((totalMs * bitrateKbps) / 8);
    parts.push(Buffer.alloc(Math.max(0, audioBytes - 4)));
  }
  return Buffer.concat(parts);
}

/**
 * An Ogg page: capture pattern, header, granule, then segment table + data.
 * A segment is at most 255 bytes and a page's data is the concatenation of its
 * segments, so a payload longer than 255 needs several — with a final short one
 * to mark the end. Getting this wrong desynchronises every later page.
 */
export function oggPage(payload, { granule = 0n, first = false, seq = 0, eos = false } = {}) {
  const table = [];
  let left = payload.length;
  while (left >= 255) {
    table.push(255);
    left -= 255;
  }
  table.push(left);
  const head = Buffer.alloc(27);
  head.write("OggS", 0, "ascii");
  head[4] = 0; // stream structure version
  head[5] = (first ? 0x02 : 0x00) | (eos ? 0x04 : 0x00);
  head.writeBigUInt64LE(granule, 6);
  head.writeUInt32LE(0xdeadbeef, 14); // serial
  head.writeUInt32LE(seq, 18);
  head.writeUInt32LE(0, 22); // checksum: not verified by the probe
  head[26] = table.length;
  return Buffer.concat([head, Buffer.from(table), payload]);
}

export function opusOgg({ seconds = 10, preSkip = 312 } = {}) {
  const head = Buffer.alloc(19);
  head.write("OpusHead", 0, "ascii");
  head[8] = 1; // version
  head[9] = 2; // channels
  head.writeUInt16LE(preSkip, 10);
  head.writeUInt32LE(48000, 12);
  head.writeInt16LE(0, 16);
  head[18] = 0;
  const lastGranule = BigInt(seconds * 48000 + preSkip);
  return Buffer.concat([
    oggPage(head, { first: true, seq: 0 }),
    oggPage(Buffer.alloc(960), { granule: 960n, seq: 1 }),
    oggPage(Buffer.alloc(960), { granule: lastGranule, seq: 2, eos: true }),
  ]);
}

export function vorbisOgg({ seconds = 5, sampleRate = 44100 } = {}) {
  const head = Buffer.alloc(30);
  head[0] = 0x01;
  head.write("vorbis", 1, "ascii");
  head.writeUInt32LE(0, 7); // codec version
  head[11] = 2; // channels
  head.writeUInt32LE(sampleRate, 12);
  return Buffer.concat([
    oggPage(head, { first: true, seq: 0 }),
    oggPage(Buffer.alloc(400), { granule: BigInt(seconds * sampleRate), seq: 1, eos: true }),
  ]);
}

