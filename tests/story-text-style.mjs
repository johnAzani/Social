// Status text presets and formatting share one safe contract across the
// composer, API, persistence, and the published story viewer.
//
// Run: npm run test:story-text-style

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { register } from "node:module";

register("./lib/tsx-loader.mjs", import.meta.url);

const {
  DEFAULT_STORY_TEXT_BACKGROUND_COLOR,
  DEFAULT_STORY_TEXT_COLOR,
  DEFAULT_STORY_TEXT_FONT,
  DEFAULT_STORY_TEXT_FORMAT,
  STORY_TEXT_BACKGROUND_COLOR_SWATCHES,
  STORY_TEXT_COLOR_SWATCHES,
  STORY_TEXT_FONT_OPTIONS,
  getStoryTextFontFamily,
  getStoryTextFormatStyles,
  normalizeStoryTextAlignment,
  normalizeStoryTextColor,
  normalizeStoryTextFlag,
  normalizeStoryTextFont,
  normalizeStoryTextFormat,
} = await import("../src/lib/story-text-style.ts");
const app = await readFile(new URL("../src/components/ElskuApp.tsx", import.meta.url), "utf8");
const types = await readFile(new URL("../src/components/types.ts", import.meta.url), "utf8");
const db = await readFile(new URL("../src/lib/db.ts", import.meta.url), "utf8");
const createRoute = await readFile(new URL("../src/app/api/stories/route.ts", import.meta.url), "utf8");
const editRoute = await readFile(new URL("../src/app/api/stories/[id]/route.ts", import.meta.url), "utf8");
const css = await readFile(new URL("../src/app/globals.css", import.meta.url), "utf8");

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

check("legacy stories keep the white Editor typography and plain centered defaults", () => {
  assert.equal(DEFAULT_STORY_TEXT_COLOR, "#ffffff");
  assert.equal(DEFAULT_STORY_TEXT_FONT, "classic");
  assert.deepEqual(DEFAULT_STORY_TEXT_FORMAT, {
    italic: false,
    outline: false,
    alignment: "center",
    background: false,
    glow: false,
  });
  assert.match(db, /ALTER TABLE stories ADD COLUMN text_color TEXT NOT NULL DEFAULT '#ffffff'/);
  assert.match(db, /ALTER TABLE stories ADD COLUMN text_font TEXT NOT NULL DEFAULT 'classic'/);
  assert.match(types, /text_color\?: string/);
  assert.match(types, /text_font\?: string/);
});

check("custom text and highlight colors are normalized hex values, never arbitrary CSS", () => {
  assert.equal(DEFAULT_STORY_TEXT_BACKGROUND_COLOR, "#000000");
  assert.equal(normalizeStoryTextColor("#A1b2C3"), "#a1b2c3");
  assert.equal(normalizeStoryTextColor("#fff"), null);
  assert.equal(normalizeStoryTextColor("red"), null);
  assert.equal(normalizeStoryTextColor("#123456; background:url(javascript:alert(1))"), null);
  assert.equal(normalizeStoryTextColor(null), null);
  assert.ok(STORY_TEXT_COLOR_SWATCHES.length >= 8, "the text picker should include a useful preset palette");
  assert.ok(STORY_TEXT_BACKGROUND_COLOR_SWATCHES.length >= 8, "the highlight picker should include a useful preset palette");
  for (const swatch of STORY_TEXT_BACKGROUND_COLOR_SWATCHES) {
    assert.equal(normalizeStoryTextColor(swatch.value), swatch.value, `${swatch.label} is a safe highlight color`);
  }
});

check("screenshot font presets map to a safe allowlist with backward-compatible values", () => {
  const labels = new Set(STORY_TEXT_FONT_OPTIONS.map(({ label }) => label));
  for (const label of ["Signature", "Editor", "Poster", "Bubble", "Deco"]) {
    assert.ok(labels.has(label), `${label} should be available as a status font preset`);
  }
  for (const option of STORY_TEXT_FONT_OPTIONS) {
    assert.equal(normalizeStoryTextFont(option.value), option.value);
    assert.equal(getStoryTextFontFamily(option.value), option.family);
  }
  assert.equal(normalizeStoryTextFont("serif; background:url(javascript:alert(1))"), null);
  assert.equal(normalizeStoryTextFont(null), null);
});

