/**
 * The pulse: a probe in every part of the app, down to the thin details.
 *
 * "Add probe on every part of the app to the thinnest details so that you
 * literally live in the app and see every single thing that is happening."
 *
 * Five rounds of black video were cured by confessions the device wrote about
 * ONE surface — the media stage. Everything else in the app was dark: a tap
 * that went nowhere, a feed request that 500'd, a payment that never
 * initialised, a service worker that served a stale shell. This suite pins the
 * app-wide version of the same discipline:
 *
 *   - a ring buffer that never grows without bound and never loses a batch the
 *     ledger refused (no silent loss, the standing law);
 *   - generic capture installed ONCE: every tap, every window error and
 *     unhandled rejection, visibility/online lifecycle, service-worker
 *     messages, and a fetch wrapper that only observes;
 *   - details that are paths, statuses and labels — never a body, never a
 *     token, never a query string;
 *   - named results at the moments money and memory change hands;
 *   - a ledger with a 48-hour retention and a keyed courier door;
 *   - a courier job that lifts a digest into an issue this sandbox can read,
 *     because a probe nobody can read is a probe that does not exist.
 *
 * Run: npm run test:app-pulse   (no server needed)
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";

register("./lib/tsx-loader.mjs", import.meta.url);

const { createDom } = await import("./lib/dom.mjs");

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

const dom = await createDom();
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.navigator = dom.window.navigator;
globalThis.location = dom.window.location;
globalThis.sessionStorage = dom.window.sessionStorage;

const { pulse, pulseShip, pulseRing, installPulse, installFetchProbe } = await import("../src/lib/pulse.ts");

const ships = () => dom.calls.filter((c) => String(c.url).includes("/api/diagnostics/pulse") && c.init?.method === "POST");
const lastShip = () => {
  const s = ships();
  if (!s.length) return null;
  return JSON.parse(s[s.length - 1].init.body);
};
/** Drain the ring so each check starts from silence. */
const drain = async () => {
  dom.stubFetch(async () => ({ ok: true, status: 200, body: { ok: true, kept: 1 } }));
  while (pulseRing().length) await pulseShip();
  dom.calls.length = 0;
};

await check("the bus ships on its own once a batch is full — no tap, no UI, no button", async () => {
  await drain();
  for (let i = 0; i < 40; i++) pulse("tap", `thing-${i}`);
  await new Promise((r) => setTimeout(r, 10));
  const s = ships();
  assert.equal(s.length, 1, "forty events must leave as ONE request, not forty: a metered radio is not a telemetry budget");
  const body = lastShip();
  assert.equal(body.events.length, 40);
  assert.ok(typeof body.build === "string" && body.build.length > 0, `the batch carries the build that saw it, got ${JSON.stringify(body.build)}`);
  assert.equal(body.events[0].k, "tap");
  assert.equal(body.events[0].d, "thing-0");
  assert.ok(Number(body.events[0].at) > 0, "every event carries the moment it happened, or the diary has no order");
  assert.equal(pulseRing().length, 0, "a shipped ring is an empty ring");
});

await check("a batch the ledger refused goes back to the head of the ring — never into a hole", async () => {
  await drain();
  dom.stubFetch(async () => ({ ok: false, status: 503, body: { error: "ledger down" } }));
  pulse("feed", "for-home n=20");
  const sent = await pulseShip();
  assert.equal(sent, 1, "the ship must report what it tried");
  const ring = pulseRing();
  assert.equal(ring.length, 1, "no silent loss: a refused batch returns");
  assert.equal(ring[0].d, "for-home n=20");
  // and when the ledger comes back, the same event travels.
  dom.stubFetch(async () => ({ ok: true, status: 200, body: { ok: true } }));
  await pulseShip();
  assert.equal(pulseRing().length, 0);
  const body = lastShip();
  assert.deepEqual(
    body.events.map((e) => e.d),
    ["for-home n=20"],
    "the returned batch must ship intact on the next attempt"
  );
});

await check("a dead network is not a lost batch either", async () => {
  await drain();
  dom.stubFetch(async () => {
    throw new TypeError("Failed to fetch");
  });
  pulse("upload", "ok");
  await pulseShip();
  assert.equal(pulseRing().length, 1, "the promise is: whatever the app saw, the diary eventually sees");
});

await check("the ring is bounded: a day of taps cannot grow it without limit", async () => {
  await drain();
  dom.stubFetch(async () => ({ ok: false, status: 429, body: {} }));
  for (let i = 0; i < 1000; i++) pulse("tap", `t${i}`);
  const ring = pulseRing();
  assert.ok(ring.length <= 240, `the ring held ${ring.length}; it must never exceed 240`);
  assert.equal(ring[ring.length - 1].d, "t999", "and what it drops is the OLDEST, never the newest");
});

