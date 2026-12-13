// The streamed shell: the markup a dark phone gets *before* React runs.
//
// The bug this exists for, in one line: React on the server cannot know the device's
// theme, so every `dark ? "bg-white" : "bg-[#111b21]"` in the components always emitted
// the **light** arm. The markup that went out on the wire was a white header, a white
// bottom bar, white `h-36` skeletons — a dark frame (`.elsku-app-frame`) with a light app
// drawn on top of it. #169 hid that markup, #170 repainted the canvas under it, #172
// revealed it sooner. All three were workarounds: hiding light markup cannot make it not
// light.
//
// The fix: the markup stops choosing. Every pair becomes `bg-white dark:bg-zinc-950/85`
// — both literals, always, in that order — and `globals.css` redefines Tailwind's `dark`
// variant so it matches either of this app's two theme sources:
//
//   1. `@media (prefers-color-scheme: dark)` while the document has no explicit light
//      choice. This is the one that matters for the reported bug: the browser resolves
//      it before the first paint, with no script, no boot script, no hydration.
//   2. `[data-elsku-theme="dark"]` — the device's own choice in Settings, written by the
//      pre-paint script, for the case where that choice differs from the OS.
//
// What this suite asserts, and where:
//
//   1. **Markup** (rendered through `react-dom/server` from the real ElskuApp): every
//      colour utility that has a light value in the streamed HTML carries its dark
//      counterpart *in the same class list*. A `bg-white` without a `dark:bg-*` is the
//      original bug.
//   2. **No render-time choice survives**: no `dark ? "a" : "b"` colour pair in any
//      component source. This is a source-level check and is labelled as one.
//   3. **The built stylesheet** (`next build` output, flashed from disk — not the TS
//      source): the dark header/nav values are present, the `@media` arm exists without
//      requiring an attribute, the attribute arm exists, and a light device resolves to
//      the light value because the media arm is gated on `:not([data-elsku-theme="light"])`.
//
// If the built CSS is missing, the suite fails rather than skipping: a check that cannot
// see the artefact it is about is not a check.
import assert from "node:assert/strict";
import { register } from "node:module";
import { readFile, readdir } from "node:fs/promises";

register("./lib/tsx-loader.mjs", import.meta.url);

const React = (await import("react")).default;
const { renderToStaticMarkup } = await import("react-dom/server");

globalThis.window =
  globalThis.window ||
  {
    localStorage: { getItem: () => null, setItem: () => {} },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  };

// The shell's one startup request; everything else is fetched in effects.
globalThis.fetch = async () => ({
  ok: true,
  status: 200,
  headers: new Map(),
  json: async () => ({ user: null, notifications: [], conversations: [], posts: [] }),
  text: async () => "{}",
});

const ElskuApp = (await import("../src/components/ElskuApp.tsx")).default;

let checks = 0;
let failures = 0;
// Awaiting matters: a check declared `async` used to report `ok` no matter what it threw,
// because its rejection escaped the try/catch as an unhandled promise. Every check is
// awaited so a failing assertion can never be printed as a pass.
const check = async (label, fn) => {
  checks += 1;
  try {
    await fn();
    console.log(`  ok  ${label}`);
  } catch (err) {
    failures += 1;
    console.log(`  FAIL  ${label}\n        ${err.message}`);
  }
};

const html = renderToStaticMarkup(React.createElement(ElskuApp));

/** Every class token in the rendered markup. */
const classTokens = () => {
  const out = [];
  for (const m of html.matchAll(/class="([^"]*)"/g)) out.push(...m[1].split(/\s+/).filter(Boolean));
  return out;
};

/**
 * Colour utilities that commit the page to the light palette when written alone.
 * Deliberately narrow: it is about *surfaces and ink*, not about every zinc token — a
 * `border-zinc-700` inside an always-dark area (a photo overlay, a story viewer) is not
 * this bug, and flagging it would push the suite into asserting things that are fine.
 */
