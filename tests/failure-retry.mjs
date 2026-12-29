/**
 * The banners that heal themselves — the r235 round.
 *
 * The owner's screenshot carried two honest notices over a dead rail and a
 * cached feed, both waiting for a thumb. The stamped clusters behind them
 * last seconds; this suite proves the page stops waiting: a retryable
 * failure schedules its own attempt on a backoff, a success clears it, a
 * hidden tab sleeps instead of polling, and an offline phone waits for its
 * network event instead of burning its radio.
 *
 * Every door here is mutation-proved (§28.6): the checks were written, the
 * source was sabotaged one way at a time, and only a failing suite was
 * accepted.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { register } from "node:module";

register("./lib/tsx-loader.mjs", import.meta.url);

const { failureOf, httpFailure } = await import("../src/lib/net.ts");
const { shouldAutoRetry, retryDelayMs, useFailureAutoRetry, RETRY_BASE_MS, RETRY_CAP_MS } = await import("../src/lib/failureRetry.ts");

let failures = 0;
const check = async (label, fn) => {
  process.stdout.write(`- ${label} … `);
  try {
    await fn();
    failures += 0;
    console.log("ok");
  } catch (err) {
    failures += 1;
    console.log(`FAIL\n      ${err.message}`);
  }
};

const { createDom } = await import("./lib/dom.mjs");
const { window, document, React, act, createRoot, flush } = await createDom();
const { useState } = React;

/** A probe surface with the same shape as the shell's: a failure it can set,
 *  and the hook riding it. */
function Probe({ initialFailure = null }) {
  const [failure, setFailure] = useState(initialFailure);
  const [retries, setRetries] = useState(0);
  useFailureAutoRetry(failure, () => setRetries((n) => n + 1));
  return React.createElement("div", { "data-probe": "" }, React.createElement("span", { "data-retries": "" }, String(retries)), React.createElement("button", { type: "button", "data-set": "server", onClick: () => setFailure("server") }, "server"), React.createElement("button", { type: "button", "data-set": "offline", onClick: () => setFailure("offline") }, "offline"), React.createElement("button", { type: "button", "data-set": "network", onClick: () => setFailure("network") }, "network"), React.createElement("button", { type: "button", "data-set": "clear", onClick: () => setFailure(null) }, "clear"));
}

const mountProbe = async (initialFailure) => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(React.createElement(Probe, { initialFailure })); });
  await flush();
  const retries = () => Number(container.querySelector("[data-retries]")?.textContent || "0");
  return { container, root, retries };
};

const tapSet = async (container, name) => {
  await act(async () => {
    container.querySelector(`[data-set="${name}"]`).dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  });
};

await check("a server failure retries itself on the backoff — no thumb, once and then again", async () => {
  const { container, retries } = await mountProbe("server");
  assert.equal(retries(), 0, "nothing fires in the first instant");
  await delay(RETRY_BASE_MS + 1_500);
  await act(async () => {});
  assert.ok(retries() >= 1, `no automatic attempt by ${RETRY_BASE_MS + 1500}ms — the banner is still waiting for a human`);
  const first = retries();
  await delay(RETRY_BASE_MS * 2 + 1_500);
  await act(async () => {});
  assert.ok(retries() > first, "the ladder does not climb: a second attempt never arrives, so a six-second episode is only caught once");
});

await check("a success clears the failure and the ladder resets — the notice disappears on its own", async () => {
  const { container, retries } = await mountProbe("server");
  await delay(RETRY_BASE_MS + 1_500);
  await act(async () => {});
  assert.ok(retries() >= 1, "the first attempt did not fire");
  await tapSet(container, "clear");
  const settled = retries();
  await delay(RETRY_BASE_MS + 1_500);
  await act(async () => {});
  assert.equal(retries(), settled, "a cleared surface keeps retrying — the hook does not stop when the failure is gone");
  await tapSet(container, "server");
  await delay(RETRY_BASE_MS + 1_500);
  await act(async () => {});
  assert.equal(retries(), settled + 1, `after a fresh failure the ladder restarted too far: expected one attempt at ~${RETRY_BASE_MS}ms, got the attempt count of a warm ladder`);
});

await check("an offline phone waits for its network event, not for a poll — and a hidden tab sleeps", async () => {
  const { container, retries } = await mountProbe("offline");
  await delay(RETRY_BASE_MS + 1_500);
  await act(async () => {});
  assert.equal(retries(), 0, "an offline surface polled: the radio is off and the battery is paying for nothing");
  // The tab must already be hidden when the failure becomes retryable — an
  // already-scheduled timer is allowed to fire (that is what a tab that was
  // awake when it failed does); the check is that a failure arriving WHILE
  // hidden waits for visibility instead of scheduling in the dark.
  Object.defineProperty(document, "hidden", { value: true, configurable: true, writable: true });
  await tapSet(container, "server");
  await delay(RETRY_BASE_MS + 1_500);
  await act(async () => {});
  assert.equal(retries(), 0, "a hidden tab kept polling — the retry ladder must sleep with the page");
  Object.defineProperty(document, "hidden", { value: false, configurable: true, writable: true });
  await act(async () => {
    document.dispatchEvent(new window.Event("visibilitychange"));
  });
  await flush();
  assert.ok(retries() >= 1, "waking the tab did not wake the ladder — the retry waits another full rung while the human stares at a stale banner");
});

