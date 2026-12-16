// The overlay invariant, swept across EVERY component — not just the shell.
//
// The crop editor closed on Save because it was rendered inside the profile
// sheet's click-to-dismiss backdrop, outside the one element that stopped
// propagation. That was not a profile-sheet bug; it was a shape the whole app
// used. The sweep after the fix found 18 more full-screen roots that dismissed
// on any bubbled click (comments, group info, events, polls, store, QR, the ad
// sheet, the APK update dialog and six chat dialogs) and 6 more full-screen
// overlays that let every tap escape to whatever hosted them.
//
// Two invariants make the shape impossible, and they are independent — either
// one alone would have prevented the reported bug:
//
//   A. Every full-screen root CONTAINS its own clicks (stopPropagation), so no
//      tap inside an overlay can ever reach a host behind it.
//   B. A full-screen root that dismisses does so only when the tap landed on the
//      root itself (e.target === e.currentTarget), so no descendant — contained
//      or not — can close a dialog by being used.
//
// Because both hold everywhere, WHERE an overlay is rendered stops being able to
// break it: nesting one inside a dismissible backdrop is now harmless, which is
// why this suite checks the roots rather than trying to parse every JSX subtree.
//
// Two allowlists, both required to stay alive (a stale entry is a hole that
// looks like a decision):
//   LAYOUT_PANES — full-screen responsive panes that are not dialogs.
//   VIEWERS      — surfaces where tapping anywhere to dismiss IS the feature.
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const LAYOUT_PANES = [
  // The chat pane: full-screen on a phone, inline from sm up. Not a dialog, and
  // it must keep letting clicks reach the app shell around it.
  { match: "overscroll-none sm:static", why: "WhatsAppChat's responsive chat pane" },
];

const VIEWERS = [
  { match: "closeStoryFeed", why: "the story viewer: tap anywhere to leave the story" },
  { match: "setAvatarLightbox", why: "the photo viewer: tap anywhere to close the photo" },
  { match: "setViewerItem", why: "the profile media viewer: tap anywhere to close the photo or video" },
];

// ── A small JSX tag scanner: enough to read one opening tag honestly ─────────
function findTag(text, idx) {
  let start = text.lastIndexOf("<", idx);
  while (start !== -1 && !/^<[A-Za-z]/.test(text.slice(start, start + 2))) {
    start = text.lastIndexOf("<", start - 1);
  }
  if (start === -1) return null;
  let i = start;
  let depth = 0;
  let quote = null;
  while (i < text.length) {
    const c = text[i];
    if (quote) { if (c === quote) quote = null; }
    else if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c === "{") depth += 1;
    else if (c === "}") depth -= 1;
    else if (c === ">" && depth === 0) return { start, end: i, text: text.slice(start, i + 1) };
    i += 1;
  }
  return null;
}

function handlerOf(tag, tagStart, text) {
  const at = tag.text.indexOf("onClick={");
  if (at === -1) return null;
  const open = tagStart + at + "onClick=".length;
  let i = open;
  let depth = 0;
  let quote = null;
  while (i < text.length) {
    const c = text[i];
    if (quote) { if (c === quote) quote = null; }
    else if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c === "{") depth += 1;
    else if (c === "}") { depth -= 1; if (depth === 0) break; }
    i += 1;
  }
  return text.slice(open + 1, i);
}

const walk = (dir) =>
  readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return walk(full);
    return full.endsWith(".tsx") ? [full] : [];
  });
