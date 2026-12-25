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
 * Since r227 it also pins the door on the server's OWN error ledger: the pulse
 * says what a phone saw (`GET /api/feed 500 7562ms`) and this says what the
 * server thought while it failed — because a report with one side of the
 * conversation missing invites a theory where a sentence should be.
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

const unrelatedResponse = await fetch(`${BASE}/api/posts`, {
  method: "POST",
  headers: { "content-type": "application/json", cookie: owner.cookie },
  body: JSON.stringify({ content: "an unrelated post for the view-association check" }),
});
assert.equal(unrelatedResponse.status, 201);
const unrelatedBody = await unrelatedResponse.json();
const unrelatedPostId = unrelatedBody.post?.id || unrelatedBody.id;
assert.ok(unrelatedPostId);

const countView = (cookie, id = mediaId, post = postId) =>
  fetch(`${BASE}/api/media/${id}/view`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: JSON.stringify({ post }),
  });

/**
 * Everything this run posts is newer than this instant, which is the window the
 * read-back below asks for. Reading with NO `since` used to work on a fresh
 * database and then stopped working: the door defaults to the whole 48-hour
 * retention window and reads OLDEST first, so once the ledger holds more than its
 * 400-event limit, a run's own events are the ones that fall off the end. The
 * suite found that by failing on a database two battery runs had dirtied — the
 * courier never hit it because the courier always passes the marker it read last.
 */
const runStartedAt = Date.now();

await check("a clip cannot be credited to an unrelated post", async () => {
  const forged = await countView(owner.cookie, mediaId, unrelatedPostId);
  assert.equal(forged.status, 404, "a caller-supplied post id is attribution only if it references these bytes");
  const db = openTestDb();
  const asset = db.prepare("SELECT views FROM media_assets WHERE id = ?").get(mediaId);
  const post = db.prepare("SELECT video_views FROM posts WHERE id = ?").get(unrelatedPostId);
  const rows = db.prepare("SELECT COUNT(*) AS c FROM media_views WHERE media_id = ?").get(mediaId);
  db.close();
  assert.equal(Number(asset.views), 0, "the asset counter must not move on a mismatched post");
  assert.equal(Number(post.video_views), 0, "the unrelated post counter must not move");
  assert.equal(Number(rows.c), 0, "a rejected association leaves no ledger row");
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
  const r = await fetch(`${BASE}/api/diagnostics/pulse?key=${READ_KEY}&since=${runStartedAt - 1000}`);
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.ok(body.build, "the lift names the build serving it");
  assert.equal(body.window.truncated, false, "a window this run owns is not the cut one — the cut is proven below, on purpose");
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

await check("a window too wide for one lift is cut, measured, and says so", async () => {
  // The courier reads oldest-first and advances its marker to the newest event it
  // was handed, so a wide window is CARRIED into the next lift rather than lost.
  // That is the right shape for a diary — and it is only honest if the door knows
  // whether it overflowed and the digest says so. "400 events since the last lift"
  // printed over a 900-event window is a report that reads as complete (§28.5).
  //
  // Isolate the window from everything else in the ledger first, INCLUDING this
  // suite's own earlier runs. The door hands back the oldest 400 candidates, so a
  // flood left behind minutes ago — or the boot/tap events the checks above wrote
  // a few seconds before this flood starts — shifts the window by exactly their
  // count, and the assertions then measure the wrong flood: newest returned came
  // back one event short of the 400th because one older candidate sat in front of
  // it. This check passed on a clean ledger and failed on its own residue, twice
  // in a row, worse each time (1440 flood rows deep). A check that can only run
  // once is not a check.
  const iso = openTestDb();
  iso.exec("DELETE FROM pulse_events");
  iso.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  iso.close();
  const base = Date.now();
  for (let batch = 0; batch < 2; batch++) {
    const events = Array.from({ length: 240 }, (_, i) => ({
      k: "tap",
      d: `flood-${sfx} ${batch * 240 + i}`,
      // Strictly increasing and in the past: the door clamps a clock that lies,
      // and 480 equal timestamps would make "oldest first" mean nothing.
      at: base - 480 + batch * 240 + i,
    }));
    const r = await fetch(`${BASE}/api/diagnostics/pulse`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: owner.cookie },
      body: JSON.stringify({ build: `floodtest-${sfx}`, events }),
    });
    assert.equal(r.status, 200, `batch ${batch} was refused: ${r.status}`);
    assert.equal((await r.json()).kept, 240, `batch ${batch} kept fewer than it was given`);
  }

  const r = await fetch(`${BASE}/api/diagnostics/pulse?key=${READ_KEY}&since=${base - 481}`);
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.equal(body.window.limit, 400, "the door names its own limit");
  assert.equal(body.window.returned, 400, "and how much of the window it handed over");
  assert.equal(body.events.length, 400, "which is what came back");
  assert.equal(body.window.truncated, true, "and it says the window overflowed — measured by asking for one more row, not by guessing from the count");
  assert.equal(body.window.order, "asc", "oldest first, so a reader who expected 'the latest' is told otherwise");
  assert.equal(body.events[0].at, base - 480, "the first event of the window is the first one returned");
  assert.equal(body.window.newest_at, base - 81, "and the newest returned is the 400th, which is where the next lift's marker goes");
  const returned = new Set(body.events.map((e) => e.detail));
  assert.ok(!returned.has(`flood-${sfx} 479`), "the tail of the window is NOT in this lift…");
  assert.ok(returned.has(`flood-${sfx} 0`) && returned.has(`flood-${sfx} 399`), "…and the head is, so nothing is skipped: it is carried, not dropped");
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

// ---------------------------------------------------------------------------
// The server's own words. `onRequestError` already wrote every unhandled 500
// into error_events with a stack head; only admin-gated routes could read it,
// so the courier could never see it. These pin the door that changed that.
// ---------------------------------------------------------------------------
await check("the server's error ledger has a keyed door, and the courier's key opens it", async () => {
  const noKey = await fetch(`${BASE}/api/diagnostics/errors`);
  assert.equal(noKey.status, 403, "no key, no ledger");
  const wrong = await fetch(`${BASE}/api/diagnostics/errors?key=not-the-key`);
  assert.equal(wrong.status, 403, "a wrong key is refused exactly like the pulse door refuses it");
  const ok = await fetch(`${BASE}/api/diagnostics/errors?key=${READ_KEY}`);
  assert.equal(ok.status, 200, "the same cleartext key the courier already carries opens this door too");
  const body = await ok.json();
  assert.ok(typeof body.build === "string" && body.build.length > 0, "and the answer says which build is speaking");
  assert.ok(Array.isArray(body.errors), "with the rows the digest will read");
});

await check("a crash the server logged comes back out wearing its path, its stack head and its hit count", async () => {
  const msg = `live test failure ${sfx}: the ledger hung`;
  const report = () =>
    fetch(`${BASE}/api/client-errors`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        message: msg,
        detail: "at GET (/api/feed/route.ts:88:12)\nat handle\nat third frame\nat fourth frame",
        path: "/api/feed?cursor=abc",
        method: "GET",
      }),
    });
  assert.equal((await report()).status, 200, "an unauthenticated crash report is accepted");
  assert.equal((await report()).status, 200, "and so is the same one again");

  const r = await fetch(`${BASE}/api/diagnostics/errors?key=${READ_KEY}&since=${Date.now() - 60_000}`);
  assert.equal(r.status, 200);
  const body = await r.json();
  const row = body.errors.find((e) => String(e.message).includes(sfx));
  assert.ok(row, "the sentence the server wrote about the failure is readable — this is what the diary was missing");
  assert.equal(row.path, "/api/feed", "wearing the path it died on, with the caller's query string stripped");
  assert.equal(row.method, "GET", "and the method, so the digest can match a 500 to its sentence");
  assert.equal(Number(row.hits), 2, "the SAME failure twice is ONE row with hits=2: a wall reads as a wall, not as nine unrelated lines");
  assert.ok(row.stack && row.stack.split("|").length <= 2, "the detail is a stack head — two frames, because the first says where it died");
  assert.ok(!("user_id" in row), "and no identity travels out of the ledger into a public issue");
});