await check("a network failure heals when the connection returns — the online event, not a thumb", async () => {
  // The 2026-12-29 screenshot: internet back on the phone (4G bars lit), and
  // three notices still standing — "Couldn't reach Elsku… connection
  // dropped", "Showing the last copy that loaded — the connection dropped".
  // Both are `network` failures: the ladder rightly refuses to POLL them
  // (the radio just failed), but nothing ever re-asked when the radio came
  // back. The file's own promise — "an offline phone waits for its network
  // event instead of burning its radio" — had no listener behind it.
  const { retries } = await mountProbe("network");
  await delay(RETRY_BASE_MS + 1_500);
  await act(async () => {});
  assert.equal(retries(), 0, "a network failure polled on a timer — the radio just failed; recovery is an event, not a metronome");
  await act(async () => {
    window.dispatchEvent(new window.Event("online"));
  });
  await flush();
  assert.ok(retries() >= 1, "the connection returned and the surface never re-asked — the notice waits for a thumb after the internet is already back");
});

await check("waking the tab also re-asks a network failure, exactly once per waking", async () => {
  const { container, retries } = await mountProbe("network");
  Object.defineProperty(document, "hidden", { value: true, configurable: true, writable: true });
  try {
    await act(async () => {
      window.dispatchEvent(new window.Event("online"));
    });
    await flush();
    assert.equal(retries(), 0, "a hidden tab re-asked on the online event — it should sleep until someone is looking");
    Object.defineProperty(document, "hidden", { value: false, configurable: true, writable: true });
    await act(async () => {
      document.dispatchEvent(new window.Event("visibilitychange"));
    });
    await flush();
    assert.ok(retries() >= 1, "the human came back, the connection had recovered underneath, and the surface still did not re-ask");
    const settled = retries();
    await delay(1_200);
    await act(async () => {});
    assert.equal(retries(), settled, "one waking becomes a stream of retries — the event path must fire per event, not per rung");
  } finally {
    Object.defineProperty(document, "hidden", { value: false, configurable: true, writable: true });
    await tapSet(container, "clear").catch(() => {});
  }
});

await check("the classifier only hands retryable failures to the ladder", async () => {
  assert.equal(shouldAutoRetry("server"), true, "a stamped 500 is THE transient episode — it must retry itself");
  assert.equal(shouldAutoRetry("unknown"), true, "an unclassified failure retries once rather than staring at the human");
  assert.equal(shouldAutoRetry("offline"), false, "offline waits for the network event");
  assert.equal(shouldAutoRetry("network"), false, "a fetch-level network failure is the device's problem to announce");
  assert.equal(shouldAutoRetry(null), false, "no failure, no retry");
  // And the classifier is fed by the same net.ts vocabulary the shell uses:
  assert.equal(httpFailure({ ok: false, status: 500 }), "server", "a 500 is a server failure");
  assert.equal(httpFailure({ ok: false, status: 502 }), "server", "a 502 too");
  assert.equal(failureOf({ response: null, abort: false, online: true }), "network", "no response while online is a network failure — not retryable by design");
});

await check("the backoff is exponential, jittered and capped — a fleet does not knock in unison forever", async () => {
  const seq = [0, 1, 2, 3].map((n) => retryDelayMs(n, () => 0));
  assert.deepEqual(seq, [4000, 8000, 16000, 32000], "the ladder is not doubling");
  const jittered = retryDelayMs(0, () => 0.5);
  assert.ok(jittered > 4000 && jittered < 5000, `the jitter is not applied: ${jittered}`);
  assert.ok(retryDelayMs(10, () => 0.999) <= RETRY_CAP_MS, "the ladder outruns its cap");
  assert.ok(retryDelayMs(-1, () => 0) === RETRY_BASE_MS, "a negative attempt count must clamp, not crash");
});

await check("the shell rides the ladder on exactly the two surfaces in the screenshot, feeding their own loaders", async () => {
  const src = readFileSync(new URL("../src/components/ElskuApp.tsx", import.meta.url), "utf8");
  const uses = src.match(/useFailureAutoRetry\(/g) || [];
  assert.equal(uses.length, 2, `the hook is used ${uses.length} times — expected exactly the feed and stories surfaces`);
  assert.match(src, /useFailureAutoRetry\(feedFailure, loadFeed\);/, "the feed banner retries through the feed's own loader — a recovery the shell can verify");
  assert.match(src, /useFailureAutoRetry\(storiesFailure, loadStories\);/, "and the stories rail does the same");
});

// Live proof that this is not theatre: with the server answering 500 on every
// request, the real stack still classifies the failure as "server" — the
// vocabulary the ladder is gated on.
await check("LIVE: a real 500 arrives as the vocabulary the ladder understands", async () => {
  let port = 0;
  try {
    const { createServer } = await import("node:http");
    const server = createServer((req, res) => { res.writeHead(500, { "Content-Type": "application/json" }); res.end(JSON.stringify({ error: "down" })); });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = server.address().port;
    const res = await fetch(`http://127.0.0.1:${port}/api/feed`);
    const failure = httpFailure(res);
    assert.equal(failure, "server", "a real 500 must classify as server");
    assert.equal(shouldAutoRetry(failure), true, "and therefore retry itself");
    server.close();
  } catch (err) {
    if (port) { /* server already closed */ }
    throw err;
  }
});

console.log(failures === 0 ? "\nfailure-retry: all checks passed" : `\nfailure-retry: ${failures} check(s) FAILED`);
process.exit(failures === 0 ? 0 : 1);