await check("details are clipped: the diary carries the thin shape of a thing, not the thing", async () => {
  await drain();
  const long = "x".repeat(4000);
  pulse("e".repeat(200), long);
  const [ev] = pulseRing();
  assert.equal(ev.k.length, 40, "a kind is a word, not a paragraph");
  assert.ok(ev.d.length <= 160, `a detail ran to ${ev.d.length}; it must be clipped to 160`);
});

await check("the fetch probe names a refusal by path and status — never by body, token or query", async () => {
  await drain();
  const win = {};
  win.fetch = async () => ({ ok: false, status: 500 });
  installFetchProbe(win);
  const res = await win.fetch("https://elsku.com/api/posts?token=supersecret&page=2", { method: "POST" });
  assert.equal(res.status, 500, "the probe observes: the response must pass through untouched");
  const [ev] = pulseRing();
  assert.equal(ev.k, "http");
  assert.match(ev.d, /^POST \/api\/posts 500 \d+ms srv=-$/, `a refusal carries its cost — 500 after 3ms is a thrown exception, 500 after 8200ms is a dependency that hung — and its provenance: no stamp means our code never answered; got "${ev.d}"`);
  assert.ok(!ev.d.includes("supersecret"), "a query string is where tokens live: it must never reach the ledger");
  assert.ok(!ev.d.includes("elsku.com"), "and no origin either — the path is the whole story");
});

await check("the fetch probe names a network death by the error's own name", async () => {
  await drain();
  const win = {};
  win.fetch = async () => {
    throw new TypeError("Failed to fetch");
  };
  installFetchProbe(win);
  await assert.rejects(() => win.fetch("/api/feed"), "the probe must rethrow: the caller's error handling is not the probe's business");
  const [ev] = pulseRing();
  assert.equal(ev.k, "net");
  assert.match(ev.d, /^GET \/api\/feed TypeError \d+ms$/, `a network death carries its cost too; got "${ev.d}"`);
});

await check("the fetch probe stays quiet about a request that worked, and slow is a named threshold", async () => {
  await drain();
  const win = {};
  win.fetch = async () => ({ ok: true, status: 200 });
  installFetchProbe(win);
  await win.fetch("/api/feed");
  assert.equal(pulseRing().length, 0, "success is not news: only refusals, deaths and slowness are");
  const src = readFileSync("src/lib/pulse.ts", "utf8");
  assert.match(src, /SLOW_MS = 8_000/, "slowness is eight seconds, pinned so nobody loosens it silently");
  assert.match(src, /else if \(s\.awake > SLOW_MS\) pulse\("slow", `\$\{method\} \$\{pathOf\(url\)\} \$\{s\.text\} srv=\$\{stampOf\(res\)\}`\)/,
    "and a slow request is named with its path and its AWAKE cost — the threshold is applied to the same number the reader is shown, so the two can never disagree");
  assert.ok(!/pulse\("slow", `\$\{method\} \$\{pathOf\(url\)\} \$\{Date\.now\(\) - t0\}ms`\)/.test(src),
    "wall clock is never printed as a cost: the first digest that carried costs said `GET /api/notifications 1248687ms` — twenty minutes, which was a parked page, not a hung dependency");
});

await check("installing the capture once means installing it twice changes nothing", async () => {
  await drain();
  dom.stubFetch(async () => ({ ok: true, status: 200, body: { ok: true } }));
  installPulse({ firstShipMs: 25 });
  installPulse({ firstShipMs: 25 });
  installPulse({ firstShipMs: 25 });
  const boots = pulseRing().filter((e) => e.k === "boot");
  assert.ok(boots.length <= 1, `boot was recorded ${boots.length} times; the capture must be idempotent`);
  assert.match(boots[0].d, /^shell=(apk|web) saver=(true|false) cores=\d+$/, `the boot line must say what device woke up, got: ${boots[0].d}`);
  // …and the boot line must LEAVE before a short session is taken away.
  await new Promise((r) => setTimeout(r, 70));
  const early = ships();
  assert.ok(early.length >= 1, "the probe ships once early: an Android WebView is killed outright, with no pagehide and no visibilitychange, and 45 s can be the whole session");
  assert.ok(
    early.some((c) => (JSON.parse(c.init.body).events || []).some((e) => e.k === "boot")),
    "and the early ship carries the boot line — the most diagnostic event there is"
  );
});

await check("a frozen page ships what it holds: the last honest moment before a WebView is killed", async () => {
  await drain();
  dom.stubFetch(async () => ({ ok: true, status: 200, body: { ok: true } }));
  pulse("tap", "video:mute");
  dom.window.dispatchEvent(new dom.window.Event("freeze"));
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(ships().length, 1, "freeze must ship immediately");
  const kinds = lastShip().events.map((e) => e.k);
  assert.ok(kinds.includes("freeze"), "and the diary says the session froze, so a truncated trail is explained rather than mysterious");
  assert.ok(kinds.includes("tap"), "with everything that happened before it");
  const src = readFileSync("src/lib/pulse.ts", "utf8");
  assert.match(src, /FIRST_SHIP_MS = 12_000/, "the early ship is twelve seconds, pinned so nobody lengthens it past a real session");
  // A check that leaves the probe believing the page is still frozen corrupts
  // every check after it: from r227 the probe subtracts parked time from each
  // request's cost, so an unclosed suspension would discount the neighbours too.
  dom.window.dispatchEvent(new dom.window.Event("resume"));
});

