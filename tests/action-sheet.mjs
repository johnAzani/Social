/**
 * The options menu, the way a phone expects it.
 *
 * The post menu was a desktop context menu squeezed into a handset: a 176px
 * popover floating over the photo, 28px rows of 12px type, `hover:` as the only
 * pressed feedback, no scrim, no way to dismiss it with the thumb that opened
 * it. The story menu and the comment menu were the same pattern in smaller
 * sizes. On a phone the native idiom for "what can I do with this thing" is a
 * sheet that rises from the bottom edge — iOS's action sheet, Android's modal
 * bottom sheet — full width, big rows, a scrim behind, a grabber on top.
 *
 * `src/components/ActionSheet.tsx` is that idiom, and these checks are its
 * contract:
 *
 *   1  it is a dialog: role, aria-modal, scrim, grabber, cancel — a thumb can
 *      always get out the way it came in;
 *   2  rows are tap targets, not list items: >=52px, 15px type, pressed
 *      (`active:`) feedback rather than hover-only;
 *   3  it dismisses from everywhere a finger or a key expects: scrim, cancel,
 *      Escape, and choosing an action;
 *   4  it locks body scroll while open and gives it back after;
 *   5  it respects the home-indicator area (safe-area inset);
 *   6  the three old popovers are gone — post menu, story menu, comment menu
 *      all speak sheet now;
 *   7  the motion is honest about motion: reduced-motion gets no animation.
 *
 * Run: npm run test:action-sheet   (no server needed — pure DOM + source pins)
 */

import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { register } from "node:module";

register("./lib/tsx-loader.mjs", import.meta.url);

const readIf = (rel) => {
  const u = new URL(rel, import.meta.url);
  return existsSync(u) ? readFileSync(u, "utf8") : "";
};
const appSrc = readIf("../src/components/ElskuApp.tsx");
const commentsSrc = readIf("../src/components/CommentsSheet.tsx");
const sheetSrc = readIf("../src/components/ActionSheet.tsx");
const cssSrc = readIf("../src/app/globals.css");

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
    console.log(`        ${err.message.split("\n").slice(0, 6).join("\n        ")}`);
  }
};

const { createDom } = await import("./lib/dom.mjs");
const dom = await createDom();
const React = dom.React;
const { useState } = React;

let ActionSheet = null;
let importError = null;
try {
  ({ ActionSheet } = await import("../src/components/ActionSheet.tsx"));
} catch (err) {
  importError = err;
}

const doc = () => dom.document;
const sheet = () => doc().querySelector("[data-action-sheet]");

/** A harness that owns the open/close state, like the app does. */
const Harness = ({ items, title, subtitle }) => {
  const [open, setOpen] = useState(true);
  return React.createElement(ActionSheet || "div", {
    open,
    onClose: () => setOpen(false),
    label: "Post options",
    title,
    subtitle,
    items,
  });
};

const sampleItems = (spy) => [
  { id: "copy", label: "Copy link", onSelect: spy },
  { id: "view", label: "View @pastorbmcharles", onSelect: spy },
  { id: "delete", label: "Delete post", tone: "destructive", onSelect: spy },
  { id: "report", label: "Report post", tone: "warn", onSelect: spy },
];

// One sheet at a time: portals land in document.body, so a sheet left open by
// an earlier check would sit under the next check's taps and eat them.
let currentView = null;
const closeView = async () => {
  if (currentView) {
    await currentView.unmount();
    currentView = null;
  }
};
const mountSheet = async (items, extra = {}) => {
  await closeView();
  currentView = await dom.mount(React.createElement(Harness, { items: items ?? sampleItems(() => {}), ...extra }));
  return currentView;
};

await check("the sheet component loads", () => {
  assert.equal(importError, null, `ActionSheet did not load: ${importError?.message}`);
  assert.equal(typeof ActionSheet, "function");
});

await check("closed means closed: nothing renders, no scrim, no lock", async () => {
  await closeView();
  const Closed = () => React.createElement(ActionSheet, { open: false, onClose: () => {}, items: sampleItems(() => {}) });
  currentView = await dom.mount(React.createElement(Closed));
  assert.equal(sheet(), null, "a closed sheet must not linger in the DOM");
  assert.equal(doc().querySelector("[data-sheet-scrim]"), null);
  assert.notEqual(doc().body.style.overflow, "hidden", "a closed sheet must not lock the page");
});

await check("open, it is a real dialog with a way out for the thumb", async () => {
  await mountSheet();
  const s = sheet();
  assert.ok(s, "no [data-action-sheet]");
  assert.equal(s.getAttribute("role"), "dialog", "assistive tech must hear a dialog, not a div");
  assert.equal(s.getAttribute("aria-modal"), "true");
  assert.ok(doc().querySelector("[data-sheet-scrim]"), "the scrim is the thumb's escape hatch");
  assert.ok(doc().querySelector("[data-sheet-grabber]"), "the grabber says 'this rose from the bottom'");
  assert.ok(doc().querySelector("[data-sheet-cancel]"), "an explicit Cancel is the last word");
});

await check("it rises from the bottom edge, full width, like the platform does", async () => {
  const s = sheet();
  const cls = String(s.className);
  assert.match(cls, /fixed|absolute/, "the sheet must escape the card's stacking context");
  assert.match(cls, /bottom-0/, "a sheet that is not bottom-anchored is a popover wearing a costume");
  assert.match(cls, /inset-x-0|left-0/, "full width on a phone");
  assert.match(cls, /rounded-t-/, "the top corners are the sheet's signature");
});

