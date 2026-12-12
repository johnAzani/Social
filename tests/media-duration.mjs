/**
 * Duration-probe suite.
 *
 * Every fixture here is a container built byte by byte, so a parser cannot pass
 * by luck: the duration is written into a real mvhd / EBML Info / RIFF data /
 * Xing header / Ogg granule and the probe has to find it. ffprobe is not
 * available in this environment, and building the headers by hand is the
 * stronger test anyway — it pins the exact offsets the code claims to read.
 *
 * Run: npm run test:duration
 */
import {
  probeDurationMs,
  probeMp4TailMs,
  sniffFamily,
  familyForMime,
  formatDuration,
  durationSeconds,
} from "../src/lib/media-duration.ts";

let passed = 0;
let failed = 0;

function check(label, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  ok    ${label}`);
  } catch (err) {
    failed += 1;
    console.log(`  FAIL  ${label}\n        ${err.message}`);
  }
}

import {
  box,
  el,
  ftyp,
  mdhd,
  mp3,
  mvhd,
  oggPage,
  opusOgg,
  sizeVint,
  uintBE,
  vorbisOgg,
  wav,
  webm,
} from "./lib/media-fixtures.mjs";

const eq = (actual, expected, what = "value") => {
  if (actual !== expected) throw new Error(`${what}: expected ${expected}, got ${actual}`);
};
const near = (actual, expected, tolerance, what = "value") => {
  if (actual === null || Math.abs(actual - expected) > tolerance) {
    throw new Error(`${what}: expected ~${expected} (±${tolerance}), got ${actual}`);
  }
};

/* ── MP4 ──────────────────────────────────────────────────────────────────── */

console.log("\nMP4 / MOV");

check("a 30.5s mvhd at timescale 1000 reads as 30500ms", () => {
  const f = Buffer.concat([
    ftyp(),
    box("moov", box("mvhd", mvhd(1000, 30500))),
    box("mdat", Buffer.alloc(2048)),
  ]);
  eq(sniffFamily(f), "mp4", "sniffed family");
  eq(probeDurationMs(f, "video/mp4"), 30500, "duration");
});

check("a 90000-timescale mvhd (the common case) converts correctly", () => {
  const f = Buffer.concat([ftyp(), box("moov", box("mvhd", mvhd(90000, 1350000))) ]); // 15s
  eq(probeDurationMs(f, "video/mp4"), 15000, "duration");
});

check("a version-1 mvhd with 64-bit fields is read", () => {
  const f = Buffer.concat([ftyp(), box("moov", box("mvhd", mvhd(600, 12000, 1)))]); // 20s
  eq(probeDurationMs(f, "video/mp4"), 20000, "duration");
});

check("moov after mdat (a non-faststart file) is still found", () => {
  const f = Buffer.concat([
    ftyp(),
    box("mdat", Buffer.alloc(4096)),
    box("moov", box("mvhd", mvhd(1000, 8250))),
  ]);
  eq(probeDurationMs(f, "video/mp4"), 8250, "duration");
});

check("a 64-bit largesize mdat is stepped over", () => {
  const f = Buffer.concat([
    ftyp(),
    box("mdat", Buffer.alloc(64), { large: true }),
    box("moov", box("mvhd", mvhd(1000, 5000))),
  ]);
  eq(probeDurationMs(f, "video/mp4"), 5000, "duration");
});

check("a fragmented file with mvhd.duration = 0 falls back to the track mdhd", () => {
  const trak = box("trak", box("mdia", box("mdhd", mdhd(48000, 576000)))); // 12s
  const f = Buffer.concat([ftyp(), box("moov", Buffer.concat([box("mvhd", mvhd(1000, 0)), trak])), box("moof", Buffer.alloc(32))]);
  eq(probeDurationMs(f, "video/mp4"), 12000, "duration");
});

check("the longest track wins when mvhd is zero", () => {
  const t1 = box("trak", box("mdia", box("mdhd", mdhd(48000, 48000)))); // 1s
  const t2 = box("trak", box("mdia", box("mdhd", mdhd(44100, 441000)))); // 10s
  const f = Buffer.concat([ftyp(), box("moov", Buffer.concat([box("mvhd", mvhd(1000, 0)), t1, t2]))]);
  eq(probeDurationMs(f, "video/mp4"), 10000, "duration");
});

check("an mp4 with no duration anywhere returns null rather than guessing", () => {
  const f = Buffer.concat([ftyp(), box("moov", box("mvhd", mvhd(1000, 0))), box("mdat", Buffer.alloc(128))]);
  eq(probeDurationMs(f, "video/mp4"), null, "duration");
});

check("a tail fetched from a non-faststart file is measured by scanning for moov", () => {
  // mdat first, moov last: the way a file looks before it is optimised for the
  // web. Only the final 256 bytes are "fetched", as a ranged request would.
  const f = Buffer.concat([
    ftyp(),
    box("mdat", Buffer.alloc(60000)),
    box("moov", box("mvhd", mvhd(1000, 27250))),
  ]);
  const tail = f.subarray(f.length - 256);
  eq(probeDurationMs(tail, "video/mp4"), null, "a bare tail cannot be walked from offset 0");
  eq(probeMp4TailMs(tail), 27250, "duration from the tail");
});

check("the tail probe also works on a whole file", () => {
  const f = Buffer.concat([ftyp(), box("moov", box("mvhd", mvhd(600, 6000))), box("mdat", Buffer.alloc(64))]);
  eq(probeMp4TailMs(f), 10000, "duration");
});

check("a tail with no moov in it returns null", () => {
  eq(probeMp4TailMs(Buffer.alloc(512, 0x33)), null, "duration");
  eq(probeMp4TailMs(Buffer.alloc(8)), null, "too short");
});

check("a truncated moov returns null instead of reading past the buffer", () => {
  const f = Buffer.concat([ftyp(), box("moov", Buffer.alloc(4))]).subarray(0, 40);
  eq(probeDurationMs(f, "video/mp4"), null, "duration");
});

/* ── WebM / Matroska ─────────────────────────────────────────────────────── */

console.log("\nWebM / Matroska");

check("a 15s WebM with the default 1e6 timecode scale", () => {
  const f = webm({ seconds: 15 });
  eq(sniffFamily(f), "webm", "sniffed family");
  eq(probeDurationMs(f, "video/webm"), 15000, "duration");
});

check("a fractional duration rounds to whole milliseconds", () => {
  eq(probeDurationMs(webm({ seconds: 7.5325 }), "video/webm"), 7533, "duration");
});

check("a 64-bit float Duration element is read", () => {
  eq(probeDurationMs(webm({ seconds: 45.25, float64: true }), "video/webm"), 45250, "duration");
});

check("a non-default timecode scale is applied", () => {
  // scale 1e9 → one unit is a second, so the same 3 s file stores Duration 3
  eq(probeDurationMs(webm({ seconds: 3, scale: 1_000_000_000, float64: true }), "audio/webm"), 3000, "duration");
});

check("audio/webm is parsed the same way as video/webm", () => {
  near(probeDurationMs(webm({ seconds: 22.4 }), "audio/webm"), 22400, 1, "duration");
});

check("an unknown-size Segment still yields the Info duration", () => {
  eq(probeDurationMs(webm({ seconds: 9, unknownSegment: true }), "video/webm"), 9000, "duration");
});

check("a WebM with no Duration element returns null", () => {
  const ebml = el([0x1a, 0x45, 0xdf, 0xa3], Buffer.alloc(8));
  const info = el([0x15, 0x49, 0xa9, 0x66], el([0x2a, 0xd7, 0xb1], uintBE(1_000_000)));
  const seg = Buffer.concat([info, el([0x1f, 0x43, 0xb6, 0x75], Buffer.alloc(16))]);
  const f = Buffer.concat([ebml, Buffer.from([0x18, 0x53, 0x80, 0x67]), sizeVint(seg.length), seg]);
  eq(probeDurationMs(f, "video/webm"), null, "duration");
});

/* ── WAV ─────────────────────────────────────────────────────────────────── */

console.log("\nWAV");

check("a 3s WAV is exact from data-size / byte-rate", () => {
  const f = wav({ seconds: 3 });
  eq(sniffFamily(f), "wav", "sniffed family");
  eq(probeDurationMs(f, "audio/wav"), 3000, "duration");
});

check("a 30s mono WAV at a different byte rate", () => {
  eq(probeDurationMs(wav({ seconds: 30, byteRate: 22050 }), "audio/wav"), 30000, "duration");
});

/* ── MP3 ─────────────────────────────────────────────────────────────────── */

console.log("\nMP3");

check("a Xing frame count gives the exact duration", () => {
  const f = mp3({ totalMs: 30000, xing: true });
  eq(sniffFamily(f), "mp3", "sniffed family");
  near(probeDurationMs(f, "audio/mpeg"), 30000, 40, "duration");
});

check("a 15s spot is measured from its Xing header", () => {
  near(probeDurationMs(mp3({ totalMs: 15000 }), "audio/mpeg"), 15000, 40, "duration");
});

check("a headerless CBR file is estimated from its first frame's bitrate", () => {
  const f = mp3({ totalMs: 20000, bitrateKbps: 128, xing: false });
  near(probeDurationMs(f, "audio/mpeg"), 20000, 120, "duration");
});

check("an ID3v2 tag is skipped before the frame search", () => {
  const f = mp3({ totalMs: 12000, id3: true });
  near(probeDurationMs(f, "audio/mpeg"), 12000, 60, "duration");
});

check("a file with no valid frame returns null", () => {
  eq(probeDurationMs(Buffer.concat([Buffer.from("ID3"), Buffer.alloc(200, 0x41)]), "audio/mpeg"), null, "duration");
});

/* ── Ogg ─────────────────────────────────────────────────────────────────── */

console.log("\nOgg (Opus / Vorbis)");

check("an Opus stream is measured from the last granule minus pre-skip", () => {
  const f = opusOgg({ seconds: 10 });
  eq(sniffFamily(f), "ogg", "sniffed family");
  eq(probeDurationMs(f, "audio/ogg"), 10000, "duration");
});

check("a 30s Opus spot", () => {
  eq(probeDurationMs(opusOgg({ seconds: 30, preSkip: 0 }), "audio/ogg"), 30000, "duration");
});

check("a Vorbis stream uses its own sample rate", () => {
  eq(probeDurationMs(vorbisOgg({ seconds: 5, sampleRate: 44100 }), "audio/ogg"), 5000, "duration");
});

check("a Vorbis stream at 22050 Hz", () => {
  eq(probeDurationMs(vorbisOgg({ seconds: 8, sampleRate: 22050 }), "audio/ogg"), 8000, "duration");
});

/* ── partial reads must never under-report ─────────────────────────────────
 * A remote creative is measured from a ranged fetch, so the probe can be handed
 * a slice of a much larger file. Under-reporting is the one error a duration cap
 * cannot make: it is what would let a two-minute video pass as a 30-second one.
 */

console.log("\nPartial reads");

check("a CBR MP3 slice is estimated from the whole file, not the bytes in hand", () => {
  const full = mp3({ totalMs: 60000, bitrateKbps: 128, xing: false });
  const slice = full.subarray(0, 256 * 1024);
  near(probeDurationMs(slice, "audio/mpeg", { totalBytes: full.length }), 60000, 200, "with totalBytes");
  // The same slice measured on its own reports the slice: this is the mistake
  // the totalBytes option exists to prevent.
  const naive = probeDurationMs(slice, "audio/mpeg");
  if (naive === null || naive >= 59000) throw new Error(`expected the naive read to under-report, got ${naive}`);
});

check("a Xing MP3 is exact even when only the head was fetched", () => {
  const full = mp3({ totalMs: 45000, xing: true });
  near(probeDurationMs(full.subarray(0, 4096), "audio/mpeg", { totalBytes: full.length }), 45000, 60, "duration");
});

check("a WAV sliced before its samples still reports its true length", () => {
  const full = wav({ seconds: 12 });
  eq(probeDurationMs(full.subarray(0, 100), "audio/wav"), 12000, "duration from the declared data size");
});

check("a truncated Ogg stream is unknown, not short", () => {
  const full = opusOgg({ seconds: 30 });
  // Cut mid-page: the first page is complete, the second is not.
  eq(probeDurationMs(full.subarray(0, 60), "audio/ogg"), null, "truncated stream");
});

check("an Ogg stream ending on an end-of-stream page is complete", () => {
  eq(probeDurationMs(opusOgg({ seconds: 10 }), "audio/ogg"), 10000, "duration");
});

check("a sliced MP4 whose moov is beyond the slice is unknown, not zero", () => {
  const f = Buffer.concat([ftyp(), box("mdat", Buffer.alloc(60000)), box("moov", box("mvhd", mvhd(1000, 45000)))]);
  eq(probeDurationMs(f.subarray(0, 256), "video/mp4"), null, "duration");
});

/* ── not media, and honest unknowns ──────────────────────────────────────── */

console.log("\nNon-media and unknowns");

check("a PNG has no duration", () => {
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);
  eq(sniffFamily(png), null, "sniffed family");
  eq(probeDurationMs(png, "image/png"), null, "duration");
});

check("random bytes are not mistaken for media", () => {
  eq(probeDurationMs(Buffer.from("the quick brown fox jumps over the lazy dog"), ""), null, "duration");
});

check("an empty buffer returns null instead of throwing", () => {
  eq(probeDurationMs(new Uint8Array(0), "video/mp4"), null, "duration");
  eq(probeDurationMs(Buffer.alloc(4), "video/mp4"), null, "duration");
});

check("the sniff beats a lying MIME type", () => {
  // Declared as audio/mpeg, actually a 15s WebM: the bytes decide.
  eq(probeDurationMs(webm({ seconds: 15 }), "audio/mpeg"), 15000, "duration");
});

check("a MIME hint rescues a header the sniffer cannot place", () => {
  eq(familyForMime("video/quicktime"), "mp4", "quicktime");
  eq(familyForMime("audio/x-m4a"), "mp4", "m4a");
  eq(familyForMime("AUDIO/OGG; codecs=opus"), "ogg", "ogg with parameters");
  eq(familyForMime("image/avif"), null, "avif");
});

/* ── presentation helpers ────────────────────────────────────────────────── */

console.log("\nFormatting");

check("durations render as m:ss", () => {
  eq(formatDuration(0), "0:00", "zero");
  eq(formatDuration(5000), "0:05", "five seconds");
  eq(formatDuration(65000), "1:05", "sixty-five seconds");
  eq(formatDuration(null), "—", "unknown");
});

check("seconds round up, so 30.4s is over a 30s cap", () => {
  eq(durationSeconds(30400), 31, "ceil");
  eq(durationSeconds(30000), 30, "exact");
  eq(durationSeconds(null), null, "unknown");
});

console.log(`\n${passed}/${passed + failed} duration-probe checks passed`);
if (failed > 0) {
  console.log(`${failed} FAILED`);
  process.exit(1);
}
console.log("\nDURATION PROBING VERIFIED");
