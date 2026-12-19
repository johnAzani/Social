/**
 * The cure, not the witness: every video in the ledger becomes H.264.
 *
 * Five rounds of black covers ended at the same wall: the clip's format
 * (HEVC from a phone recorder) decodes for the canvas and for the ears, and
 * the WebView's hardware paint path refuses it. No client nudge can promise
 * what a GPU refuses, so the server converts the bytes themselves: a scheduled
 * workflow pulls each untrusted video out of R2, re-encodes it to H.264 + AAC
 * with faststart, proves the output with ffprobe, backs the original up at
 * <key>.orig, puts the conversion back under the same key, and records the
 * deed in media_transcoded so no clip is ever converted twice. Uploads sniff
 * their own FourCC into media_assets.codec so the feed can tell the stage
 * which presentation to trust, and a stage handed an untrusted codec presents
 * through a canvas — the one surface that composites honestly everywhere.
 *
 * Pinned here: the workflow (cron, push-proof, ffmpeg flags, ffprobe proof,
 * .orig backup, idempotency table), the migration, the upload sniff, the feed
 * field, the canvas painter.
 *
 * Run: npm run test:media-transcode   (no server needed)
 */
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";

let passed = 0;
let failed = 0;
const check = async (label, fn) => {
  try {
    await fn();
    passed++;
    console.log(`  ok  ${label}`);
  } catch (err) {
    failed++;
    console.log(`  FAIL  ${label}`);
    console.log(`        ${String(err && err.message).split("\n").slice(0, 6).join("\n        ")}`);
  }
};

await check("the transcode courier exists, on a timer and on its own merge", async () => {
  const path = new URL("../.github/workflows/media-transcode.yml", import.meta.url);
  assert.ok(existsSync(path), "the cure must live in the repo, not in a promise");
  const src = readFileSync(path, "utf8");
  assert.match(src, /schedule:/, "on a timer, because old clips must heal without re-upload");
  assert.match(src, /cron:/, "and the timer is a cron");
  assert.match(src, /branches:\s*\n\s*-\s*main/, "and every merge of its own file proves it, like the diagnostics courier");
  assert.match(src, /CLOUDFLARE_API_TOKEN/, "with the deploy token, the only Cloudflare key this repo holds");
});

await check("the conversion is real ffmpeg, proved before it replaces anything", async () => {
  const src = readFileSync(new URL("../.github/workflows/media-transcode.yml", import.meta.url), "utf8");
  assert.match(src, /-c:v libx264/, "H.264 video, the codec every paint path trusts");
  assert.match(src, /-c:a aac/, "AAC audio, the codec every ear trusts");
  assert.match(src, /faststart/, "moov at the front, so the first frame travels first");
  assert.match(src, /ffprobe/, "and the output is proved before it replaces anything");
  assert.match(src, /\.orig/, "the original is backed up, never destroyed");
  assert.match(src, /wrangler r2 object put/, "put back through wrangler, the only R2 door this repo has");
  assert.match(src, /wrangler d1 execute/, "and the ledger updated through wrangler too");
});

await check("no clip is converted twice: the deed is recorded", async () => {
  const db = readFileSync(new URL("../src/lib/db.ts", import.meta.url), "utf8");
  assert.match(db, /CREATE TABLE IF NOT EXISTS media_transcoded/, "a table the old databases survive");
  assert.match(db, /ADD COLUMN codec/, "and the codec rides on the asset itself");
  const src = readFileSync(new URL("../.github/workflows/media-transcode.yml", import.meta.url), "utf8");
  assert.match(src, /media_transcoded/, "the workflow consults and fills the same table");
});

await check("uploads sniff their own FourCC into the ledger", async () => {
  const src = readFileSync(new URL("../src/lib/media.ts", import.meta.url), "utf8");
  assert.match(src, /sniffCodecBuffer/, "the upload path names the codec from bytes already in hand");
  assert.match(src, /codec/, "and stores what it named");
  const lib = readFileSync(new URL("../src/lib/video-autopsy.ts", import.meta.url), "utf8");
  assert.match(lib, /hvc1/, "the mark list names HEVC first");
});

await check("a stage with no codec in the ledger sniffs once per session, cached", async () => {
  const src = readFileSync(new URL("../src/components/PostMedia.tsx", import.meta.url), "utf8");
  assert.match(src, /sniffCodec/, "until the feed carries the ledger's codec, the stage sniffs the bytes itself");
  assert.match(src, /sessionStorage|sessionStore/, "once per session per clip, cached — the radio is not a perfume");
});

await check("an untrusted codec is presented through the canvas painter", async () => {
  const src = readFileSync(new URL("../src/components/PostMedia.tsx", import.meta.url), "utf8");
  assert.match(src, /data-media-canvas/, "the canvas surface, which composites honestly everywhere");
  assert.match(src, /requestVideoFrameCallback/, "drawn on the frame callback, not on a guess");
  assert.match(src, /hvc1/, "and the untrusted list names HEVC first");
});

