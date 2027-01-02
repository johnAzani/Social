/**
 * Social actions must never fail in silence.
 *
 * Audit (2027-01-02): the post interact handler optimistically patches
 * like/repost/bookmark and rolls back on failure — but only repost ever
 * told the reader. A dropped like request un-hearted the post with no
 * explanation; a refused bookmark quietly un-saved; a failed vote did
 * nothing at all, anywhere. And success never reconciled: the server
 * returns the authoritative `{ active }` toggle state on every interact,
 * but only repost read it — a tap whose first request died in transit
 * (and may still have landed) could leave the button inverted until the
 * next reload.
 *
 * The same class of gap, one surface each:
 *   - comment like: an HTTP refusal (not a drop) never rolled back — the
 *     optimistic heart stuck until the sheet reloaded;
 *   - the profile Follow button: fire-and-forget fetch + reload, so an
 *     offline tap spun and changed nothing, saying nothing;
 *   - the data-saver toggle: rollback handled a dropped request but not
 *     an HTTP refusal — the UI claimed a setting the server never stored.
 *
 * Sound already, kept as the pattern: follow from onboarding and from
 * the suggestions rail (pending state, refusal toast, cleanup), comment
 * edit (toast + reload), saveProfileFlags (reconcile from the server).
 *
 * Layers: source pins — these handlers are client state machines a
 * headless API test cannot tap, and the repo's standing style pins the
 * failure copy exactly so a refactor cannot quietly re-silence them.
 *
 * Run: npm run test:social-actions   (no server needed)
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const appSrc = readFileSync(new URL("../src/components/ElskuApp.tsx", import.meta.url), "utf8");
const sheetSrc = readFileSync(new URL("../src/components/CommentsSheet.tsx", import.meta.url), "utf8");

let passed = 0;
let failed = 0;
function check(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`  FAIL  ${name}\n        ${String(err?.message || err).split("\n").join("\n        ")}`);
  }
}

console.log("\nPost interact: every action reports its own failure");

check("a dropped like/bookmark/vote tells the reader instead of silently un-toggling", () => {
  assert.match(appSrc, /Couldn't like — check your connection/, "like drops must name themselves");
  assert.match(appSrc, /Couldn't save — check your connection/, "bookmark drops must name themselves");
  assert.match(appSrc, /Vote didn't go through — check your connection/, "vote drops must name themselves");
});

check("a refused like/bookmark/vote speaks the server's reason, like repost always did", () => {
  assert.match(appSrc, /Couldn't like — try again/, "like refusals need a fallback line");
  assert.match(appSrc, /Couldn't save — try again/, "bookmark refusals need a fallback line");
  assert.match(appSrc, /Vote didn't go through — try again/, "vote refusals need a fallback line");
});

check("a successful toggle reconciles with the server's authoritative state", () => {
  assert.match(appSrc, /liked: active/, "like must settle on the server's active flag, not the optimistic guess");
  assert.match(appSrc, /bookmarked: active/, "bookmark must settle on the server's active flag");
  assert.match(appSrc, /reposted: active/, "repost must settle on the server's active flag too");
});

console.log("\nThe other three surfaces in the same audit");

check("a refused comment like rolls back and says so, like a dropped one does", () => {
  assert.match(sheetSrc, /Couldn't like that comment — check your connection/, "a dropped comment-like must say so");
  assert.match(sheetSrc, /Couldn't like that comment — try again/, "a refused comment-like must roll back and say so");
});

check("the profile Follow button reports failure instead of changing nothing silently", () => {
  assert.match(appSrc, /Couldn't follow — check your connection/, "an offline follow tap must explain itself");
  assert.match(appSrc, /Couldn't follow — try again/, "a refused follow must explain itself");
});

check("the data-saver toggle rolls back on an HTTP refusal, not only on a network drop", () => {
  assert.match(
    appSrc,
    /const toggleDataSaver[\s\S]{0,1400}?res\.ok/,
    "fetch resolving with a 4xx/5xx is still a refusal — the optimistic flip must not survive it"
  );
});

console.log(`\n  ${passed} passed, ${failed} failed`);
if (failed > 0) {
  console.log("\nSOCIAL ACTIONS BROKEN");
  process.exit(1);
}
console.log("\nSOCIAL ACTIONS VERIFIED");