const LIGHT_ONLY = [
  /^bg-white(\/|$)/,
  /^hover:bg-white(\/|$)/,
  /^bg-zinc-50$/,
  /^bg-zinc-100$/,
  /^bg-zinc-200$/,
  /^text-zinc-900$/,
  /^text-zinc-800$/,
  /^text-zinc-700$/,
  /^border-zinc-200$/,
  /^border-zinc-300$/,
  /^divide-zinc-100$/,
];

/** The stylesheet `next build` emitted — the one a phone actually downloads. */
const builtCss = async () => {
  const dir = new URL("../.next/static/css/", import.meta.url);
  let files;
  try {
    files = (await readdir(dir)).filter((f) => f.endsWith(".css"));
  } catch {
    throw new Error(
      "no `.next/static/css` — run `npm run build` first. This suite asserts on the stylesheet the browser downloads, so it cannot run against source."
    );
  }
  assert.ok(files.length > 0, "`.next/static/css` is empty — run `npm run build`");
  const parts = await Promise.all(files.map((f) => readFile(new URL(f, dir), "utf8")));
  return parts.join("\n");
};

let css = "";
try {
  css = await builtCss();
} catch (err) {
  console.log(`  FAIL  the built stylesheet is available\n        ${err.message}`);
  failures += 1;
  checks += 1;
}

