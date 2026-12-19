/**
 * The pulse and the view counter, against a real production server.
 *
 * The two free suites (app-pulse, media-views) pin the shape of the code. This
 * one pins the shape of the *behaviour* on a running `next start` with a real
 * database: a batch shipped by a phone lands in the ledger and comes back out
 * through the courier's keyed door; a clip that has actually been watched
 * counts exactly one view for that viewer today, and the post the clip belongs
 * to wears the number the feed will show.
 *
 * Run against a dev/production server with a database:
 *   npm run test:pulse-live
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";

const BASE = "http://127.0.0.1:3000";
/** The courier's read key, the same one the video-report door already checks. */
const READ_KEY = "cfb4286e7aa95b8aafe2152a86a874241e138c563ddbf2552138902ac1f43b5c";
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
  ).run(`ses_${crypto.randomBytes(9).toString("hex")}`, id, crypto.createHash("sha256").update(token).digest("hex"), "pulse-live", now + 864e5, now);
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  db.close();
  return { id, name, cookie: `kora_session=${token}` };
}

// The same structurally honest MP4 the range suite uploads: an ftyp box the
// upload door accepts, a body, and a moov box at the tail.
const MP4 = Buffer.concat([
  Buffer.from([0x00, 0x00, 0x00, 0x18]), Buffer.from("ftypisom", "ascii"),
  Buffer.from([0x00, 0x00, 0x02, 0x00]), Buffer.from("isommp41", "ascii"),
  crypto.randomBytes(700),
  Buffer.from([0x00, 0x00, 0x00, 0x08]), Buffer.from("moov", "ascii"),
  crypto.randomBytes(200),
]);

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
const owner = await mkUser(`pls_${sfx}`);

// A real clip, uploaded through the real door, and a real post wearing it.
const fd = new FormData();
fd.append("file", new Blob([MP4], { type: "video/mp4" }), "drum.mp4");
fd.append("purpose", "post");
const up = await fetch(`${BASE}/api/media/upload`, { method: "POST", body: fd, headers: { cookie: owner.cookie } });
assert.equal(up.status, 201, "the fixture clip must upload before a view of it can be counted");
const mediaUrl = (await up.json()).asset.url;
const mediaId = mediaUrl.replace(/^\/api\/media\//, "");

const posted = await fetch(`${BASE}/api/posts`, {
  method: "POST",
  headers: { "content-type": "application/json", cookie: owner.cookie },
  body: JSON.stringify({ content: "a drum line, counted", media_url: mediaUrl, media_mime: "video/mp4" }),
});
assert.equal(posted.status, 201, `the fixture post must exist before the feed can wear its count (${posted.status})`);
const postedBody = await posted.json();
const postId = postedBody.post?.id || postedBody.id;
assert.ok(postId, "and the post must come back with its id");

const countView = (cookie, id = mediaId, post = postId) =>
  fetch(`${BASE}/api/media/${id}/view`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: JSON.stringify({ post }),
  });

await check("a batch the app ships lands in the ledger", async () => {
  const marker = `live-${sfx}`;
  const r = await fetch(`${BASE}/api/diagnostics/pulse`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: owner.cookie },
    body: JSON.stringify({
      build: `livetest-${sfx}`,
      events: [
        { k: "boot", d: "shell=web saver=false cores=4", at: Date.now() },
        { k: "tap", d: `composer:send ${marker}`, at: Date.now() },
        { k: "http", d: "POST /api/posts 500 8192ms", at: Date.now() },
      ],
    }),
  });
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.equal(body.ok, true);
  assert.equal(body.kept, 3, "all three events are kept, and the door says how many");
});

await check("the door clips what a runaway client sends, rather than storing it", async () => {
  const many = Array.from({ length: 300 }, (_, i) => ({ k: "tap", d: `x${i}`, at: Date.now() }));
  const r = await fetch(`${BASE}/api/diagnostics/pulse`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: owner.cookie },
    body: JSON.stringify({ events: many }),
  });
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.ok(body.kept <= 240, `kept ${body.kept}; a batch is capped at the ring's own size`);

  const loud = await fetch(`${BASE}/api/diagnostics/pulse`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: owner.cookie },
    body: JSON.stringify({ events: [{ k: "e".repeat(500), d: "y".repeat(5000), at: Date.now() }] }),
  });
  assert.equal(loud.status, 200);
  assert.equal((await loud.json()).kept, 1, "an over-long event is clipped, not refused: the diary keeps the moment, not the megabytes");
});

await check("the diary is closed to everybody but the courier", async () => {
  const noKey = await fetch(`${BASE}/api/diagnostics/pulse`);
  assert.ok(noKey.status === 401 || noKey.status === 403, `without a key the door must refuse, got ${noKey.status}`);
  const wrong = await fetch(`${BASE}/api/diagnostics/pulse?key=not-the-key`);
  assert.equal(wrong.status, 403, "and a wrong key is a 403, not an empty list that looks like peace");
});

