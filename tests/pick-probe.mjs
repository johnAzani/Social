/**
 * The probe page is a stethoscope: if IT lies, the screenshot it produces lies,
 * and the whole point of shipping it was to stop guessing. So this suite holds
 * the probe itself to the standard it applies to phones.
 *
 *   - the four inputs exist with EXACTLY the shapes in question (wildcard+multiple,
 *     wildcard single, concrete single, video single) — a probe that drifted from
 *     the composer's real attributes would measure the wrong organ;
 *   - a `change` carrying a file writes the count, the name, the declared type and
 *     the size to the log, because "type is the empty string" is one of the live
 *     theories and the log has to show it verbatim;
 *   - a `change` carrying nothing says so in words (the empty-FileList case);
 *   - a `cancel` is logged too — a deliberate back-out must be distinguishable
 *     from a dropped result in the screenshot, or the probe cannot tell them apart;
 *   - focus / visibility events are logged, because "the picker is an overlay in
 *     the same task" is the other live theory and only these lines can confirm it;
 *   - the user agent is on the page, so the screenshot identifies the WebView.
 *
 * Run: npm run test:pick-probe   (no server needed)
 */

import assert from "node:assert/strict";
import { register } from "node:module";

register("./lib/tsx-loader.mjs", import.meta.url);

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

const { createDom } = await import("./lib/dom.mjs");
const dom = await createDom();
const React = dom.React;

const Page = (await import("../src/app/diagnostics/pick/page.tsx")).default;

const SHAPES = [
  ["A", "image/*", true],
  ["B", "image/*", false],
  ["C", "image/jpeg,image/png,image/webp,image/gif", false],
  ["D", "video/mp4,video/webm", false],
];

console.log("\nThe probe must measure exactly what the composer does\n");

let view = null;
await check("the page mounts and names the four shapes under test", async () => {
  view = await dom.mount(React.createElement(Page));
  for (const [tag, accept, multiple] of SHAPES) {
    const input = view.q(`[data-probe-input="${tag}"]`);
    assert.ok(input, `probe input ${tag} must exist`);
    assert.equal(input.getAttribute("accept"), accept, `probe ${tag} accept must match the shape in question`);
    assert.equal(input.hasAttribute("multiple"), multiple, `probe ${tag} multiple must match the shape in question`);
  }
});

await check("the user agent is on the page, so the screenshot identifies the WebView", async () => {
  const ua = view.q("[data-probe-ua]");
  assert.ok(ua, "ua block must exist");
  assert.ok(
    (ua.textContent || "").includes(dom.window.navigator.userAgent),
    "and carry the real agent string"
  );
});

await check("a change with a file logs count, name, declared type and size", async () => {
  const input = view.q('[data-probe-input="A"]');
  const file = new dom.window.File([new dom.window.Uint8Array(1234)], "IMG_2041.jpg", { type: "image/jpeg" });
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  await dom.act(async () => {
    input.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  });
  await dom.flush();
  const log = view.q("[data-probe-log]").textContent;
  assert.match(log, /A change: 1 file\(s\)/, `log:\n${log}`);
  assert.match(log, /IMG_2041\.jpg/, "the name, verbatim");
  assert.match(log, /type="image\/jpeg"/, "the declared type, verbatim");
  assert.match(log, /1234 bytes/, "and the size");
});

await check("a typeless file shows type=\"(empty)\" — one of the live theories", async () => {
  const input = view.q('[data-probe-input="C"]');
  const file = new dom.window.File([new dom.window.Uint8Array(99)], "IMG_0007", { type: "" });
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  await dom.act(async () => {
    input.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  });
  await dom.flush();
  assert.match(view.q("[data-probe-log]").textContent, /type="\(empty\)"/, "the emptiness must be visible, not coerced");
});

await check("a change with zero files says so in words", async () => {
  const input = view.q('[data-probe-input="B"]');
  Object.defineProperty(input, "files", { value: [], configurable: true });
  await dom.act(async () => {
    input.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  });
  await dom.flush();
  assert.match(view.q("[data-probe-log]").textContent, /ZERO files/, "the empty-FileList case, named");
});

await check("a cancel is logged, so backing out is not mistaken for a dropped result", async () => {
  const input = view.q('[data-probe-input="D"]');
  await dom.act(async () => {
    input.dispatchEvent(new dom.window.Event("cancel", { bubbles: true }));
  });
  await dom.flush();
  assert.match(view.q("[data-probe-log]").textContent, /D cancel/, "cancel must reach the log");
});

await check("focus and visibility changes are logged", async () => {
  await dom.act(async () => {
    dom.window.dispatchEvent(new dom.window.Event("focus"));
    // visibilitychange fires on document in a real browser; the probe listens
    // there, so this is where the test must send it.
    dom.document.dispatchEvent(new dom.window.Event("visibilitychange"));
  });
  await dom.flush();
  const log = view.q("[data-probe-log]").textContent;
  assert.match(log, /window focus/, "focus, because the overlay theory hinges on its absence");
  assert.match(log, /visibilitychange/, "and visibility");
});

await check("the log can be cleared, so each attempt starts legible", async () => {
  await dom.tap(view.q("[data-probe-clear]"));
  assert.match(view.q("[data-probe-log]").textContent, /nothing yet/);
  await view.unmount();
});

console.log(
  failed
    ? `\n${passed}/${passed + failed} pick-probe checks passed\nPICK PROBE BROKEN`
    : `\n${passed}/${passed + failed} pick-probe checks passed\nPICK PROBE VERIFIED`
);
process.exit(failed ? 1 : 0);
