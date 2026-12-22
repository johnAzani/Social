/**
 * The feed stopped aborting itself — the r237 round.
 *
 * Every pulse digest on every build carried `GET /api/feed AbortError` at
 * ~200-270ms. Not the network: loadFeed opened by aborting its own in-flight
 * load, so a poll tick or a retry-ladder attempt landing mid-flight killed a
 * request a fifth of a second in — radio spent for nothing, and an error line
 * in the diary that reads as failure and is bookkeeping. The messages loader
 * already aborted only on switch or force; the feed now joins its own
 * in-flight load instead of killing it, and cancels only across keys (a tab
 * the reader left is radio spent on posts they will not see).
 *
 * Run: npm run test:feed-flight   (no server needed)
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runFlight } from "../src/lib/feedFlight.ts";
import { mergeFeedRefreshInVisibleOrder } from "../src/lib/feed-order.ts";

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

/** A start fn that behaves like a fetch: honouring a real AbortController. */
const makeStart = (log) => (registerCancel) => {
  const controller = new AbortController();
  registerCancel(() => controller.abort());
  log.starts += 1;
  log.signals.push(controller.signal);
  return new Promise((resolve, reject) => {
    const t = setTimeout(resolve, 40);
    controller.signal.addEventListener("abort", () => {
      clearTimeout(t);
      log.aborts += 1;
      reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
    });
  });
};

await check("a re-trigger on the SAME key joins the in-flight load — one request, not an abort", async () => {
  const slot = { current: null };
  const log = { starts: 0, aborts: 0, signals: [] };
  const p1 = runFlight(slot, "feed/home/foryou", makeStart(log));
  const p2 = runFlight(slot, "feed/home/foryou", makeStart(log));
  assert.equal(p1, p2, "the second caller got a different promise — it started a second flight");
  await Promise.all([p1, p2]);
  assert.equal(log.starts, 1, `the same key started ${log.starts} requests — the re-trigger did not join`);
  assert.equal(log.aborts, 0, "joining our own in-flight load aborted it anyway");
});

await check("a DIFFERENT key cancels the in-flight load — a tab the reader left stops spending radio", async () => {
  const slot = { current: null };
  const log = { starts: 0, aborts: 0, signals: [] };
  const p1 = runFlight(slot, "feed/home/foryou", makeStart(log));
  const p2 = runFlight(slot, "feed/home/following", makeStart(log));
  assert.notEqual(p1, p2, "a key change must not join the stale tab's flight");
  const r = await Promise.allSettled([p1, p2]);
  assert.equal(r[0].status, "rejected", "the stale flight was not cancelled");
  assert.equal(r[0].reason.name, "AbortError", "the stale flight died of something other than its own abort");
  assert.equal(r[1].status, "fulfilled", "the new key's flight must land");
  assert.equal(log.aborts, 1, "exactly the stale request should be aborted");
});

await check("a settled flight clears its slot — the next trigger is a real request again", async () => {
  const slot = { current: null };
  const log = { starts: 0, aborts: 0, signals: [] };
  await runFlight(slot, "feed/home/foryou", makeStart(log));
  assert.equal(slot.current, null, "the slot still holds a settled flight — every later trigger would join a ghost");
  await runFlight(slot, "feed/home/foryou", makeStart(log));
  assert.equal(log.starts, 2, "after settling, the same key must fetch again");
});

await check("a FAILED flight clears its slot too, and every joiner feels the failure", async () => {
  const slot = { current: null };
  const start = (registerCancel) => {
    registerCancel(() => {});
    return Promise.reject(new Error("500"));
  };
  const p1 = runFlight(slot, "feed/home/foryou", start);
  const p2 = runFlight(slot, "feed/home/foryou", start);
  const r = await Promise.allSettled([p1, p2]);
  assert.equal(r[0].status, "rejected");
  assert.equal(r[1].status, "rejected", "a joiner of a failed flight must feel the failure, not hang");
  assert.equal(slot.current, null, "a failed flight left its slot poisoned — the retry ladder would join a ghost forever");
  const log = { starts: 0, aborts: 0, signals: [] };
  await runFlight(slot, "feed/home/foryou", makeStart(log));
  assert.equal(log.starts, 1, "after a failure the same key must be able to try again");
});

await check("a ranked refresh updates visible rows without moving their current positions", async () => {
  const current = [
    { id: "post-a", like_count: 0 },
    { id: "post-b", like_count: 2 },
    { id: "post-c", like_count: 4 },
  ];
  const reranked = [
    { id: "post-b", like_count: 3 },
    { id: "post-a", like_count: 1 },
    { id: "post-new", like_count: 0 },
  ];
  const merged = mergeFeedRefreshInVisibleOrder(current, reranked);
  assert.deepEqual(merged.map((post) => post.id), ["post-a", "post-b", "post-c", "post-new"]);
  assert.equal(merged[0].like_count, 1, "fresh interaction data should still update in place");
  assert.equal(merged[1].like_count, 3, "the incoming response should refresh current rows");
  assert.equal(merged[2].like_count, 4, "a post outside the refreshed ranking window stays in this session");
});

await check("a cold feed adopts the server's ranked order", async () => {
  const incoming = [{ id: "post-b" }, { id: "post-a" }];
  assert.deepEqual(mergeFeedRefreshInVisibleOrder([], incoming), incoming);
});

await check("loadFeed holds same-view order and caches the fresh ranking for a later view", async () => {
  const app = readFileSync(new URL("../src/components/ElskuApp.tsx", import.meta.url), "utf8");
  assert.match(app, /sameFeedContext = feedOrderKeyRef\.current === feedOrderKey/);
  assert.match(app, /feedInteractionRevisionRef\.current \+= 1/, "an interaction during an in-flight feed load is not detected");
  assert.match(app, /sameFeedContext \|\| feedInteractionRevisionRef\.current !== interactionRevisionAtStart/);
  assert.match(app, /landingOnPublishedPost \|\| !preserveCurrentOrder[\s\S]*?mergeFeedRefreshInVisibleOrder\(current, page\)/);
  assert.match(app, /cacheSet\(cacheKey, page\)/, "the latest server ranking should be cached for the next feed session");
});

await check("source pins: the feed routes through the slot, the bare self-abort is gone, the messages loader keeps its discipline", async () => {
  const app = readFileSync(new URL("../src/components/ElskuApp.tsx", import.meta.url), "utf8");
  assert.match(app, /return runFlight\(feedFlightRef\.current, flightKey/, "loadFeed no longer routes through the flight slot");
  assert.ok(!app.includes("feedAbortRef"), "the bare feed abort ref survived — the self-abort can come back through it");
  assert.match(app, /if \(switching \|\| opts\?\.force\) msgsAbortRef\.current\?\.abort\(\);/, "the messages loader's switch-or-force discipline changed — it was the correct shape all along");
  const lib = readFileSync(new URL("../src/lib/feedFlight.ts", import.meta.url), "utf8");
  assert.match(lib, /if \(cur && cur\.key === key\) return cur\.promise;/, "the join is gone");
  assert.match(lib, /if \(cur\) cur\.cancel\(\);/, "the cross-key cancel is gone");
  assert.match(lib, /if \(slot\.current && slot\.current\.promise === promise\) slot\.current = null;/, "the settle-clear is gone");
});

console.log(failures === 0 ? "\nfeed-flight: all checks passed" : `\nfeed-flight: ${failures} check(s) FAILED`);
process.exit(failures === 0 ? 0 : 1);