await check("every tap on anything that acts is recorded, by the thinnest label it has", async () => {
  await drain();
  const doc = dom.window.document;
  doc.body.innerHTML = `
    <button data-pulse="composer:send">Send</button>
    <a href="/settings">Settings and privacy</a>
    <div id="plain">not actionable</div>`;
  const click = (sel) => {
    const el = doc.querySelector(sel);
    el.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true, cancelable: true }));
  };
  click("button");
  click("a");
  click("#plain");
  const taps = pulseRing().filter((e) => e.k === "tap");
  assert.deepEqual(
    taps.map((e) => e.d),
    ["composer:send", "Settings and privacy"],
    "a data-pulse name wins, a link falls back to its own words, and a plain div is not a tap"
  );
});

await check("a window error and an unhandled rejection land in the diary without any help", async () => {
  await drain();
  dom.window.dispatchEvent(Object.assign(new dom.window.Event("error"), { message: "Cannot read properties of undefined", filename: "https://elsku.com/_next/static/chunks/app.js", lineno: 42 }));
  dom.window.dispatchEvent(Object.assign(new dom.window.Event("unhandledrejection"), { reason: { message: "play() failed: NotSupportedError" } }));
  const kinds = pulseRing().map((e) => e.k);
  assert.ok(kinds.includes("error"), "an uncaught error is the loudest thing an app can say");
  assert.ok(kinds.includes("rejection"), "and so is a promise nobody caught");
  const err = pulseRing().find((e) => e.k === "error");
  assert.match(err.d, /Cannot read properties of undefined @app\.js:42/, `the error must carry its message, its file and its line, got: ${err.d}`);
});

await check("hiding the page ships what it holds: the last thing a dying tab saw must not die with it", async () => {
  await drain();
  dom.stubFetch(async () => ({ ok: true, status: 200, body: { ok: true } }));
  pulse("tap", "video:fullscreen");
  Object.defineProperty(dom.window.document, "visibilityState", { value: "hidden", configurable: true });
  dom.window.document.dispatchEvent(new dom.window.Event("visibilitychange"));
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(ships().length, 1, "a hide must trigger an immediate ship");
  const sent = lastShip().events;
  assert.ok(sent.some((e) => e.k === "tap" && e.d === "video:fullscreen"), "the tap that happened before the hide must be inside the batch");
  assert.equal(sent.at(-1).k, "hide", "and the hide itself is the last word, so the diary shows where the session ended");
  Object.defineProperty(dom.window.document, "visibilityState", { value: "visible", configurable: true });
  // …and the page must be told it came back, not just relabelled: the probe
  // keeps a tally of parked time and an unclosed suspension leaks into every
  // request measured afterwards.
  dom.window.document.dispatchEvent(new dom.window.Event("visibilitychange"));
});

await check("a request measured across a parked page reports the awake time, and says it was reconstructed", async () => {
  await drain();
  // Close any suspension an earlier check left open, so this one measures only
  // the park it creates itself.
  Object.defineProperty(dom.window.document, "visibilityState", { value: "visible", configurable: true });
  dom.window.document.dispatchEvent(new dom.window.Event("visibilitychange"));
  dom.stubFetch(async () => ({ ok: true, status: 200, body: { ok: true } }));

  let release = () => {};
  const win = {};
  win.fetch = () => new Promise((r) => { release = () => r({ ok: false, status: 500 }); });
  installFetchProbe(win);
  const inflight = win.fetch("/api/notifications", { method: "GET" });

  // Park the page while the request is outstanding — exactly what a phone does
  // when the person locks the screen mid-scroll.
  Object.defineProperty(dom.window.document, "visibilityState", { value: "hidden", configurable: true });
  dom.window.document.dispatchEvent(new dom.window.Event("visibilitychange"));
  await new Promise((r) => setTimeout(r, 140));
  Object.defineProperty(dom.window.document, "visibilityState", { value: "visible", configurable: true });
  dom.window.document.dispatchEvent(new dom.window.Event("visibilitychange"));

  release();
  await inflight;
  const ev = pulseRing().find((e) => e.k === "http");
  assert.ok(ev, "the refusal is still recorded — discounting the park must not discount the finding");
  assert.match(ev.d, /^GET \/api\/notifications 500 \d+ms \(page away \d+ms\) srv=-$/, `a reconstructed number names itself, and the stamp still lands last so the courier reading parts[2] still finds the status; got "${ev.d}"`);
  const awake = Number(/500 (\d+)ms/.exec(ev.d)[1]);
  const away = Number(/page away (\d+)ms/.exec(ev.d)[1]);
  assert.ok(away >= 120, `the parked span is reported honestly (expected >=120ms, got ${away}ms)`);
  assert.ok(awake < away, `the cost shown is the awake time (${awake}ms), not the wall clock across a parked page (${away}ms)`);
  assert.ok(awake < 1000, `and it is a believable number: ${awake}ms for a refusal, not twenty minutes`);
});