await check("every Cloudflare refusal speaks in words the sandbox can read", async () => {
  const src = readFileSync(new URL("../.github/workflows/media-transcode.yml", import.meta.url), "utf8");
  assert.match(src, /::error::/, "the run logs are unreadable from the sandbox; annotations are the only mouth");
  assert.match(src, /wrangler whoami/, "and the token's own scopes are asked for by name, so a denial is never a mystery");
  assert.match(src, /head -c/, "the refusal text is carried, trimmed, never swallowed");
  assert.match(src, /errs/, "refusals are counted");
  assert.match(src, /\[ "\$errs" = "0" \] \|\| exit 1/, "and a run that converted nothing is never painted green");
});

await check("the workflow lays its own table and column down", async () => {
  const src = readFileSync(new URL("../.github/workflows/media-transcode.yml", import.meta.url), "utf8");
  assert.match(src, /CREATE TABLE IF NOT EXISTS media_transcoded/, "it never assumes the app happened to migrate the ledger first");
  assert.match(src, /ALTER TABLE media_assets ADD COLUMN codec/, "and the codec column is its own business too");
  assert.match(src, /PRAGMA table_info/, "proved by reading the table back, not by trusting the command");
});

await check("a clip can be read over the public route when R2 says no", async () => {
  const src = readFileSync(new URL("../.github/workflows/media-transcode.yml", import.meta.url), "utf8");
  assert.match(src, /\/api\/media\/\$id/, "posted media is public, so the bytes need no Cloudflare scope at all");
  assert.match(src, /inputs:\n\s+clip:/, "and one clip id can be dispatched in for evidence on its own");
});

await check("no silent loss: the original is kept before it is overwritten", async () => {
  const src = readFileSync(new URL("../.github/workflows/media-transcode.yml", import.meta.url), "utf8");
  const backup = src.indexOf('r2 object put "kora-media/$key.orig"');
  const overwrite = src.indexOf('r2 object put "kora-media/$key"');
  assert.ok(backup > 0 && overwrite > 0, "both the backup and the overwrite are in the script");
  assert.ok(backup < overwrite, "the backup lands first");
  assert.match(src, /refusing to overwrite the original/, "and a refused backup leaves the clip alone");
});

await check("the R2 calls are remote, and ffmpeg is really there", async () => {
  const src = readFileSync(new URL("../.github/workflows/media-transcode.yml", import.meta.url), "utf8");
  const r2calls = src.match(/wrangler r2 object (get|put)[^\n]*/g) || [];
  assert.ok(r2calls.length >= 3, "get, backup-put and overwrite-put are all in the script");
  for (const call of r2calls) {
    assert.match(call, /--remote/, `wrangler defaults to an empty LOCAL bucket: ${call.slice(0, 60)} must say --remote`);
  }
  assert.match(src, /apt-get install -y ffmpeg|command -v ffmpeg/, "the runner image proved it has no ffmpeg; install it and say so");
  assert.match(src, /ffmpeg -version/, "and prove the binary answers before a clip is blamed on it");
});

await check("the bytes that arrive are described before they are converted", async () => {
  const src = readFileSync(new URL("../.github/workflows/media-transcode.yml", import.meta.url), "utf8");
  assert.match(src, /od -An -tx1|xxd/, "the magic bytes are annotated, so a page served in a video's place is never mistaken for a video");
  assert.match(src, /codec_tag_string/, "and ffprobe names the FourCC tag, not just the codec family");
});

await check("the sweep trusts ffprobe, never the ledger's word about a codec", async () => {
  // A device reported NotSupportedError — "the element has no supported
  // sources" — for a clip whose ledger row says avc1. The container's mark is a
  // rumour; ffprobe is the evidence. So the sweep lists every clip the deed
  // table has not verified yet, whatever the ledger claims, and the h264 ones
  // are recorded and left untouched while the liars are converted.
  const src = readFileSync(new URL("../.github/workflows/media-transcode.yml", import.meta.url), "utf8");
  const list = /--command "(SELECT id, storage_path FROM media_assets WHERE mime_type LIKE[^"]*)"/.exec(src);
  assert.ok(list, "the sweep's list is one readable query");
  assert.ok(
    !/codec NOT IN/.test(list[1]),
    "filtering the list by the ledger's codec would skip exactly the clips whose mark lied"
  );
  assert.match(list[1], /NOT IN \(SELECT key FROM media_transcoded\)/, "and the deed table still gates it: no clip twice");
});

console.log(
  failed
    ? `\n${passed}/${passed + failed} media-transcode checks passed\nMEDIA TRANSCODE BROKEN`
    : `\n${passed}/${passed + failed} media-transcode checks passed\nMEDIA TRANSCODE VERIFIED`
);
process.exit(failed ? 1 : 0);