await check("rows are tap targets, not list items", async () => {
  const rows = [...doc().querySelectorAll("[data-sheet-item]")];
  assert.equal(rows.length, 4, "the sample menu has four actions");
  for (const row of rows) {
    assert.equal(row.tagName, "BUTTON", "an action must be a button, not a div wearing a click handler");
    assert.equal(row.getAttribute("role"), "menuitem");
    assert.match(String(row.className), /min-h-\[5[0-9]px\]/, "a 28px row is a mis-tap factory: every row >=50px");
    assert.match(String(row.className), /active:/, "pressed feedback must come from the finger, not the cursor");
  }
  assert.match(sheet().textContent, /Copy link/, "labels are what the finger reads");
});

await check("tones say what the action costs: destructive red, caution amber", async () => {
  const byId = (tone) => doc().querySelector(`[data-sheet-item][data-tone="${tone}"]`);
  assert.match(String(byId("destructive")?.className || ""), /rose/, "delete must look like delete");
  assert.match(String(byId("warn")?.className || ""), /amber/, "report must look like a caution");
  assert.match(String(byId("default")?.className || ""), /zinc/, "ordinary actions stay ordinary");
});

await check("choosing an action runs it and dismisses the sheet", async () => {
  let hits = 0;
  await mountSheet(sampleItems(() => { hits++; }));
  const row = doc().querySelector('[data-sheet-item][data-tone="destructive"]');
  await dom.tap(row);
  assert.equal(hits, 1, "the action must run exactly once");
  assert.equal(sheet(), null, "choosing an action dismisses the sheet — the thumb is done");
});

await check("scrim, Cancel and Escape all dismiss it", async () => {
  await mountSheet();
  await dom.tap(doc().querySelector("[data-sheet-scrim]"));
  assert.equal(sheet(), null, "tapping the dark must close the sheet");

  await mountSheet();
  await dom.tap(doc().querySelector("[data-sheet-cancel]"));
  assert.equal(sheet(), null, "Cancel must cancel");

  await mountSheet();
  await dom.act(async () => {
    doc().dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  await dom.flush();
  assert.equal(sheet(), null, "Escape must close the sheet");
});

await check("the page scroll locks while the sheet is up, and returns after", async () => {
  const view = await mountSheet();
  assert.equal(doc().body.style.overflow, "hidden", "the feed must not scroll behind an open sheet");
  await dom.tap(doc().querySelector("[data-sheet-cancel]"));
  assert.notEqual(doc().body.style.overflow, "hidden", "closing must give the page back its scroll");
  await closeView();
});

await check("it respects the home-indicator area", async () => {
  await mountSheet();
  assert.match(String(sheet().className), /env\(safe-area-inset-bottom\)/, "rows must not sit under the gesture bar");
});

await check("the header names what the options belong to", async () => {
  await mountSheet(sampleItems(() => {}), { title: "Post options", subtitle: "@pastorbmcharles" });
  const text = sheet().textContent;
  assert.match(text, /Post options/);
  assert.match(text, /@pastorbmcharles/, "context in the sheet means no squinting at the card behind the scrim");
});

// ── Pins: the three desktop popovers are gone ───────────────────────────────
await check("the post menu is a sheet, and the popover is gone", () => {
  assert.ok(!/w-44 rounded-xl border shadow-xl z-20 py-1 text-xs/.test(appSrc), "the desktop popover must not survive");
  assert.match(appSrc, /<ActionSheet/, "the post menu must render through ActionSheet");
  assert.match(appSrc, /open=\{openPostMenuId === post\.id\}/, "the same state must drive the sheet");
});

await check("the story menu and the comment menu speak sheet too", () => {
  assert.ok(!/w-52 rounded-2xl bg-\[#1f2c34\]/.test(appSrc), "the story popover must not survive");
  assert.ok(!/w-36 rounded-xl border overflow-hidden shadow-xl/.test(commentsSrc), "the comment popover must not survive");
  assert.match(commentsSrc, /<ActionSheet/, "the comment menu must render through ActionSheet");
  const uses = (appSrc.match(/<ActionSheet/g) || []).length;
  assert.ok(uses >= 2, `ElskuApp must use the sheet for post and story menus (saw ${uses})`);
});

await check("see-less stays gated to other people's posts, and stays a button", () => {
  const at = appSrc.indexOf("data-see-less");
  assert.ok(at >= 0, "the see-less marker must survive the redesign");
  // Window spans the whole not-your-post branch, which grew a nested
  // Circle-tip gate (Circle posts tip from the card chip, not this menu).
  const window_ = appSrc.slice(Math.max(0, at - 2000), at + 700);
  assert.match(window_, /me\?\.id !== post\.author_id/, "see-less must stay inside the not-your-post branch");
  assert.match(window_, /See less like this/, "the control must say what it does");
  const sheetAt = sheetSrc.indexOf("data-sheet-item");
  const sheetWindow = sheetSrc.slice(Math.max(0, sheetAt - 400), sheetAt + 200);
  assert.match(sheetWindow, /<button/, "sheet rows must be real buttons");
  assert.match(sheetWindow, /role="menuitem"/, "sheet rows must be menu items");
});

await check("the rise is animated, and reduced-motion gets none of it", () => {
  assert.match(cssSrc, /@keyframes [a-z-]*sheet-up/, "the sheet must rise, not blink into existence");
  assert.match(cssSrc, /prefers-reduced-motion/, "motion must be opt-out for vestibular safety");
});

console.log(`\n${passed}/${passed + failed} action-sheet checks passed`);
if (failed) process.exitCode = 1;