await check("the service worker's own words are heard: a stale shell is a fact, not a mystery", async () => {
  await drain();
  dom.window.dispatchEvent(Object.assign(new dom.window.Event("message"), { data: { type: "elsku-served-from-cache", url: "/app" } }));
  dom.window.dispatchEvent(Object.assign(new dom.window.Event("message"), { data: { type: "elsku-sw-update" } }));
  dom.window.dispatchEvent(Object.assign(new dom.window.Event("message"), { data: { type: "something-else" } }));
  assert.deepEqual(
    pulseRing().filter((e) => e.k === "sw").map((e) => e.d),
    ["served-from-cache", "update-ready"],
    "only the shell's two confessions are recorded; every other message is noise"
  );
});

await check("the ledger grows the pulse table and the view tables, with the day-uniqueness that makes a view honest", async () => {
  const src = readFileSync("src/lib/db.ts", "utf8");
  assert.match(src, /CREATE TABLE IF NOT EXISTS pulse_events/, "pulse_events must be created by the same migration path as every other table");
  assert.match(src, /idx_pulse_at/, "and indexed by moment, because the courier asks for everything since the last lift");
  assert.match(src, /CREATE TABLE IF NOT EXISTS media_views/, "media_views is the people-days ledger behind the number the feed wears");
  assert.match(src, /CREATE UNIQUE INDEX IF NOT EXISTS idx_media_views_once ON media_views\(media_id, viewer_id, day\)/, "one row per viewer per clip per day: this constraint IS the definition of a view");
  assert.match(src, /ALTER TABLE posts ADD COLUMN video_views/, "posts carry the count so SELECT p.* feeds it to the card for free");
  assert.match(src, /ALTER TABLE media_assets ADD COLUMN views/, "and the asset carries it so a clip's total survives its post");
});