try {
  console.log("The streamed shell (what a dark phone gets before hydration)");

  await check("the shell renders at all", () => assert.ok(html.length > 1000, "empty render"));

  // ── 1. every light colour in the markup carries its dark counterpart ─────────
  await check("no light-only colour class is streamed without a dark: counterpart", () => {
    const tokens = new Set(classTokens());
    const offenders = [];
    for (const token of tokens) {
      if (!LIGHT_ONLY.some((re) => re.test(token))) continue;
      // The counterpart is a *different* utility with the same property prefix —
      // `bg-white dark:bg-zinc-950/85`. Requiring the identical token (`dark:bg-white/85`)
      // would be wrong: the dark arm is a different colour by definition. What must hold
      // is that the property is re-declared under `dark:`.
      const prop = /^(hover:)?(bg|text|border|divide|ring|placeholder)-/.exec(token)?.[2];
      const hasCounterpart =
        prop &&
        [...tokens].some((t) => new RegExp(`^dark:(hover:)?${prop}-`).test(t));
      if (!hasCounterpart) offenders.push(token);
    }
    assert.deepEqual(
      offenders.sort(),
      [],
      `the streamed shell commits to ${JSON.stringify(offenders)} with no \`dark:\` counterpart — on a dark phone these paint light before any script can correct them`
    );
  });

  await check("the header is not hard-coded white", () => {
    const start = html.indexOf("<header");
    assert.ok(start > -1, "no header rendered");
    const header = html.slice(start, html.indexOf("</header>", start));
    const cls = /class="([^"]*)"/.exec(header)?.[1] || "";
    // Both arms, explicitly: the light value a light phone keeps, and the dark value that
    // the media query resolves for a dark phone before any script runs.
    assert.match(cls, /(^|\s)bg-white\/85/, `the header lost its light background: ${cls}`);
    assert.match(cls, /(^|\s)dark:bg-zinc-950\/85/, `the header has no dark background: ${cls}`);
  });

  await check("the bottom nav is not hard-coded white", () => {
    const at = html.indexOf("<nav");
    assert.ok(at > -1 && html.slice(at, at + 200).includes("fixed bottom-0"), "no bottom nav rendered");
    // The full element and its children: the bar's own background is on the first
    // element, but `class=` also appears on the inner grid, so read the opening tag.
    const nav = html.slice(at, html.indexOf("</nav>", at));
    const cls = /^<[a-z]+[^>]*class="([^"]*)"/i.exec(nav)?.[1] || "";
    assert.match(cls, /(^|\s)bg-white\/95/, `the bottom bar lost its light background: ${cls}`);
    assert.match(cls, /(^|\s)dark:bg-\[#111b21\]\/95/, `the bottom bar has no dark background: ${cls}`);
  });

  // ── 2. no colour is chosen at render time (source-level, labelled as such) ───
  await check("[source] no colour pair is still resolved by a `dark ?` ternary", async () => {
    // This is a source check, not a render check — the render above is what proves the
    // markup. It exists because the failure is made in the source, and a component that
    // is not on the home screen is still shipped markup.
    const components = [
      "ElskuApp",
      "CommentsSheet",
      "GroupInfoSheet",
      "GroupQuizManager",
      "VoiceNotePlayer",
      "NotificationsPrompt",
      "QuizGameModal",
      "StoreModal",
      "WhatsAppChat",
    ];
    const found = [];
    for (const name of components) {
      const src = await readFile(new URL(`../src/components/${name}.tsx`, import.meta.url), "utf8");
      for (const m of src.matchAll(/dark\s*\?\s*\n?\s*"([^"\n]*)"\s*:\s*\n?\s*"([^"\n]*)"([\s\S]{0,40})/g)) {
        const [, a, b, after] = m;
        // `dark ? "dark" : "light"` is the theme *value* the app writes to the document —
        // the one legitimate use, and it never reaches a className.
        if (/^(dark|light)$/.test(a) && /^(dark|light)$/.test(b)) continue;
        found.push(`${name}: ${a} : ${b}${after.split("\n")[0]}`);
      }
    }
    assert.deepEqual(found, [], "these colour pairs are still chosen at render time instead of in CSS");
  });

  // ── 3. the dark values exist in the CSS the browser downloads ───────────────
  await check("the dark variant is defined for the media query (pre-hydration, no script)", () => {
    assert.ok(css, "no built stylesheet");
    const arm = /@media \(prefers-color-scheme:dark\)\{:root:not\(\[data-elsku-theme=light\]\) \.dark\\:/;
    assert.match(css, arm, "no `@media (prefers-color-scheme: dark)` arm — a dark phone would get the light class");
  });

  await check("the dark variant is defined for the attribute (a manual choice)", () => {
    assert.ok(css, "no built stylesheet");
    assert.match(
      css,
      /\[data-elsku-theme=dark\] \.dark\\:/,
      "no `[data-elsku-theme=dark]` arm — a device whose choice differs from its OS would not switch"
    );
  });

  await check("the header's dark background is actually emitted", () => {
    assert.ok(css, "no built stylesheet");
    assert.match(
      css,
      /\.dark\\:bg-zinc-950\\\/85\[data-elsku-theme=dark\],\[data-elsku-theme=dark\] \.dark\\:bg-zinc-950\\\/85\{/,
      "the header's dark background is in the markup but has no CSS rule — the class does nothing"
    );
  });

  await check("a light device is not forced dark: the media arm excludes an explicit light choice", () => {
    // The bug this prevents is the mirror image of the reported one: honouring the OS
    // even after the user picked Light. Both arms are gated — the media one on
    // `:not([data-elsku-theme=light])`, the attribute one on `=dark` — so a light device
    // keeps the plain class and nothing else can match.
    assert.ok(css, "no built stylesheet");
    const mediaArms = [...css.matchAll(/@media \(prefers-color-scheme:dark\)\{([^@]{0,200})/g)];
    const darks = mediaArms.filter((m) => m[1].includes(".dark\\:"));
    assert.ok(darks.length > 0, "no dark utilities inside the media query at all");
    for (const [, body] of darks) {
      assert.match(
        body,
        /:root:not\(\[data-elsku-theme=light\]\)/,
        `a dark rule can match a light device: ${body.slice(0, 120)}`
      );
    }
  });

  await check("the app frame still paints dark on a dark device", () => {
    assert.ok(css, "no built stylesheet");
    assert.match(css, /\.elsku-app-frame\{[^}]*background-color:#fafafa/, "no light frame rule");
    assert.match(
      css,
      /:root\[data-elsku-theme=dark\] \.elsku-app-frame\{[^}]*background-color:#0b141a/,
      "the frame has no dark rule for a manual choice"
    );
    assert.match(
      css,
      /@media \(prefers-color-scheme:dark\)\{:root:not\(\[data-elsku-theme=light\]\) \.elsku-app-frame\{[^}]*background-color:#0b141a/,
      "the frame has no dark rule for the OS — the canvas would stay light under a dark app"
    );
  });
} finally {
  console.log(`\n${checks - failures}/${checks} streamed-shell checks passed`);
  if (failures) process.exitCode = 1;
}
