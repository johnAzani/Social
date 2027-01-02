/**
 * Circle card text limits on the Circles directory page.
 *
 * A Circle name had NO line limit on its card: long names wrapped to
 * two or three lines and shoved the category/visibility badges around
 * the row, so no two cards aligned. The description was already capped
 * at two lines (line-clamp-2) and stays that way.
 *
 * The caps now are:
 *   - name:        2 lines (line-clamp-2), ellipsis beyond that; the
 *                  full name rides along as the title so nothing is
 *                  lost — and tapping the card opens the Circle, where
 *                  the name shows in full
 *   - description: 2 lines (line-clamp-2) — and the clamp must APPLY:
 *                  it previously shared the element with display:block,
 *                  and the two display values fight; when block wins,
 *                  -webkit-box (which line-clamp needs) is overridden
 *                  and the full paragraph renders (2027-01-02: an
 *                  8-line description on a production card)
 *
 * The name span lives inside a flex-wrap badge row, so the clamp needs
 * min-w-0 to actually shrink-and-truncate instead of overflowing.
 *
 * Run: npm run test:circle-card-text   (source pins; no server needed)
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const HUB = readFileSync(new URL("../src/components/CirclesHub.tsx", import.meta.url), "utf8");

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

console.log("\nCircle card text limits");

check("the card name is capped at two lines", () => {
  assert.match(
    HUB,
    /<span[^>]*line-clamp-2[^>]*>\{circle\.name\}<\/span>/,
    "the directory-card name must never exceed two lines"
  );
});

check("the clamp can actually shrink inside the badge row (min-w-0)", () => {
  assert.match(
    HUB,
    /className="[^"]*min-w-0[^"]*line-clamp-2[^"]*"/,
    "without min-w-0 a flex item refuses to shrink and line-clamp cannot truncate"
  );
});

check("the full name survives as the title attribute", () => {
  assert.match(
    HUB,
    /<span[^>]*title=\{circle\.name\}[^>]*>\{circle\.name\}<\/span>/,
    "a clamped name must keep its full text reachable"
  );
});

check("the description keeps its two-line cap — without a display class to defeat it", () => {
  assert.match(
    HUB,
    /line-clamp-2[^>]*>\{circle\.description \|\| policyDescription\(circle\)\}<\/span>/,
    "description must stay capped at two lines"
  );
  const descIdx = HUB.indexOf("policyDescription(circle)");
  assert.ok(descIdx >= 0, "description render not found");
  const descTag = HUB.slice(HUB.lastIndexOf("<span", descIdx), descIdx);
  assert.match(descTag, /line-clamp-2/, "the description span itself must carry the clamp");
  assert.doesNotMatch(
    descTag,
    /\bblock\b/,
    "display:block overrides line-clamp's -webkit-box when it wins the cascade — the full text then renders unclamped"
  );
});

console.log(`\n  ${passed} passed, ${failed} failed`);
if (failed > 0) {
  console.log("\nCIRCLE CARD TEXT BROKEN");
  process.exit(1);
}
console.log("\nCIRCLE CARD TEXT VERIFIED");
