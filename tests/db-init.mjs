/**
 * The wake-burst race — the r235 server-side proof.
 *
 * Two deploys in a row left the same stamp in the pulse diary: EVERY route
 * 500ing in one burst (eight 500s inside 6.3s, then inside 12.7s), and the
 * sentence "the server logged nothing in this window … logError writes
 * through getDb()." The diagnosis: `initializedD1` flips only AFTER a
 * dozens-of-hops init chain, so a wake burst — feed, stories, conversations,
 * ads, wallet, all at once — found it false N times and started N concurrent
 * DDL streams against one D1. Lock contention wearing a route handler, for
 * exactly as long as the init takes. And logError's first await was the same
 * getDb, so the server could not record its own outage.
 *
 * This suite proves the three treatments on the REAL modules: one flight per
 * init (N-1 callers ride it), a failed flight clears its slot so the next
 * caller gets a fresh attempt (self-heal, no human tap), the ring catches
 * what the database log cannot, and the courier's door answers — degraded but
 * honest — while the database is the failure.
 *
 * Run: npm run test:db-init   (no server needed)
 */
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { register, registerHooks } from "node:module";

// The doubles must be wired BEFORE db.ts (and later the route) load.
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "@opennextjs/cloudflare") {
      return { url: new URL("./lib/cf-context-stub.mjs", import.meta.url).href, shortCircuit: true };
    }
    const parent = context.parentURL || "";
    if (parent.includes("api/diagnostics/video-report/route.ts")) {
      if (specifier === "node:crypto") return { url: new URL("./lib/crypto-testkey.mjs", import.meta.url).href, shortCircuit: true };
      if (specifier === "@/lib/auth") return { url: new URL("./lib/auth-route-stub.mjs", import.meta.url).href, shortCircuit: true };
    }
    return next(specifier, context);
  },
});
register("./lib/tsx-loader.mjs", import.meta.url);

const { getDb, resetDbClientForTest, dbInitStats } = await import("../src/lib/db.ts");
const { ringSnapshot } = await import("../src/lib/serverRing.ts");
const { logError } = await import("../src/lib/error-log.ts");
const { SUITE_KEY } = await import("./lib/crypto-testkey.mjs");

let failures = 0;
const check = async (label, fn) => {
  process.stdout.write(`- ${label} … `);
  try {
    await fn();
    console.log("ok");
  } catch (err) {
    failures += 1;
    console.log(`FAIL\n      ${String(err && err.message).split("\n").slice(0, 6).join("\n      ")}`);
  }
};

const tmp = mkdtempSync(join(tmpdir(), "kora-dbinit-"));
const goodPath = join(tmp, "kora.db");
const brokenPath = tmpdir(); // a DIRECTORY: sqlite refuses to open it, so the local init genuinely fails

const useLocal = (dbPath) => { globalThis.__TEST_CF_BINDINGS__ = {}; process.env.KORA_DB_PATH = dbPath; };
const statsDelta = (before) => {
  const after = dbInitStats();
  return { initRuns: after.initRuns - before.initRuns, collapsed: after.flightsCollapsed - before.flightsCollapsed };
};

let prepareCalls = 0;
const failingD1 = {
  prepare() { prepareCalls += 1; throw new Error("D1_ERROR: database is locked"); },
  exec: async () => { throw new Error("D1_ERROR: database is locked"); },
  batch: async () => { throw new Error("D1_ERROR: database is locked"); },
};

await check("a wake burst of six getDb() runs ONE init flight — five callers ride it and get the same client", async () => {
  useLocal(goodPath);
  resetDbClientForTest();
  const before = dbInitStats();
  const clients = await Promise.all(Array.from({ length: 6 }, () => getDb()));
  for (const c of clients) assert.equal(c, clients[0], "callers ended up on different clients");
  const d = statsDelta(before);
  assert.equal(d.initRuns, 1, `the schema init ran ${d.initRuns} times for one burst — concurrent DDL streams are the incident`);
  assert.equal(d.collapsed, 5, `only ${d.collapsed} of 5 concurrent callers rode the in-flight init`);
});

await check("a failed local init rejects every rider, rings the failure, and clears its slot — the next caller self-heals", async () => {
  useLocal(brokenPath);
  resetDbClientForTest();
  const before = dbInitStats();
  const results = await Promise.allSettled(Array.from({ length: 3 }, () => getDb()));
  assert.equal(results.filter((r) => r.status === "rejected").length, 3, "a broken database must reject, not hang");
  const d = statsDelta(before);
  assert.equal(d.collapsed, 2, "the two late callers did not ride the failing flight");
  assert.equal(d.initRuns, 0, "a failed flight must not count as an init run");
  const ring = ringSnapshot();
  assert.ok(ring.some((e) => e.kind === "db-init-failed"), "the failed init never reached the ring — the episode would be mute again");

  // Self-heal: fix the path, do NOT reset — a poisoned slot would reject forever.
  useLocal(goodPath);
  const healed = await getDb();
  assert.ok(healed && typeof healed.all === "function", "after a failed flight the next caller never got a fresh attempt");
});