const files = walk("src").sort();
const SOURCES = new Map(files.map((f) => [f, readFileSync(f, "utf8")]));
const roots = [];
for (const file of files) {
  const text = SOURCES.get(file);
  if (!text.includes("fixed inset-0")) continue;
  const lines = text.split("\n");
  let from = 0;
  for (;;) {
    const at = text.indexOf("fixed inset-0", from);
    if (at === -1) break;
    from = at + 1;
    const tag = findTag(text, at);
    if (!tag) continue;
    const handler = handlerOf(tag, tag.start, text);
    const line = text.slice(0, tag.start).split("\n").length;
    const isPane = LAYOUT_PANES.some((p) => tag.text.includes(p.match));
    const viewer = VIEWERS.find((v) => (handler || "").includes(v.match));
    roots.push({
      where: `${file}:${line}`,
      isPane,
      viewer,
      handler,
      // Containment is stopPropagation and nothing else: a self-click guard
      // stops the dialog from closing, but the click still travels on to
      // whatever is behind it.
      contains: !!handler && handler.includes("stopPropagation"),
      // A handler that does more than contain clicks is a dismissal: strip the
      // arrow wrapper, the containment call and the punctuation, and see whether
      // any behaviour is left.
      dismisses: !!handler && handler
        .replace(/\(e\)\s*=>\s*/g, "")
        .replace(/e\.stopPropagation\(\);?/g, "")
        .replace(/[{};\s]/g, "")
        .length > 0,
      guarded: !!handler && handler.includes("e.target === e.currentTarget"),
    });
  }
}

let checks = 0;
let failures = 0;
const check = (label, fn) => {
  checks += 1;
  try {
    fn();
    console.log(`  ok  ${label}`);
  } catch (err) {
    failures += 1;
    console.log(`  FAIL  ${label}\n        ${err.message.split("\n").slice(0, 14).join("\n        ")}`);
  }
};

check("the sweep actually sees the app's full-screen surfaces", () => {
  assert.ok(files.length > 20, `only ${files.length} components scanned — the glob is wrong`);
  assert.ok(roots.length >= 30, `only ${roots.length} full-screen roots found; the scanner is missing them`);
});

check("A: every full-screen root contains its own clicks", () => {
  const leaking = roots.filter((r) => !r.isPane && !r.contains);
  assert.deepEqual(
    leaking.map((r) => r.where),
    [],
    `these full-screen roots let taps escape to whatever is behind them (add onClick={(e) => e.stopPropagation()}):\n  ${leaking.map((r) => r.where).join("\n  ")}`
  );
});

check("B: no dialog dismisses on a tap that landed inside it", () => {
  const offenders = roots.filter((r) => !r.isPane && r.dismisses && !r.guarded && !r.viewer);
  assert.deepEqual(
    offenders.map((r) => r.where),
    [],
    `these dismiss on ANY bubbled click — a tap on a nested control closes the dialog (guard with e.target === e.currentTarget):\n  ${offenders.map((r) => `${r.where}  ${(r.handler || "").replace(/\s+/g, " ").slice(0, 60)}`).join("\n  ")}`
  );
});

check("viewers may dismiss on any tap, and still contain their clicks", () => {
  const viewers = roots.filter((r) => r.viewer);
  assert.equal(viewers.length, VIEWERS.length, `expected ${VIEWERS.length} viewer surfaces, found ${viewers.length}`);
  const leaking = viewers.filter((r) => !r.contains);
  assert.deepEqual(leaking.map((r) => r.where), [], "a viewer must still stopPropagation — its own handler fires regardless");
});

check("the allowlists are alive, not fossils", () => {
  const all = [...SOURCES.values()].join("\n");
  for (const entry of [...LAYOUT_PANES, ...VIEWERS]) {
    assert.ok(all.includes(entry.match), `allowlist entry "${entry.match}" (${entry.why}) matches nothing — remove it or it will hide a future violation`);
  }
  const panes = roots.filter((r) => r.isPane);
  assert.equal(panes.length, LAYOUT_PANES.length, `expected ${LAYOUT_PANES.length} layout pane(s), found ${panes.length}`);
});

const dialogs = roots.filter((r) => !r.isPane);
console.log(`\n  swept ${files.length} components: ${roots.length} full-screen roots (${dialogs.length} dialogs/overlays, ${VIEWERS.length} viewers, ${LAYOUT_PANES.length} layout pane)`);
console.log(`${checks - failures}/${checks} overlay-composition checks passed`);
if (failures > 0) process.exit(1);