await check("the window is last_seen_at: a group opened long ago but hit inside it is lifted, and never twice", async () => {
  const db = openTestDb();
  const now = Date.now();
  db.prepare(
    `INSERT INTO error_events
       (id, source, message, detail, method, path, user_id, hits, fingerprint, status, last_seen_at, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
  ).run(`err_live_${sfx}`, "server", `old group ${sfx}`, "at GET (/api/stories/route.ts:10:1)", "GET", "/api/stories", "", 7, `fp_${sfx}`, "open", now, now - 20 * 3600 * 1000);
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  db.close();

  const body = await (await fetch(`${BASE}/api/diagnostics/errors?key=${READ_KEY}&since=${now - 3_600_000}`)).json();
  const row = body.errors.find((e) => String(e.message).includes(`old group ${sfx}`));
  assert.ok(row, "a group created twenty hours ago but hit inside this window belongs to this window");
  assert.equal(Number(row.hits), 7, "and its hit count travels, because hits=7 IS the wall the digest must name");

  const later = await (await fetch(`${BASE}/api/diagnostics/errors?key=${READ_KEY}&since=${now + 60_000}`)).json();
  assert.ok(
    !later.errors.some((e) => String(e.message).includes(`old group ${sfx}`)),
    "a window that starts after the last hit lifts nothing — the diary never repeats itself"
  );
});

await check("a window that opens mid-session still says what kind of phone it was", async () => {
  const mark = `shell=apk saver=true cores=8 mark-${sfx}`;
  const bootAt = Date.now();
  const posted = await fetch(`${BASE}/api/diagnostics/pulse`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: owner.cookie },
    body: JSON.stringify({ build: `livetest-${sfx}`, events: [{ k: "boot", d: mark, at: bootAt }] }),
  });
  assert.equal(posted.status, 200, "a boot line is accepted like any other event");

  // Ask for a window that starts AFTER the boot: the events slice cannot contain
  // it, which is exactly the shape of a lift that opens mid-session.
  const body = await (await fetch(`${BASE}/api/diagnostics/pulse?key=${READ_KEY}&since=${bootAt + 1000}`)).json();
  assert.ok(!body.events.some((e) => String(e.detail).includes(mark)), "the window's own events do not reach back before it opened");
  const known = (body.sessions || []).find((e) => String(e.detail).includes(mark));
  assert.ok(known, "but the door hands back the last known boot line, so the digest can still say whether this was a data-saver phone");
  assert.equal(known.build, `livetest-${sfx}`, "wearing the build that saw it");
  assert.ok(Array.isArray(body.sessions) && body.sessions.length <= 6, "and it is a bounded list, not the whole ledger");
});

console.log(
  failed
    ? `\n${passed}/${passed + failed} pulse-live checks passed\nPULSE LIVE BROKEN`
    : `\n${passed}/${passed + failed} pulse-live checks passed\nPULSE LIVE VERIFIED`
);
process.exit(failed ? 1 : 0);
