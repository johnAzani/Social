/**
 * A transient storage blip is retried once and confessed — never thrown.
 *
 * Read out of the inbox the way every round must (DEVICE-KNOWLEDGE §0). A
 * CPH2217 on build `44c2fff`, 2026-12-19 09:53:42, measured its own clip:
 *
 *     ranges: head:500 cr=null ar=null, tail:500 cr=null ar=null,
 *             nocache:206 cr=bytes 0-99/1648543 ar=bytes
 *
 * Two ranged reads of the same clip answered 500 with no Content-Range and no
 * Accept-Ranges, while a cache-busted range of that same clip answered 206 —
 * and the next report, thirty seconds later, measured 206/206/206. The clip
 * still painted (24 frames, 0 dropped), so this phone recovered; the head and
 * tail ranges are the two requests a player makes FIRST, so a worse radio gets
 * a clip that never starts.
 *
 * The cause was an unguarded `await bucket.get(…)` in the media route: a
 * transient R2/network failure escaped the handler and Next answered a bare
 * 500 — the one status that tells a player "do not ask again".
 *
 * Pinned here: the read retries exactly once, never throws out, does not spend
 * a retry on an object that is simply not there, asks for the exact slice, and
 * is bounded so a caller cannot turn a blip into a stall. And the route answers
 * 503 + Retry-After with the range contract's own header still on it, writes
 * the failure to the error ledger, and keeps 404 for a missing object.
 *
 * Run: npm run test:media-resilience   (no server needed)
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";

register("./lib/tsx-loader.mjs", import.meta.url);

const { readR2Object } = await import("../src/lib/r2-read.ts");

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

const BYTES = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]).buffer;
/** A bucket whose first `failures` reads throw, then answers. */
const flaky = (failures, name = "InternalError", message = "r2 get failed") => {
  const calls = [];
  return {
    calls,
    get: async (key, opts) => {
      calls.push({ key, opts });
      if (calls.length <= failures) throw Object.assign(new Error(message), { name });
      return { arrayBuffer: async () => BYTES };
    },
  };
};

await check("a read that blips once is retried, and the person never sees it", async () => {
  const bucket = flaky(1);
  const res = await readR2Object(bucket, "med_02f76d8f.mp4", undefined, { retryMs: 1 });
  assert.equal(res.ok, true, "the second attempt succeeded, so the answer is the bytes");
  assert.equal(res.attempts, 2, "and it took two attempts — the retry is real, not decorative");
  assert.equal(bucket.calls.length, 2);
  assert.equal(res.data, BYTES, "the same bytes a healthy read would have returned");
});

await check("a read that keeps blipping gives up honestly, and never throws out of the helper", async () => {
  const bucket = flaky(99, "ServiceUnavailable", "upstream connect error");
  const res = await readR2Object(bucket, "med_x.mp4", undefined, { retryMs: 1 });
  assert.equal(res.ok, false);
  assert.equal(res.attempts, 2, "one retry, not a loop: two more asks is a stall the person can feel");
  assert.match(res.error, /^ServiceUnavailable: upstream connect error/, `the failure names itself, got ${res.error}`);
  assert.ok(!res.missing, "and it is a failure, not a missing object — the caller answers a different status for each");
});

await check("an object that is not there is an answer, not a failure — and costs no retry", async () => {
  const calls = [];
  const bucket = {
    get: async (key) => {
      calls.push(key);
      return null;
    },
  };
  const res = await readR2Object(bucket, "med_gone.mp4", undefined, { retryMs: 1 });
  assert.equal(res.ok, false);
  assert.equal(res.missing, true, "a 404 is the honest answer, and it must stay a 404");
  assert.equal(calls.length, 1, "retrying a thing that is not there only spends the person's radio");
});

await check("a ranged read asks for exactly the slice the player asked for", async () => {
  const bucket = flaky(0);
  await readR2Object(bucket, "med_tail.mp4", { start: 1648479, end: 1648542 }, { retryMs: 1 });
  assert.deepEqual(bucket.calls[0].opts, { range: { offset: 1648479, length: 64 } }, "the moov atom at the tail, byte-exact");
  const whole = flaky(0);
  await readR2Object(whole, "med_all.mp4", undefined, { retryMs: 1 });
  assert.equal(whole.calls[0].opts, undefined, "and a whole GET asks for the whole object, unchanged");
});

await check("the retry is bounded, so no caller can turn a blip into a stall", async () => {
  const bucket = flaky(99);
  const res = await readR2Object(bucket, "med_x.mp4", undefined, { tries: 99, retryMs: 0 });
  assert.ok(res.attempts <= 4, `${res.attempts} attempts; the helper caps itself at four whatever the caller asks for`);
});

await check("the media route reads through the helper, and its failure is a 503 that says ask again", async () => {
  const src = readFileSync("src/app/api/media/[id]/route.ts", "utf8");
  assert.match(src, /readR2Object\(MEDIA_BUCKET as unknown as R2ishBucket, key, range \?\? undefined\)/, "the route's R2 read goes through the helper — no unguarded get left");
  assert.ok(!/await bucket\.get\(/.test(src), "and the bare `await bucket.get(…)` that let a blip escape as a 500 is gone");
  assert.match(src, /status: 503, headers: \{ \.\.\.headers, "Retry-After": "1" \}/, "an exhausted read is a 503 with Retry-After: ask again, not do not ask again");
  assert.match(src, /\.\.\.headers, "Retry-After"/, "and the answer still wears Accept-Ranges, because the range contract is not a fair-weather promise");
  assert.match(src, /void logError\(\{\s*\n\s*source: "request",\s*\n\s*message: `media read failed after \$\{read\.attempts\} attempt\(s\) for \$\{id\}: \$\{read\.error\}`/, "the failure is written to the error ledger, with its attempt count and its own name");
  assert.match(src, /read\.missing[\s\S]{0,120}status: 404/, "a missing object is still a 404, and is not retried into a 503");
});

await check("the disease is written down where the next round will read it first", async () => {
  const dk = readFileSync("docs/DEVICE-KNOWLEDGE.md", "utf8");
  assert.match(dk, /head:500 cr=null ar=null/, "§0's ritual found this in the inbox, and the measurement itself is recorded — a status code alone is a rumour");
  assert.match(dk, /## 24\./, "with its own section, so the next reader knows a 500 here was once a thrown exception");
});

console.log(
  failed
    ? `\n${passed}/${passed + failed} media-resilience checks passed\nMEDIA RESILIENCE BROKEN`
    : `\n${passed}/${passed + failed} media-resilience checks passed\nMEDIA RESILIENCE VERIFIED`
);
process.exit(failed ? 1 : 0);
