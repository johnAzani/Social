/**
 * "The video is not playing."
 *
 * A phone, a feed card twenty seconds old, still wearing its blur placeholder —
 * the layer that only shows until the video element reports metadata — and a
 * tap that had nothing to play. The composer preview of the same clip played
 * fine, because it feeds on local bytes. The feed element feeds on
 * /api/media/<id>, and that route answered EVERY request, ranged or not, with
 * 200 and the whole body: no Accept-Ranges, no 206, no Content-Range.
 *
 * Photos never notice. Video players do: a media pipeline asks for the byte
 * ranges that hold the MP4's metadata atom (often at the TAIL of a phone
 * recording), and a server that cannot speak Range leaves it waiting for a
 * full sequential download it may never finish on a radio — or refuses to
 * start at all. Every video on every network has been one range request away
 * from playable.
 *
 * So the route now speaks Range properly: Accept-Ranges on every answer, 206
 * with exact Content-Range and byte-exact slices for satisfiable ranges (head,
 * tail, open-ended), 416 with `bytes *\/size` for impossible ones, and a ranged
 * answer allocates only the slice it serves. Content-Length is deliberately
 * NOT pinned: an HTTP/1.1 dev server may transfer-chunk a route response,
 * where the header is illegal and dropped — Content-Range and the bytes are
 * the contract, the transfer encoding is the runtime's business. Conditional
 * requests and the visibility gates are untouched: access is decided before
 * any body, ranged or not, leaves.
 *
 * Run against a dev/production server with a database:
 *   npm run test:media-range
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";

const BASE = "http://127.0.0.1:3000";
const sfx = Date.now().toString(36).slice(-6);
const { openTestDb } = await import("./lib/testdb.mjs");

async function mkUser(name) {
  const now = Date.now(), id = `usr_${crypto.randomBytes(9).toString("hex")}`;
  const db = openTestDb();
  const salt = crypto.randomBytes(16).toString("hex");
  db.prepare(
    `INSERT INTO users (id, username, email, password_hash, display_name, role, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?)`
  ).run(id, name, `${name}@kora.social`, `${salt}:${crypto.scryptSync("x", salt, 64).toString("hex")}`, name, "user", now, now);
  const token = crypto.randomBytes(32).toString("hex");
  db.prepare(
    `INSERT INTO sessions (id, user_id, token_hash, user_agent, expires_at, created_at) VALUES (?,?,?,?,?,?)`
  ).run(`ses_${crypto.randomBytes(9).toString("hex")}`, id, crypto.createHash("sha256").update(token).digest("hex"), "t", now + 864e5, now);
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  db.close();
  return { id, name, cookie: `kora_session=${token}` };
}

// A structurally honest MP4: an ftyp box (the magic the upload door checks at
// offset 4), a body, and a moov box at the TAIL — exactly the shape a phone
// recording has when it was never faststart-optimised, and exactly the shape
// that cannot play without Range support.
const MP4 = Buffer.concat([
  Buffer.from([0x00, 0x00, 0x00, 0x18]), Buffer.from("ftypisom", "ascii"),
  Buffer.from([0x00, 0x00, 0x02, 0x00]), Buffer.from("isommp41", "ascii"),
  crypto.randomBytes(700),
  Buffer.from([0x00, 0x00, 0x00, 0x08]), Buffer.from("moov", "ascii"),
  crypto.randomBytes(200),
]);
const SIZE = MP4.length;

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

await fetch(`${BASE}/api/health`);
const owner = await mkUser(`rng_${sfx}`);
const fd = new FormData();
fd.append("file", new Blob([MP4], { type: "video/mp4" }), "drum.mp4");
fd.append("purpose", "post");
const up = await fetch(`${BASE}/api/media/upload`, {
  method: "POST",
  body: fd,
  headers: { cookie: owner.cookie },
});
assert.equal(up.status, 201, "the fixture clip must upload before ranges can be asked of it");
const url = (await up.json()).asset.url;

await check("a full GET declares it can speak ranges, and serves the true length", async () => {
  const r = await fetch(`${BASE}${url}`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("accept-ranges"), "bytes", "without Accept-Ranges a player never even asks for the metadata atom");
  // The byte count is asserted on the body, not on Content-Length: an HTTP/1.1
  // dev server may transfer-chunk a route response, where Content-Length is
  // illegal and dropped. Content-Range and the bytes themselves are the
  // contract; the transfer encoding is the runtime's business.
  const body = Buffer.from(await r.arrayBuffer());
  assert.equal(body.length, SIZE, "and the length must be the file's, or every progress bar lies");
});

await check("the head range arrives as 206 with exactly the asked-for bytes", async () => {
  const r = await fetch(`${BASE}${url}`, { headers: { range: "bytes=0-99" } });
  assert.equal(r.status, 206, "a satisfiable range is a 206, never a 200 with the whole file");
  assert.equal(
    r.headers.get("content-range"),
    `bytes 0-99/${SIZE}`,
    "Content-Range carries both the slice and the total: it is the header a player trusts"
  );
  const body = Buffer.from(await r.arrayBuffer());
  assert.equal(body.length, 100);
  assert.ok(MP4.subarray(0, 100).equals(body), "the slice must be the file's own bytes, in order");
});

await check("the TAIL range — where a phone recording keeps its metadata — arrives as 206", async () => {
  const from = SIZE - 64;
  const r = await fetch(`${BASE}${url}`, { headers: { range: `bytes=${from}-` } });
  assert.equal(r.status, 206, "this is the request the WebView made and the route never understood");
  assert.equal(r.headers.get("content-range"), `bytes ${from}-${SIZE - 1}/${SIZE}`);
  const body = Buffer.from(await r.arrayBuffer());
  assert.ok(MP4.subarray(from).equals(body), "the tail slice is the moov atom's home: it must be exact");
});

await check("an open-ended range from the middle streams to the end", async () => {
  const r = await fetch(`${BASE}${url}`, { headers: { range: "bytes=100-" } });
  assert.equal(r.status, 206);
  assert.equal(r.headers.get("content-range"), `bytes 100-${SIZE - 1}/${SIZE}`);
  const body = Buffer.from(await r.arrayBuffer());
  assert.equal(body.length, SIZE - 100, "open-ended means to the end, byte for byte");
});

await check("an impossible range is refused the way the spec says, not ignored", async () => {
  const r = await fetch(`${BASE}${url}`, { headers: { range: `bytes=${SIZE + 1000}-` } });
  assert.equal(r.status, 416, "silently serving the whole file for a nonsense range teaches players to distrust the server");
  assert.equal(r.headers.get("content-range"), `bytes */${SIZE}`);
});

await check("conditional requests still short-circuit before any body, ranged or not", async () => {
  const first = await fetch(`${BASE}${url}`);
  const etag = first.headers.get("etag");
  await first.arrayBuffer();
  const r = await fetch(`${BASE}${url}`, { headers: { "if-none-match": etag || "", range: "bytes=0-99" } });
  assert.equal(r.status, 304, "a cache hit is a cache hit: the radio pays nothing twice");
});

console.log(
  failed
    ? `\n${passed}/${passed + failed} media-range checks passed\nMEDIA RANGE BROKEN`
    : `\n${passed}/${passed + failed} media-range checks passed\nMEDIA RANGE VERIFIED`
);
process.exit(failed ? 1 : 0);
