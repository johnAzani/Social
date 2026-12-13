// The first paint: what the HTML says before any JavaScript runs.
//
// The bug this exists for: refresh → the page visibly starts light and *then* becomes
// dark, on a phone whose OS is dark. Every other suite in this repo renders components
// in isolation, and the settings suite renders them on the server — but the server, by
// design, has no idea what this device's theme is (`settings-prefs.ts` documents that
// reads are guarded and the client adopts the stored value later). So the light→dark
// flip lived in the gap between those two facts, and nothing was measuring the gap.
//
// The fix is a decision the browser makes, because only the browser knows both the
// stored choice and the OS preference:
//
//  - an inline script in the first bytes of the response resolves `elsku_theme`
//    (light / dark / system), and writes the answer onto <html>;
//  - the app frame is streamed with no colour class and takes its colours from that
//    attribute in the shipped stylesheet;
//  - while the theme is dark and React has not taken over, the *light-styled* shell
//    the server streamed is hidden rather than shown and corrected.
//
// What is asserted here, and why each one is a real user-visible failure:
//
//  1. The frame's colour comes from the shipped CSS and is selected by the attribute,
//     for both themes. A frame with a hard-coded class is the flash: the server has to
//     pick one, and it picked light.
//  2. With no stored choice the script follows the OS — `system` is the documented
//     default, and "no value" must not mean "light".
//  3. The script is inline and parsed before the app frame. A fetched or deferred
//     script lets the browser paint once before it runs, which is the flash.
//  4. The script is small enough to sit in the critical path of every request.
//  5. The script and the runtime agree on all three values and on `color-scheme`
//     (browser chrome, scrollbars, the overscroll area).
//  6. The **canvas** is dark for a dark device, and `<body>`'s dark surface is never
//     cancelled by an opaque background above it. This is the check #169 needed and did
//     not have: it added `:root { background-color: #fafafa }`, and because the root
//     element is painted over the body's propagated background, that single rule turned
//     every dark device's canvas **white** — a white flash on every load, on a phone
//     whose whole problem was a white flash.
//  7. The light-styled shell is hidden from a dark device, the hide is scoped to
//     "dark and not yet hydrated" (a light device must be untouched), and the hide has
//     an exit that does not depend on React's JavaScript succeeding.
//
// Note on what is NOT asserted: the transition itself. Chrome fires no event for
// "this page painted", there is no browser in this environment, and a test that greps
// for `transition-colors` would pass whether or not a flash is visible. What is
// asserted is that the theme is correct *before* paint, which is what removes it.
import assert from "node:assert/strict";

const BASE = process.env.KORA_BASE || "http://127.0.0.1:3000";

let failures = 0;
let checks = 0;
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

/** The `/` document, exactly as the browser receives it. */
async function firstPaint() {
  const res = await fetch(`${BASE}/`, { headers: { accept: "text/html" } });
  const html = await res.text();
  return { status: res.status, html };
}

/**
 * The stylesheets the document actually links, read from the live server.
 *
 * Reading the emitted CSS rather than the source is deliberate: a Tailwind or
 * minifier change can drop a rule from the build, and the source file would still look
 * right. This is the bytes the browser is given.
 */
async function shippedCss(html) {
  const hrefs = [...html.matchAll(/<link[^>]+href="([^"]+\.css)"[^>]*>/gi)].map((m) => m[1]);
  assert.ok(hrefs.length > 0, "the document links no stylesheet");
  const parts = [];
  for (const href of hrefs) {
    const res = await fetch(new URL(href, BASE));
    assert.equal(res.status, 200, `stylesheet ${href} answered ${res.status}`);
    parts.push(await res.text());
  }
  return parts.join("\n");
}

/**
 * The class list of the element that paints the app frame (`min-h-screen`).
 *
 * Read with a plain scan rather than a `class="([^"]*)"` regex because Tailwind
 * arbitrary values (`bg-[#0b141a]`) contain a `]`, which truncates the naive match —
 * that is how an earlier version of this check silently compared the wrong string.
 */
function frameClasses(html) {
  const at = html.search(/<[a-z]+[^>]*class="[^"]*\bmin-h-screen\b/);
  assert.ok(at > -1, "no element with min-h-screen (the app frame) in the first paint");
  const open = html.lastIndexOf("<", at + 1);
  const tag = html.slice(open, html.indexOf(">", at) + 1);
  const m = tag.match(/class="([^"]*)"/);
  assert.ok(m, "the app frame has no class attribute");
  return m[1].split(/\s+/).filter(Boolean);
}

