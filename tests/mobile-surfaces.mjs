// Mobile surfaces: long modals must BE phone surfaces, not desktop cards
// shrunk onto a phone.
//
// Reported from a phone, editing a profile: the sheet was a small centred
// card floating in backdrop margins (`items-center` + `p-4` + `my-8`), the
// BACKDROP carried `overflow-y-auto` — the classic clipped-top trap where the
// first fields sit above the scrollport and can never be reached — and the
// billing row held two `flex-1` inputs side by side. `flex-1` shrinks only to
// the intrinsic width (`min-width: auto`), so on a 360px screen "Country" was
// pushed clean off the right edge.
//
// The contract pinned here, for every long modal in the shell:
//   * phones get the bottom sheet the rest of the app uses — full width,
//     rounded top, sheet-internal scroll (`items-end` + `max-h-full` +
//     `overflow-y-auto` on the sheet, never on the backdrop);
//   * desktop keeps the centred card, capped at 90vh, same internal scroll;
//   * rows of inputs stack on phones and go side by side only from `sm:` up,
//     with `min-w-0` so a flex/grid child can always shrink to its column.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const appSource = await readFile(new URL("../src/components/ElskuApp.tsx", import.meta.url), "utf8");

let checks = 0;
let failures = 0;
const check = (label, fn) => {
  checks += 1;
  try {
    fn();
    console.log(`  ok  ${label}`);
  } catch (err) {
    failures += 1;
    console.log(`  FAIL  ${label}\n        ${err.message}`);
  }
};

check("the profile sheet is a phone bottom sheet with internal scroll", () => {
  assert.match(
    appSource,
    /rounded-t-3xl sm:rounded-2xl border p-5 space-y-3 max-h-full sm:max-h-\[90vh\] overflow-y-auto/,
    "the profile form is not a scrollable bottom sheet on phones"
  );
  // Docked to the bottom on phones, containing its own clicks, AND dismissing
  // only when the tap lands on the backdrop itself. The old `onClick={onClose}` shape is pinned out on
  // purpose: it closed the sheet on any bubbled descendant click, which is how
  // a tap on Save inside the crop editor used to unmount the whole profile
  // sheet. See tests/crop-editor-ssr.mjs.
  assert.match(
    appSource,
    /flex items-end sm:items-center justify-center p-0 sm:p-4"\s+onClick=\{\(e\) => \{\s+e\.stopPropagation\(\);\s+if \(e\.target === e\.currentTarget\) onClose\(\);/,
    "the backdrop must dock the sheet to the bottom on phones and dismiss only on its own clicks"
  );
});

check("the clipped-top trap is gone: no scrolling backdrop behind a centred card", () => {
  assert.ok(
    !/items-center justify-center p-4 overflow-y-auto/.test(appSource),
    "a centred card on a scrolling backdrop is back — its top is unreachable on a phone"
  );
});

check("input rows stack on phones and shrink inside their column", () => {
  assert.match(appSource, /grid gap-2 sm:grid-cols-2/, "the billing row must stack below sm");
  const shrinkable = (appSource.match(/w-full min-w-0 rounded-xl/g) || []).length;
  assert.ok(shrinkable >= 2, `expected both billing inputs to carry min-w-0, found ${shrinkable}`);
});

check("the sheet pattern is the shell's pattern, not a one-off", () => {
  const sheets = (appSource.match(/items-end sm:items-center justify-center p-0 sm:p-4/g) || []).length;
  assert.ok(sheets >= 2, `only ${sheets} bottom-sheet backdrop(s): the composer and the profile form must share the pattern`);
});

console.log(`\n${checks - failures}/${checks} mobile-surface checks passed`);
if (failures > 0) process.exit(1);