await check("the inbox door rate-limits, clips, prunes, and its courier door demands the key", async () => {
  const src = readFileSync("src/app/api/diagnostics/pulse/route.ts", "utf8");
  assert.match(src, /rateLimit\(\s*`pulse:/, "the door is rate-limited per viewer, or one runaway phone could drown the diary");
  assert.match(src, /120/, "120 batches an hour is generous to a real phone and fatal to a loop");
  assert.match(src, /const MAX_EVENTS = 240/, "a batch bigger than the ring is capped…");
  assert.match(src, /raw\.slice\(0, MAX_EVENTS\)/, "…and capped here, not trusted to the client's own clipping");
  assert.match(src, /48/, "48 hours of retention: long enough for the courier, short enough to stay small");
  assert.match(src, /DELETE FROM pulse_events/, "and it prunes itself — nobody has to remember to clean the diary");
  assert.match(src, /7e094c3abbf8b68aea027ccaffd37908ad903939fc976b5a1bb506d6f79e0f6c/, "the GET door is the same keyed door the video-report courier already uses");
  assert.match(src, /const READ_LIMIT = 400/, "one lift is bounded, so a busy day cannot blow the 60 KB issue cap");
  assert.match(src, /LIMIT \$\{READ_LIMIT \+ 1\}/, "and the door asks for ONE ROW MORE than the limit, because 'the window overflowed' has to be measured — a count that happens to equal the limit is not evidence of a cut");
  assert.match(src, /truncated = fetched\.length > READ_LIMIT/, "the extra row is the tell, and it is thrown away rather than served");
  assert.match(src, /window: \{/, "the answer describes its own window: since, limit, returned, truncated, both ends…");
  assert.match(src, /order: "asc"/, "…and the order, said out loud, because a caller who asks with no window and expects 'the latest' is otherwise handed the earliest events of the last two days and cannot tell the difference");
  assert.match(src, /BUILD_ID/, "and every lift says which build it came from: a report without a build is a rumour");
  // The first real digest printed the SERVER's build over events from phones
  // running something else, so a wall of 500s could not be attributed to the
  // build that produced it. Every line must carry the build that SAW it.
  assert.match(src, /INSERT INTO pulse_events \(id, user_id, kind, detail, ua, build, at\)/, "the ledger stores the build that saw each event");
  assert.match(src, /SELECT kind, detail, build, at FROM pulse_events/, "and the courier door hands it back");
  assert.match(src, /const build = clip\(body\.build, 40\);/, "clipped like everything else: a build id is 40 characters, not a paragraph");
});

await check("the app installs the capture at boot and names the results where money and memory change hands", async () => {
  const src = readFileSync("src/components/ElskuApp.tsx", "utf8");
  assert.match(src, /import \{ installPulse, pulse \} from "@\/lib\/pulse";/, "the shell imports the bus");
  // r225: the diary was EMPTY while autopsies kept arriving from a phone
  // running the build the pulse shipped in. The probe had been installed
  // inside the Web Push effect, so it inherited four gates: signed in,
  // serviceWorker AND PushManager present, /api/push/subscribe ok, VAPID
  // configured. Eyes that only open for signed-in push-capable browsers are
  // not eyes in the app.
  assert.match(src, /useEffect\(\(\) => \{\s*\n\s*installPulse\(\);\s*\n\s*\}, \[\]\);/, "the probe installs at boot, in its own effect, with no deps and no gates");
  const pushEffect = src.slice(src.indexOf("// Subscribe the browser to Web Push"), src.indexOf("navigator.serviceWorker.register"));
  assert.ok(!pushEffect.includes("installPulse"), "and it is NOT inside the push-subscription effect, where a signed-out phone or a WebView without PushManager would leave the app unwatched");
  assert.match(src, /pulse\("feed", `\$\{view\}\/\$\{feedTab\} n=\$\{fresh\.length\}`\)/, "a feed load is named with its view, its tab and how many posts arrived");
  assert.match(src, /pulse\("post", res\.ok \? "ok" : `refused \$\{res\.status\}`\)/, "a post submit is named — the moment memory changes hands");
  assert.match(src, /pulse\("upload", up\.ok \? "ok" : `refused \$\{up\.status\}`\)/, "an upload is named");
  assert.match(src, /pulse\("pay", res\.ok && data\.link \? "init ok" : `refused \$\{res\.status\}`\)/, "a payment initialisation is named — money must never move in the dark");
  assert.match(src, /pulse\("withdraw", res\.ok \? "ok" : `refused \$\{res\.status\}`\)/, "and so is a withdrawal");
});

await check("the media stage mirrors its autopsy into the same diary", async () => {
  const src = readFileSync("src/components/PostMedia.tsx", "utf8");
  assert.match(src, /import \{ pulse \} from "@\/lib\/pulse";/, "the stage imports the bus");
  const mirrors = src.match(/pulse\("(media|view)",/g) || [];
  assert.ok(mirrors.length >= 4, `the stage mirrors ${mirrors.length} moments; playing, error, presenter and step-down must all be there`);
  assert.match(src, /pulse\("view", id\)/, "and a counted view is a pulse too, so the diary shows what the person actually watched");
});

await check("the courier lifts a pulse digest into an issue this sandbox can read", async () => {
  const src = readFileSync(".github/workflows/diagnostics-inbox.yml", "utf8");
  assert.match(src, /^ {2}pulse:/m, "the courier workflow must have a pulse job beside the autopsy lift");
  assert.match(src, /App pulse diary \(auto-lifted\)/, "with its own diary issue");
  assert.match(src, /api\/diagnostics\/pulse\?key=\$DIAG_KEY/, "lifting through the keyed door");
  assert.match(src, /since=\$since_ms/, "asking only for what arrived since the last lift, so the diary never repeats itself");
  assert.match(src, /collections\.Counter\(e\["kind"\] for e in ev\)/, "and digesting by kind — counts first, then the loud ones");
  assert.match(src, /seen by builds: /, "with every digest attributed to the build that saw it, so a new deploy is never blamed for an old shell's failures");
  // The first two lifts posted the SAME 76 events twice, because the window's
  // start came from parsing a comment's createdAt with `date -d` in the runner
  // and that parse came back empty (annotation: `since=0`) — which silently
  // widened the window to the whole 48 h ledger. A diary that repeats itself
  // is noise, and noise is where the next finding hides.
  assert.match(src, /pulse-since: %d/, "each digest carries the moment its eyes stopped, as a marker in its own body");
  assert.match(src, /grep -oE 'pulse-since: \[0-9\]\+'/, "and the next lift reads that marker back instead of parsing a timestamp API shape");
  assert.match(src, /since_ms=\$\(\( now_ms - 1200000 \)\)/, "a missing marker falls back to twenty minutes — the cron's own cadence — never to the whole ledger");
  assert.match(src, /src=\$src/, "and the annotation says which of the two it used, so a widening is visible rather than silent");
  assert.match(src, /newest = max\(int\(e\.get\("at"\) or 0\) for e in ev\)/, "the marker is the newest event's own moment, so nothing is lifted twice and nothing is skipped");
  // The digest could not say WHAT KIND OF PHONE woke up, and that is the fact
  // the app forks on: dataSaver decides which half of the view manager runs
  // (§25), so a cure aimed at one fork is unverified without these lines.
  assert.match(src, /lines\.append\("sessions:" \+ known\)/, "the digest prints a sessions section, with its provenance attached…");
  assert.match(src, /e\["kind"\] == "boot"/, "…made of the boot lines — shell, data saver, cores — each wearing the build that saw it");
  // The phone's timings say WHAT a refusal cost; the server's ledger says WHY.
  assert.match(src, /api\/diagnostics\/errors\?key=\$DIAG_KEY/, "and the courier opens the server's own error ledger through the same keyed door");
  assert.match(src, /since=\$since_ms/, "asking it for the same window as the pulse, so the two sides of one conversation line up");
  assert.match(src, /lines\.append\("server said:"\)/, "printing the server's sentence next to the phone's timings");
  assert.match(src, /hits=%s/, "with the hit count: a wall of nine identical failures is ONE grouped row, and nine rows of hits=1 would be a different disease");
  assert.match(src, /the error door refused \(%s\)/, "a refusal on the read side is printed as a refusal — never as a quiet server");
  assert.match(src, /no server note for: /, "and a 500 with no server note names itself, because the failure to answer and the failure to record are the same failure");
  assert.match(src, /if missing and not doc\.get\("refused"\):/, "but that inference is drawn only when the door ANSWERED: a closed read door must not be dressed up as the server's own silence");
  // r227's first lift proved three defects in the instruments themselves.
  assert.match(src, /while \[ "\$eattempt" -lt 6 \]/, "the errors door is asked six times: it 404s until THIS merge's deploy lands — measured at 128s — while the pulse door answers from the old build (four runs went 000 on r237's lift; six at 60s span the deploy)");
  assert.match(src, /%s after %d attempts/, "and a refusal that survives them says how many tries it took, so a lost race with a deploy is distinguishable from a broken door");
  assert.match(src, /read_body\(\)/, "the marker is read through one function…");
  assert.match(src, /gh_err="exit=\$\?/, "…whose failure is recorded instead of discarded: a transient API hiccup and a genuinely missing marker must not both print marker=none");
  assert.match(src, /sleep 10/, "and the read is retried once before the lift falls back to a shorter window");
  assert.match(src, /body_bytes=\$\{#last_body\}/, "with the body's size in the annotation, which tells a failed read (0) from a diary that genuinely lost its marker");
  assert.match(src, /timeout-minutes: 9/, "and the job is given room for both doors to wait out a deploy");
  // The annotation that carried its own stderr found this on its first lift:
  // `body_bytes=0 gh_err=retry exit=1 specify only one of --comments or --json`.
  // The sandbox's gh is 2.23.0 (2023) and tolerates the combination; the
  // runner's newer gh refuses it, so the marker read had NEVER worked in CI and
  // every lift silently fell back to twenty minutes.
  // Pin the command that RUNS, not the file: a whole-file grep matches the
  // comment that explains why the other form is forbidden.
  const readBody = (src.match(/read_body\(\) \{([^\n]*)\}/) || [])[1] || "";
  assert.ok(readBody.includes("gh issue view"), "the marker is read through one function…");
  assert.ok(readBody.includes("--json comments"), "…asking for the comments as JSON, the one form both toolchains accept");
  assert.ok(!readBody.includes("--comments"), "and never with the --comments flag beside it: the runner's gh rejects that pair (" +
    "specify only one of --comments or --json) even though the sandbox's gh 2.23.0 tolerates it — a command verified on one toolchain is not verified on the one that runs it");
  assert.ok(!/^\s*#/.test(readBody), "and the pin reads the command line, not the prose above it");
  // A boot happens once per session, so a window that opens mid-session carries
  // no boot line — and the r227 lift proved the cost: eleven events, a build,
  // and no way to say whether that phone was a data-saver phone (§25).
  assert.match(src, /d\.get\("sessions"\)/, "so the digest falls back to the last known boot lines the door hands back…");
  assert.match(src, /last known — this window opened mid-session/, "…and labels them as last known rather than passing them off as this window's own");
  const route = readFileSync("src/app/api/diagnostics/pulse/route.ts", "utf8");
  assert.match(route, /WHERE kind = 'boot' AND detail <> '' AND at > \? ORDER BY at DESC LIMIT 6/, "the door returns the six most recent boot lines from the whole retention window, bounded");
  assert.match(route, /sessions: sessions \|\| \[\]/, "as an additive field, so an older courier reading the same door is unaffected");
  // §28.5 again, on the widest window of all: the courier reads oldest-first and
  // carries the remainder into the next lift, so nothing is lost — but "400 events
  // since the last lift" printed over a 900-event window reads as complete.
  assert.match(src, /win\.get\("truncated"\)/, "so when the door says the window was cut, the digest says it too…");
  assert.match(src, /window cut at %d events/, "…in words that name the carry-over rather than apologising for it");
  assert.match(route, /truncated,/, "and the door's own answer carries the flag the digest reads, so an old courier simply ignores it");
  assert.match(src, /gh issue comment/, "posted as a comment, which is the one thing the sandbox can read back");
  // A push-triggered lift starts the instant the merge lands — BEFORE the new
  // build is serving. The first run of this job fetched a 404 HTML page from a
  // deployment that did not have the route yet, so the door must be asked more
  // than once, and a refusal that survives every attempt must still be loud.
  assert.match(src, /while \[ "\$attempt" -lt 3 \]/, "the pulse door is asked three times, with a wait between: a deploy race must not look like a dead probe");
  assert.match(src, /sleep 45/, "and the wait is long enough for a build to finish serving");
  assert.match(src, /refused after 3 attempts/, "a refusal that survives all three says so, with the codes and a per-host probe — never a silent zero");
  // "on every ping": the cron is load-skipped by GitHub often enough that the
  // last scheduled lift was four hours and six merges old.
  assert.match(src, /- "docs\/PROGRESS\.md"/, "the courier watches the file every round appends to, so every merge lifts the inbox whether or not the timer fires");
});

await check("the server's own words have a door the courier can open", async () => {
  const src = readFileSync("src/app/api/diagnostics/errors/route.ts", "utf8");
  const pulse = readFileSync("src/app/api/diagnostics/pulse/route.ts", "utf8");
  const instr = readFileSync("src/instrumentation.ts", "utf8");
  // The sentence already existed: onRequestError writes every unhandled 500 —
  // message plus a stack head — into error_events. Its only readers were
  // admin-gated, so the eyes saw what the phone saw and never what the server
  // said. Half a conversation invites a theory where a sentence should be.
  assert.match(instr, /export async function onRequestError/, "every unhandled error thrown while serving a request is already caught…");
  assert.match(instr, /source: "server"/, "…and written down as the server's own, with the path and method it died on");
  assert.match(src, /FROM error_events/, "the new door reads the same ledger that write lands in");
  const hash = (src.match(/READ_KEY_HASH = "([0-9a-f]{64})"/) || [])[1];
  const pulseHash = (pulse.match(/READ_KEY_HASH = "([0-9a-f]{64})"/) || [])[1];
  assert.ok(hash && hash === pulseHash, "one cleartext key opens both doors: the hash is the pulse door's, so nothing new is invented to leak");
  assert.match(src, /\{ status: 403 \}/, "a wrong or missing key is refused, exactly like the pulse door");
  const selectSql = (src.match(/SELECT([\s\S]*?)FROM error_events/) || [])[1] || "";
  assert.ok(selectSql.includes("hits") && selectSql.includes("message"), "the door selects what the digest needs: the message and the hit count");
  // The prose in the header is allowed to name the column — that is what makes
  // the omission deliberate. The CODE that runs is not.
  const payload = src.slice(src.indexOf("return NextResponse.json({"));
  assert.ok(payload.length > 100, "the door answers with a JSON payload");
  assert.ok(!/user_id/.test(selectSql), "identity stays in the ledger: the SELECT never asks for user_id");
  assert.ok(!/user_id/.test(payload), "and the payload the courier lifts never carries it either, so a public diary cannot name a witness");
  assert.match(src, /WHERE last_seen_at > \?/, "the window is last_seen_at, not created_at: a grouped row whose hits climbed inside this window belongs to this window");
  assert.match(src, /hits: Number\(r\.hits\)/, "and the hit count travels, because one row with hits=9 IS the wall");
  assert.match(src, /STACK_LINES = 2/, "the detail is a stack head — two frames, clipped — not a stack: the first says where it died");
  assert.match(src, /split\("\?"\)\[0\]/, "and the path travels without its query string, so the digest can match a 500 to its sentence");
});

await check("the ritual is written down where deleting it fails CI: the eyes open first, every round", async () => {
  const src = readFileSync("docs/DEVICE-KNOWLEDGE.md", "utf8");
  assert.match(src, /^## 0\. The eyes open first — every round, before anything else$/m, "the ritual is §0, before the device truth, because it is what makes every other section knowable");
  assert.match(src, /Always look at the report from the inbox/, "in the person's own words, so nobody paraphrases it away");
  assert.match(src, /gh issue view 341/, "with the command that opens the video inbox");
  assert.match(src, /gh issue view 357/, "and the one that opens the pulse diary");
  assert.match(src, /check-runs\/<job-id>\/annotations/, "and the courier's own annotations, where an empty diary explains itself");
  assert.match(src, /A report outranks a theory\./, "law one: no speculative fix while unread reports exist");
  assert.match(src, /Silence is a finding, not a shrug\./, "law two: an inbox that stops speaking while phones keep using the app means the eyes closed");
  assert.match(src, /Every round lifts\./, "law three: every merge triggers a lift");
  const twentyThree = readFileSync("docs/DEVICE-KNOWLEDGE.md", "utf8");
  assert.match(twentyThree, /^## 23\. The eyes were open only for signed-in, push-capable browsers$/m, "and §23 records what the ritual found on its first honest run");
});

// ---- provenance: whose response is this? (docs/DEVICE-KNOWLEDGE.md §34)
// The diary's oldest unanswerable argument was eight `503`s on
// `/api/conversations` — a status no chat route in this repo can emit — beside
// an empty error ledger for the same window. These pins make it answerable:
// every response our code produced wears the build that produced it, and the
// probe copies that into the line the courier lifts.
await check("every response this app lets through wears the build that produced it", async () => {
  const src = readFileSync("src/middleware.ts", "utf8");
  const { middleware } = await import("../src/middleware.ts");
  const { BUILD_ID } = await import("../src/generated/build-id.ts");
  const res = middleware({});
  assert.equal(res.headers.get("x-elsku-build"), BUILD_ID,
    "the stamp is the real build id, read at runtime — not a string pasted into the source, so a stale deploy cannot print a fresh id");
  // Not a string pin: the matcher is lifted out of the source and run as the
  // regex it is, against real paths. Each remaining clause has a path here that
  // only IT excludes, so taking either one out fails this check — the only kind
  // of pin worth having (§28.6). An `icons/` clause was written first and
  // deleted: removing it changed nothing, because `/icons/icon-192.png` is
  // already excluded by carrying a dot, and a clause no test can fail is a
  // clause lying about being needed.
  const line = src.split("\n").find((l) => l.includes("matcher:"));
  assert.ok(line, "the middleware declares a matcher: unbounded, it would stamp the framework's own static chunks");
  const patterns = JSON.parse(line.slice(line.indexOf("[")).replace(/,\s*$/, ""));
  assert.equal(patterns.length, 1, "one pattern, lifted verbatim");
  const re = new RegExp("^" + patterns[0]);
  assert.ok(re.test("/api/conversations"), "a chat request is stamped, so the diary can say whether the 503s on this exact path were ours");
  assert.ok(re.test("/api/diagnostics/pulse"), "and the courier's own door is stamped");
  assert.ok(re.test("/chat"), "an extension-less page route is stamped too: the stamp marks responses our code produced, not URLs of a certain shape");
  // The `_next/` clause earns its place here and nowhere else: this path has no
  // dot, so the extension clause would let it through and stamp it.
  assert.ok(!re.test("/_next/image"), "the framework's own extension-less route is skipped — this is the path that makes the `_next/` clause load-bearing");
  assert.ok(!re.test("/_next/static/chunks/main.js"), "and so are its chunks: a stamp there would claim a response our code produced");
  assert.ok(!re.test("/icons/icon-192.png"), "static files never reach a handler, and the extension clause is what says so");
  assert.ok(!/x-elsku-ms/.test(src),
    "no handling-time header ships from here: measured live, NextResponse.next() returned in ~1ms while the route it forwarded to slept 250ms, so a number taken in middleware is middleware overhead wearing the name 'server time' (§28.4)");
});

await check("a refusal the app produced says so, and one it did not says `-`", async () => {
  await drain();
  const win = {};
  win.fetch = async () => ({ ok: false, status: 503, headers: { get: (n) => (n === "x-elsku-build" ? "72839b4-aaaa" : null) } });
  installFetchProbe(win);
  await win.fetch("https://elsku.com/api/conversations", { method: "GET" });
  const [ev] = pulseRing();
  assert.equal(ev.k, "http");
  assert.match(ev.d, /srv=72839b4-aaaa$/,
    `a 503 carrying our stamp came from our code and can be argued about in our code; got "${ev.d}"`);
  const parts = ev.d.split(" ");
  assert.equal(parts[2], "503",
    "and the stamp is appended, never inserted: the courier splits the detail and reads parts[2] as the status, so a 500 with no server note is still matched to its sentence");

  await drain();
  const bare = {};
  bare.fetch = async () => ({ ok: false, status: 503 });
  installFetchProbe(bare);
  await bare.fetch("/api/conversations");
  const [plain] = pulseRing();
  assert.match(plain.d, /srv=-$/,
    `an unstamped 503 is proved NOT ours — the platform refused at the gate and our code never ran; got "${plain.d}"`);
});

await check("a header that cannot be read is `-`, never a probe that breaks the app", async () => {
  await drain();
  const win = {};
  win.fetch = async () => ({
    ok: false,
    status: 502,
    headers: { get: () => { throw new TypeError("body already used"); } },
  });
  installFetchProbe(win);
  const res = await win.fetch("/api/feed");
  assert.equal(res.status, 502, "the response still passes through untouched: the probe observes, it never interferes");
  const [ev] = pulseRing();
  assert.match(ev.d, /^GET \/api\/feed 502 \d+ms srv=-$/,
    `an unreadable stamp is absence, not an exception in the caller's fetch; got "${ev.d}"`);
});

console.log(
  failed
    ? `\n${passed}/${passed + failed} app-pulse checks passed\nAPP PULSE BROKEN`
    : `\n${passed}/${passed + failed} app-pulse checks passed\nAPP PULSE VERIFIED`
);
process.exit(failed ? 1 : 0);