/** A file from the checked-out tree, read as text. */
async function readSource(rel) {
  const { readFile } = await import("node:fs/promises");
  const { fileURLToPath } = await import("node:url");
  return readFile(fileURLToPath(new URL(`../${rel}`, import.meta.url)), "utf8");
}

/** The inline theme script: no `src`, and it mentions the storage key. */
function themeScript(html) {
  const re = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi;
  for (const m of html.matchAll(re)) {
    if (m[1].includes("elsku_theme")) return m[0];
  }
  return null;
}

/**
 * The declarations of one rule, matched tolerantly.
 *
 * The minifier drops the quotes from attribute selectors (`[data-elsku-theme="dark"]`
 * ships as `[data-elsku-theme=dark]`), so both sides are normalised to the unquoted form
 * before matching — otherwise this compares two different strings and always misses.
 */
const cssBlock = (css, selector) => {
  const norm = (str) => str.replace(/\[([\w-]+)="([^"]*)"\]/g, "[$1=$2]").replace(/\s+/g, " ").trim();
  const want = norm(selector);
  for (const m of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    if (norm(m[1]) === want) return m[2];
  }
  return null;
};

try {
  console.log("The first byte of the document");

  const doc = await firstPaint();
  check("`/` answers 200 with HTML", () => {
    assert.equal(doc.status, 200);
    assert.match(doc.html, /^<!DOCTYPE html>/i);
  });

  const css = await shippedCss(doc.html);

  // ── 1. the frame's colour is theme-selected, not baked in ───────────────────
  check("the app frame carries no hard-coded light or dark colour class", () => {
    const classes = frameClasses(doc.html);
    const baked = classes.filter((c) => /^bg-(white|zinc-\d+|\[#)/.test(c) || /^text-zinc-\d+$/.test(c));
    assert.deepEqual(
      baked,
      [],
      `the frame bakes in ${JSON.stringify(baked)}; the server would have to guess the theme and it guessed light`
    );
  });

  check("the frame paints dark from the shipped CSS when the theme is dark", () => {
    const light = cssBlock(css, ".elsku-app-frame");
    assert.ok(light, "no `.elsku-app-frame` rule in the shipped CSS");
    const dark = cssBlock(css, ':root[data-elsku-theme="dark"] .elsku-app-frame');
    assert.ok(dark, "no dark `.elsku-app-frame` rule — a dark device would get the light frame");
    assert.match(dark, /background-color:\s*#0b141a/i, `dark frame rule is ${dark}`);
  });

  check("…and light by default, so a light device is not forced dark", () => {
    const light = cssBlock(css, ".elsku-app-frame");
    assert.ok(light, "no `.elsku-app-frame` rule in the shipped CSS");
    assert.match(light, /background-color:\s*#fafafa/i, `light frame rule is ${light}`);
    assert.match(light, /color:\s*#18181b/i, "the light frame sets no text colour");
  });

  // ── the canvas: what the phone screen shows between frames ─────────────────
  //
  // Cascade fact this rests on (CSS 2.1 §14.2): if `html` has no background, `body`'s
  // background is propagated to the canvas and paints the whole viewport; the moment
  // `html` *does* have one, `body` paints only its own box and the canvas takes the
  // root's colour. So an opaque background on `:root` is not a harmless default — it
  // is the colour of every unpainted pixel on the page.

  const bodyClass = (tag) => {
    const m = (tag || "").match(/<body[^>]*class="([^"]*)"/i);
    return m ? m[1].split(/\s+/).filter(Boolean) : [];
  };

  check("`<body>` still carries the dark surface the always-dark routes rely on", () => {
    const classes = bodyClass(doc.html.match(/<body[^>]*>/i)?.[0]);
    assert.ok(classes.includes("bg-[#0b141a]"), `body classes are ${JSON.stringify(classes)}`);
  });

  check("`:root` paints no background at all, so body's dark canvas survives", () => {
    const lightRoot = cssBlock(css, ":root") || "";
    const darkRoot = cssBlock(css, ':root[data-elsku-theme="dark"]') || "";
    // Any opaque background here — light *or* dark — takes the canvas away from `body`
    // (CSS 2.1 §14.2) and repaints every unpainted pixel from these two rules, which are
    // exactly the rules that flip when the attribute is re-created during hydration.
    // #169 shipped `:root { background-color: #fafafa }` and that is the white flash the
    // user reported after the first fix.
    assert.doesNotMatch(
      lightRoot,
      /background(-color)?\s*:/i,
      "`:root` sets a background; `html`'s background stops body's dark surface reaching the canvas"
    );
    assert.doesNotMatch(darkRoot, /background(-color)?\s*:/i, "`:root[data-elsku-theme=dark]` sets a background");
    // What it *may* set is the palette, which is not a paint.
    assert.match(darkRoot, /color-scheme:\s*dark/i, `dark :root rule is ${JSON.stringify(darkRoot)}`);
  });

  check("the canvas stays dark for a dark device even if the attribute is briefly absent", () => {
    // Belt and braces for a hydration pass that re-creates <html>'s attributes: the
    // media query is what the *device* says, so it holds before the script runs, between
    // attributes, and if the script never runs at all.
    assert.match(
      css,
      /@media[^{]*prefers-color-scheme:\s*dark[^{]*\{[^@]*?\bhtml\b[^{]*\{[^}]*background-color:\s*#0b141a\b/s,
      "no `@media (prefers-color-scheme: dark)` fallback for the canvas"
    );
  });

  // ── 2. no stored choice means "ask the OS" ─────────────────────────────────
  const script = themeScript(doc.html);
  check("the document ships a pre-paint theme script", () => {
    assert.ok(script, "no inline script containing elsku_theme in the response body");
  });

  check("with no stored choice the theme follows the OS, not a hard-coded light", () => {
    const body = script || "";
    assert.match(body, /prefers-color-scheme/, "the script never consults the OS preference");
    assert.match(body, /["']system["']/, "the script does not treat the default as `system`");
  });

  // ── 3. inline, and before the frame is parsed ──────────────────────────────
  check("the theme decision is inline, not a fetched or deferred script", () => {
    assert.ok(themeScript(doc.html), "the theme decision is not in the response body");
    // A pre-paint decision cannot live in an external script: the browser may paint
    // once while it is being fetched.
    assert.doesNotMatch(script || "", /\bsrc=/);
  });

  check("the theme script is parsed before the app frame", () => {
    const scriptAt = doc.html.indexOf(script || "\u0000");
    const frameAt = doc.html.search(/<[a-z]+[^>]*class="[^"]*\bmin-h-screen\b/);
    assert.ok(frameAt > -1, "no app frame found");
    assert.ok(scriptAt > -1 && scriptAt < frameAt, "the script is parsed after the frame it is meant to correct");
  });

  // ── 4. small enough for the critical path ──────────────────────────────────
  check("the inline script stays small enough to sit in every response", () => {
    assert.ok(script, "no inline theme script");
    assert.ok(script.length < 1200, `inline theme script is ${script.length} bytes — too big for the critical path`);
  });

  // ── 5. the script and the runtime agree ────────────────────────────────────
  check("the inline script handles all three choices the settings offer", () => {
    const body = script || "";
    for (const choice of ["light", "dark", "system"]) {
      assert.match(body, new RegExp(`["']${choice}["']`), `the inline script does not handle \`${choice}\``);
    }
  });

  check("the inline script sets color-scheme, so browser chrome matches the page", () => {
    assert.match(script || "", /colorScheme|color-scheme/, "the script does not set color-scheme");
  });

  // ── 6. the light-styled shell is never shown to a dark device ──────────────
  check("the pre-paint shell is hidden while the theme is dark and unhydrated", () => {
    assert.ok(
      cssBlock(css, ':root[data-elsku-theme="dark"]:not([data-elsku-ready]) .elsku-app-frame'),
      "no rule hides the light-styled shell from a dark device before hydration"
    );
  });

  check("a light device never gets the hide (its first paint is already correct)", () => {
    // Scoped by the dark attribute and the un-hydrated marker; anything else would
    // blank the app for everyone or flash an empty screen after hydration.
    // Only rules that touch the app frame are audited: Tailwind ships its own
    // `.invisible` utility, and that is not this change's business.
    const hidden = [...css.matchAll(/([^{}]+)\{[^}]*visibility:\s*hidden[^}]*\}/g)]
      .map((m) => m[1].trim())
      .filter((sel) => sel.includes("elsku-app-frame"));
    assert.ok(hidden.length > 0, "nothing hides the frame, so the light shell is shown to a dark device");
    for (const selector of hidden) {
      assert.match(selector, /data-elsku-theme=\\?"?dark/, `\`${selector}\` hides content regardless of theme`);
      assert.match(selector, /:not\(\[data-elsku-ready\]\)/, `\`${selector}\` hides content even after hydration`);
    }
  });

  check("the hide has an exit that does not depend on React", () => {
    assert.match(script || "", /data-elsku-ready/, "the inline script arms no reveal");
    assert.match(script || "", /setTimeout/, "the reveal is not on a timer, so a JS failure leaves the app blank");
  });

  check("…and that exit fires far later than any hydration, never in the gap", () => {
    // The user-visible failure this prevents: the timer wins the race against `loadMe`,
    // the shell is revealed while `me` is still null, and the light-styled markup shows
    // on a dark device. 1.5s was too eager — it is inside a normal mobile round trip.
    const delay = Number((script || "").match(/setTimeout\([^,]+,\s*(\d+)\s*\)/)?.[1] || 0);
    assert.ok(delay > 0, "the reveal timer has an unreadable or absent delay");
    assert.ok(
      delay >= 3000,
      `the last-resort reveal fires after ${delay}ms, which is inside a normal hydration + first-fetch window — it must be a fallback, not a race`
    );
  });

  // ── the app and the script must write the same two things ──────────────────
  // Read from source because this is about what the *runtime* writes, which only
  // happens in a browser. If the toggle moved the attribute but not `color-scheme`,
  // or revealed the shell before adopting the stored theme, the first paint would be
  // correct and the second one wrong — the same flash, moved a few milliseconds later.
  const appSource = await readSource("src/components/ElskuApp.tsx");

  // Locate the reveal's effect by its first statement and read its dependency list
  // from the source, instead of hard-coding `}, [appearance.textSize, dark])`. That
  // literal had already gone stale once — the effect gained `appearanceLoaded` — and
  // when `indexOf` misses, `slice(start, -1)` quietly returns the rest of the file:
  // one of these three checks then passed by matching the whole component, and the
  // other two failed for a reason that had nothing to do with the behaviour.
  const effectStart = appSource.indexOf("const root = document.documentElement");
  assert.ok(effectStart > -1, "the appearance effect no longer writes to the document");
  const depsMatch = /\}, \[([^\]]*)\]\);/.exec(appSource.slice(effectStart));
  assert.ok(depsMatch, "the appearance effect's dependency list could not be found");
  const effectBody = appSource.slice(effectStart, effectStart + depsMatch.index);
  // Strip comments first: the prose around this code mentions `me` and "load", and a
  // substring match on a comment is how an earlier version of this check failed for
  // the wrong reason (`documentElement` contains "me").
  const effectCode = effectBody.replace(/\/\/[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "");
  const deps = depsMatch[1];

  check("the app clears the pre-paint hide only when it writes the theme", () => {
    assert.ok(effectCode.length > 80, "the appearance effect body could not be isolated");
    assert.match(effectCode, /setAttribute\("data-elsku-theme"/, "the app never moves the theme attribute");
    assert.match(effectCode, /colorScheme/, "the app never moves color-scheme, so browser chrome would go stale");
    assert.match(effectCode, /data-elsku-ready|__elskuReveal/, "the app never ends the pre-hydration hide");
    // Order matters: reveal last, after the theme is on the document.
    assert.ok(
      effectCode.indexOf("data-elsku-theme") < effectCode.indexOf("data-elsku-ready"),
      "the shell is revealed before the theme is applied"
    );
  });

  check("the app adopts the stored theme before it reveals anything", () => {
    // The reveal must sit in the effect that depends on the adopted appearance, not in
    // one that runs on mount with the documented default.
    assert.match(deps, /appearance\.textSize/, "the reveal no longer depends on the adopted text size");
    assert.match(deps, /\bdark\b/, "the reveal no longer depends on the adopted theme");
  });

  check("the hide is not dependent on a fetch resolving", () => {
    // `/api/auth/me` is the request the report points at ("before data loads"). The
    // reveal may not be tied to it: it belongs to the effect that adopts the theme.
    assert.doesNotMatch(
      effectCode,
      /\bme\b|\bloadMe\b|\bmeResolved\b|\bfetch\s*\(/,
      "the reveal now waits on account data; the theme is a device preference and must not depend on the network"
    );
    assert.doesNotMatch(deps, /\bme\b|meResolved/, "the reveal effect re-runs when account data lands");
  });

} finally {
  // nothing to clean up: this suite only reads
}

console.log(`\n${checks - failures}/${checks} first-paint checks passed`);
if (failures > 0) process.exit(1);