check("format controls accept only booleans, 0/1 database flags, and three alignments", () => {
  assert.equal(normalizeStoryTextFlag(true), true);
  assert.equal(normalizeStoryTextFlag(0), false);
  assert.equal(normalizeStoryTextFlag("true"), null);
  assert.equal(normalizeStoryTextAlignment("left"), "left");
  assert.equal(normalizeStoryTextAlignment("justify"), null);
  assert.deepEqual(normalizeStoryTextFormat(undefined), DEFAULT_STORY_TEXT_FORMAT);
  assert.deepEqual(
    normalizeStoryTextFormat({
      text_italic: true,
      text_outline: 1,
      text_align: "right",
      text_background: 0,
      text_glow: true,
    }),
    { italic: true, outline: true, alignment: "right", background: false, glow: true }
  );
  assert.equal(normalizeStoryTextFormat({ text_italic: "yes" }), null);
  assert.equal(normalizeStoryTextFormat({ text_align: "justify" }), null);
});

check("format settings produce visible italics, outline, alignment, highlight and glow", () => {
  const styles = getStoryTextFormatStyles(
    { italic: true, outline: true, alignment: "left", background: true, glow: true },
    "#ff6b9d"
  );
  const customHighlight = getStoryTextFormatStyles(
    { ...DEFAULT_STORY_TEXT_FORMAT, background: true },
    "#ffffff",
    false,
    "#336699"
  );
  assert.equal(styles.fontStyle, "italic");
  assert.equal(styles.textAlign, "left");
  assert.equal(styles.backgroundColor, "rgba(0,0,0,.68)");
  assert.equal(customHighlight.backgroundColor, "rgba(51,102,153,.68)", "the saved highlight color controls the backing, independently of text color");
  assert.equal(styles.WebkitTextStroke, "1px rgba(0,0,0,.95)");
  assert.match(styles.textShadow, /0 0 14px #ff6b9d/);
  assert.equal(getStoryTextFormatStyles(DEFAULT_STORY_TEXT_FORMAT, "#ffffff").textShadow, undefined);
  assert.match(getStoryTextFormatStyles(DEFAULT_STORY_TEXT_FORMAT, "#ffffff", true).textShadow, /0 2px 8px/);
});

check("composer provides the screenshot controls, previews them, and sends their values", () => {
  assert.match(app, /role="radiogroup"\s+aria-label="Text styles"/, "font presets are presented as a selectable horizontal radio group");
  assert.match(app, /aria-label=\{`Font \$\{font\.label\}`\}/, "each preset has an accessible name");
  assert.match(app, /role="toolbar"\s+aria-label="Text formatting"/, "the screenshot's text toolbar is accessible");
  for (const label of ["Text colour", "Italic text", "Text outline", "Text background", "Text glow"]) {
    assert.ok(app.includes(`aria-label=\"${label}`), `${label} should have an accessible control`);
  }
  assert.match(app, /aria-label=\{`Text alignment \$\{textFormat\.alignment\}`\}/, "alignment should announce its current value");
  assert.match(app, /aria-label="Custom text colour"/, "a custom text-color picker remains available beside swatches");
  assert.match(app, /role="group" aria-label="Text background colour"/, "highlight color is a separate accessible control group");
  assert.match(app, /aria-label=\{`Text background colour \$\{label\}`\}/, "each highlight swatch has a descriptive accessible name");
  assert.match(app, /aria-label="Custom text background colour"/, "the highlight has an independent custom color picker");
  assert.match(app, /text_color: textColor/);
  assert.match(app, /text_background_color: textBackgroundColor/);
  assert.match(app, /text_font: textFont/);
  assert.match(app, /text_italic: textFormat\.italic/);
  assert.match(app, /text_outline: textFormat\.outline/);
  assert.match(app, /text_align: textFormat\.alignment/);
  assert.match(app, /text_background: textFormat\.background/);
  assert.match(app, /text_glow: textFormat\.glow/);
  assert.match(app, /getStoryTextFormatStyles\(\s*textFormat,\s*textColor,\s*Boolean\(mediaUrl\),\s*textBackgroundColor\s*\)/);
  assert.match(app, /rows=\{1\}\s+cols=\{10\}/, "the editor uses a one-line minimum rather than a fixed four-row canvas-sized field");
  assert.match(app, /className="status-text-editor[^\"]*select-text/, "the editor remains selectable while its backing hugs the field content");
  assert.match(css, /\.status-text-editor\s*\{[^}]*field-sizing:\s*content;[^}]*max-width:\s*88%/s, "the text field grows with its text and stays within the canvas");
});

check("published viewer restores and paints the saved text format for text and media overlays", () => {
  assert.match(app, /normalizeStoryTextColor\(activeStory\.text_color\)/);
  assert.match(app, /normalizeStoryTextColor\(activeStory\.text_background_color\)/);
  assert.match(app, /normalizeStoryTextFont\(activeStory\.text_font\)/);
  assert.match(app, /normalizeStoryTextFormat\(activeStory\)/);
  assert.match(app, /getStoryTextFormatStyles\([\s\S]*?Boolean\(activeStory\.media_url\)/);
  assert.match(app, /\.\.\.storyTextFormatStyles/);
  assert.match(app, /fontFamily: storyTextFontFamily/);
});

check("schema and Story type persist every formatting control with legacy-safe defaults", () => {
  for (const [field, sql] of [
    ["text_italic", /ALTER TABLE stories ADD COLUMN text_italic INTEGER NOT NULL DEFAULT 0/],
    ["text_outline", /ALTER TABLE stories ADD COLUMN text_outline INTEGER NOT NULL DEFAULT 0/],
    ["text_align", /ALTER TABLE stories ADD COLUMN text_align TEXT NOT NULL DEFAULT 'center'/],
    ["text_background", /ALTER TABLE stories ADD COLUMN text_background INTEGER NOT NULL DEFAULT 0/],
    ["text_glow", /ALTER TABLE stories ADD COLUMN text_glow INTEGER NOT NULL DEFAULT 0/],
  ]) {
    assert.match(db, sql);
    assert.match(types, new RegExp(`${field}\\?: (?:number|string)`));
  }
  assert.match(db, /ALTER TABLE stories ADD COLUMN text_background_color TEXT NOT NULL DEFAULT '#000000'/);
  assert.match(types, /text_background_color\?: string/);
});

check("create and edit routes validate, persist, and preserve the formatting fields", () => {
  assert.match(createRoute, /normalizeStoryTextFormat\(body\)/);
  assert.match(createRoute, /text formatting is not supported/);
  assert.match(createRoute, /text_color, text_font, text_italic, text_outline, text_align, text_background, text_background_color, text_glow, text_rotation/);
  assert.match(createRoute, /text_background_color must be a six-digit hex color/);
  assert.match(createRoute, /Number\(textFormat\.italic\),\s*Number\(textFormat\.outline\),\s*textFormat\.alignment,\s*Number\(textFormat\.background\),\s*textBackgroundColor,\s*Number\(textFormat\.glow\)/);
  assert.match(editRoute, /has\("text_italic"\) \? body\.text_italic : story\.text_italic/);
  assert.match(editRoute, /has\("text_align"\) \? body\.text_align : story\.text_align/);
  assert.match(editRoute, /has\("text_background_color"\)[\s\S]*?story\.text_background_color/);
  assert.match(editRoute, /text formatting is not supported/);
  assert.match(editRoute, /text_italic = \?, text_outline = \?, text_align = \?, text_background = \?, text_background_color = \?, text_glow = \?/);
});

console.log(`\n${checks - failures}/${checks} story-text-style checks passed`);
if (failures > 0) process.exit(1);