await check("the courier's keyed door reads back what the app saw, with the build that saw it", async () => {
  const r = await fetch(`${BASE}/api/diagnostics/pulse?key=${READ_KEY}`);
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.ok(body.build, "the lift names the build serving it");
  // Attribution is per event, not per lift: the first real digest printed the
  // SERVER's build over events from phones running something else.
  const marked = body.events.filter((e) => (e.detail || "").includes(`live-${sfx}`));
  assert.ok(marked.length > 0, "the marked events from this run are readable");
  assert.equal(marked[0].build, `livetest-${sfx}`, `each event carries the build that SAW it, got ${JSON.stringify(marked[0].build)}`);
  assert.ok(Array.isArray(body.events) && body.events.length > 0, "and it carries the events");
  const kinds = new Set(body.events.map((e) => e.kind));
  assert.ok(kinds.has("boot") && kinds.has("tap"), `the shipped kinds must come back, got ${[...kinds].join(",")}`);
  const loud = body.events.find((e) => (e.detail || "").startsWith("yyy"));
  assert.ok(loud, "the over-long detail is still there…");
  assert.ok(loud.detail.length <= 160, `…clipped to ${loud.detail.length}, never the 5000 the client sent`);
  const secret = body.events.find((e) => (e.detail || "").includes(`live-${sfx}`));
  assert.ok(secret, "and the marked tap from this run is readable, which is the whole point of the probe");
  assert.ok(!("user_id" in secret), "the diary strips who did it: kinds and details travel, identities stay in the ledger");
});

await check("two seconds of playback counts one view on the clip and on its post", async () => {
  const r = await countView(owner.cookie);
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.equal(body.counted, true, "the first watch of the day is a view");
  assert.equal(body.views, 1, "and the clip's counter reads one");
});

await check("watching again today counts nothing: the number is people-days, not requests", async () => {
  const again = await countView(owner.cookie);
  assert.equal(again.status, 200);
  const body = await again.json();
  assert.equal(body.counted, false, "a second watch by the same viewer on the same day is not a second view");
  assert.equal(body.views, 1, "and the total did not move — a retry cannot inflate it");

  const db = openTestDb();
  const rows = db.prepare("SELECT COUNT(*) AS c FROM media_views WHERE media_id = ?").get(mediaId);
  db.close();
  assert.equal(Number(rows.c), 1, "exactly one ledger row exists for this viewer's day");
});

await check("a signed-out phone is one viewer too, and counts once", async () => {
  const first = await countView("");
  assert.equal(first.status, 200, "the door does not demand a session: most feed video is watched signed out");
  const body = await first.json();
  assert.equal(body.counted, true, "an anonymous watch is a real watch");
  assert.equal(body.views, 2, "and it moves the clip's total to two people-days");
  const second = await countView("");
  assert.equal((await second.json()).counted, false, "the same anonymous phone cannot watch its way to a thousand");
});

await check("the feed card wears the count, without a new query anywhere", async () => {
  const r = await fetch(`${BASE}/api/posts/${postId}`, { headers: { cookie: owner.cookie } });
  assert.equal(r.status, 200);
  const body = await r.json();
  const post = body.post || body;
  assert.equal(Number(post.video_views), 2, `the post must carry the people-days it was watched, got ${post.video_views}`);
});

await check("a clip nobody uploaded cannot be counted, and a shaped lie cannot be queried", async () => {
  const ghost = await countView(owner.cookie, `med_ghost_${sfx}`);
  assert.equal(ghost.status, 404, "an unknown clip is a 404, never a phantom row");
  const shaped = await fetch(`${BASE}/api/media/${encodeURIComponent("x' OR 1=1 --")}/view`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: owner.cookie },
    body: JSON.stringify({ post: postId }),
  });
  assert.equal(shaped.status, 404, "and an id that is not an id never reaches a query");
});

await check("a phone that claims views in a loop is rate-limited, not believed", async () => {
  const other = await mkUser(`plf_${sfx}`);
  let refused = 0;
  for (let i = 0; i < 34; i++) {
    const r = await countView(other.cookie, `med_spam_${sfx}`);
    if (r.status === 429) refused++;
  }
  assert.ok(refused > 0, "thirty claims an hour per viewer per clip must start refusing, or the counter is a button");
});

await check("the ledger keeps the diary small: a pulse older than 48 hours is pruned by the door itself", async () => {
  const db = openTestDb();
  const old = `pul_old_${sfx}`;
  db.prepare("INSERT INTO pulse_events (id, user_id, kind, detail, ua, at) VALUES (?,?,?,?,?,?)").run(
    old, owner.id, "tap", "ancient", "test", Date.now() - 72 * 3600 * 1000
  );
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  db.close();

  await fetch(`${BASE}/api/diagnostics/pulse`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: owner.cookie },
    body: JSON.stringify({ events: [{ k: "tap", d: "fresh", at: Date.now() }] }),
  });

  const after = openTestDb();
  const gone = after.prepare("SELECT COUNT(*) AS c FROM pulse_events WHERE id = ?").get(old);
  after.close();
  assert.equal(Number(gone.c), 0, "the next ship prunes what aged out — no cron, no janitor, no growing table");
});

console.log(
  failed
    ? `\n${passed}/${passed + failed} pulse-live checks passed\nPULSE LIVE BROKEN`
    : `\n${passed}/${passed + failed} pulse-live checks passed\nPULSE LIVE VERIFIED`
);
process.exit(failed ? 1 : 0);