await check("a D1 wake burst starts exactly ONE schema stream — the stamp of the incident was N", async () => {
  globalThis.__TEST_CF_BINDINGS__ = { DB: failingD1 };
  resetDbClientForTest();
  prepareCalls = 0;
  const before = dbInitStats();
  const results = await Promise.allSettled(Array.from({ length: 6 }, () => getDb()));
  assert.equal(results.filter((r) => r.status === "rejected").length, 6, "a locked D1 must reject every rider");
  assert.equal(prepareCalls, 1, `${prepareCalls} concurrent schema streams hit the database in one burst — single-flight is not single`);
  const d = statsDelta(before);
  assert.equal(d.collapsed, 5, "five riders did not collapse onto the one flight");

  // The failed D1 flight must not poison its slot either: the very next call
  // gets a FRESH attempt (one more stream), not a cached rejection.
  const again = await Promise.allSettled([getDb()]);
  assert.equal(again[0].status, "rejected", "the retry against the still-locked D1 should fail again");
  assert.equal(prepareCalls, 2, "the second caller rode a cached rejection instead of getting a fresh flight — the slot is poisoned");
});

await check("logError rings BEFORE it touches the database — the outage is recordable while the database is down", async () => {
  useLocal(brokenPath);
  resetDbClientForTest();
  const mark = ringSnapshot().length;
  await logError({ source: "request", message: "feed exploded", method: "GET", path: "/api/feed" });
  const fresh = ringSnapshot().slice(mark);
  const request = fresh.find((e) => e.kind === "error:request");
  assert.ok(request, "the error itself never reached the ring");
  assert.match(request.detail, /GET \/api\/feed/, "the ring entry lost the method or path");
  assert.match(request.detail, /feed exploded/, "the ring entry lost the message");
  assert.ok(fresh.some((e) => e.kind === "error-log-db-unreachable"), "the failure to reach the database log was itself silent — mute all the way down");
});

await check("LIVE: the courier's door answers 200 — ring, init stats and an honest dbNote — while getDb is the failure", async () => {
  useLocal(brokenPath);
  resetDbClientForTest();
  await logError({ source: "server", message: "the thing the door must carry", method: "POST", path: "/api/x" });
  const { GET } = await import("../src/app/api/diagnostics/video-report/route.ts");
  const res = await GET(new Request(`https://elsku.com/api/diagnostics/video-report?key=${encodeURIComponent(SUITE_KEY)}`));
  assert.equal(res.status, 200, `the door 500'd with the database — the courier lifts silence, exactly the incident this round closes`);
  const body = await res.json();
  assert.ok(body.dbNote && /db unreachable/.test(body.dbNote), "the degraded answer does not say why it is degraded (§28.5)");
  assert.ok(Array.isArray(body.serverRing) && body.serverRing.length > 0, "the ring did not ride out");
  assert.ok(body.serverRing.some((e) => e.kind === "error:server" && /the thing the door must carry/.test(e.detail)), "the error logged while the db was down is not in the lifted ring");
  assert.ok(body.dbInit && typeof body.dbInit.initRuns === "number" && typeof body.dbInit.flightsCollapsed === "number", "the init stats did not ride out — a burst that doubles again could not name itself");
  assert.deepEqual(body.reports, [], "a degraded answer must not invent ledger rows");
});

await check("source pins: both flight slots clear on failure, the door carries the ring, and the key check is untouched", async () => {
  const dbSrc = readFileSync(new URL("../src/lib/db.ts", import.meta.url), "utf8");
  assert.match(dbSrc, /ringPush\("db-init-failed"[^;]*;\s*\n\s*d1InitFlight = null;/, "the D1 flight slot is not cleared where the flight fails");
  assert.match(dbSrc, /ringPush\("db-init-failed"[^;]*;\s*\n\s*localFlight = null;/, "the local flight slot is not cleared where the flight fails");
  const logSrc = readFileSync(new URL("../src/lib/error-log.ts", import.meta.url), "utf8");
  assert.ok(logSrc.indexOf('ringPush(') < logSrc.indexOf('await import("./db")'), "logError touches the database before the ring — the old order was the muteness");
  const routeSrc = readFileSync(new URL("../src/app/api/diagnostics/video-report/route.ts", import.meta.url), "utf8");
  assert.match(routeSrc, /serverRing: ringSnapshot\(\)/, "the door stopped carrying the ring");
  assert.match(routeSrc, /dbInit: dbInitStats\(\)/, "the door stopped carrying the init stats");
  assert.match(routeSrc, /createHash\("sha256"\)\.update\(key\)\.digest\("hex"\) !== READ_KEY_HASH/, "the key challenge changed shape — the courier's auth pin must be re-checked by hand");
});

await check("courier pins: the lift counts the ring, and a ring-only window is never suppressed", async () => {
  const wf = readFileSync(new URL("../.github/workflows/diagnostics-inbox.yml", import.meta.url), "utf8");
  assert.match(wf, /get\("serverRing"\)/, "the courier stopped extracting the ring from the door's answer");
  assert.match(wf, /if \[ "\$count" = "0" \] && \[ "\$ring" = "0" \]; then exit 0; fi/, "the empty-lift gate ignores the ring: an incident with no device reports would exit silently again");
  assert.ok(wf.includes(`if ! grep -q '[^[:space:]]' /tmp/inbox.md; then`), "the empty-comment test changed shape — re-pin it by hand");
  assert.ok(!wf.includes(`if [ "$skipped" = "$count" ]`), "the skipped-everything short-circuit is back — it suppresses ring-only lifts");
  assert.ok(wf.indexOf("ring-only") > -1, "the comment explaining why the short-circuit must stay gone is missing");
  assert.match(wf, /while \[ "\$eattempt" -lt 6 \]; do/, "the errors ladder fell back under six attempts — r237's lift lost the deploy-minute witness to a four-rung ladder");
  assert.match(wf, /\[ "\$eattempt" -lt 6 \] && sleep 60/, "the errors ladder's spacing changed — re-pin by hand");
});

console.log(failures === 0 ? "\ndb-init: all checks passed" : `\ndb-init: ${failures} check(s) FAILED`);
process.exit(failures === 0 ? 0 : 1);
