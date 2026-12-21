// Story canvas typography has a constrained API contract and one shared set of
// values for the editor, persistence, and the published viewer.
//
// Run: npm run test:story-text-style

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { register } from "node:module";

register("./lib/tsx-loader.mjs", import.meta.url);

const {
  DEFAULT_STORY_TEXT_COLOR,
  DEFAULT_STORY_TEXT_FONT,
  STORY_TEXT_COLOR_SWATCHES,
  STORY_TEXT_FONT_OPTIONS,
  getStoryTextFontFamily,
  normalizeStoryTextColor,
  normalizeStoryTextFont,
} = await import("../src/lib/story-text-style.ts");
const app = await readFile(new URL("../src/components/ElskuApp.tsx", import.meta.url), "utf8");
const types = await readFile(new URL("../src/components/types.ts", import.meta.url), "utf8");
const db = await readFile(new URL("../src/lib/db.ts", import.meta.url), "utf8");
const createRoute = await readFile(new URL("../src/app/api/stories/route.ts", import.meta.url), "utf8");
const editRoute = await readFile(new URL("../src/app/api/stories/[id]/route.ts", import.meta.url), "utf8");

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

check("legacy statuses keep the white classic default", () => {
  assert.equal(DEFAULT_STORY_TEXT_COLOR, "#ffffff");
  assert.equal(DEFAULT_STORY_TEXT_FONT, "classic");
  assert.match(db, /ALTER TABLE stories ADD COLUMN text_color TEXT NOT NULL DEFAULT '#ffffff'/);
  assert.match(db, /ALTER TABLE stories ADD COLUMN text_font TEXT NOT NULL DEFAULT 'classic'/);
  assert.match(types, /text_color\?: string/);
  assert.match(types, /text_font\?: string/);
});

check("custom text colors are normalized hex values, never arbitrary CSS", () => {
  assert.equal(normalizeStoryTextColor("#A1b2C3"), "#a1b2c3");
  assert.equal(normalizeStoryTextColor("#fff"), null);
  assert.equal(normalizeStoryTextColor("red"), null);
  assert.equal(normalizeStoryTextColor("#123456; background:url(javascript:alert(1))"), null);
  assert.equal(normalizeStoryTextColor(null), null);
  assert.ok(STORY_TEXT_COLOR_SWATCHES.length >= 8, "the picker should include a useful preset palette");
});

check("font choices are a safe allowlist with a family for each option", () => {
  assert.ok(STORY_TEXT_FONT_OPTIONS.length >= 4, "several typefaces should be available");
  for (const option of STORY_TEXT_FONT_OPTIONS) {
    assert.equal(normalizeStoryTextFont(option.value), option.value);
    assert.equal(getStoryTextFontFamily(option.value), option.family);
  }
  assert.equal(normalizeStoryTextFont("serif; background:url(javascript:alert(1))"), null);
  assert.equal(normalizeStoryTextFont(null), null);
});

check("the composer previews and sends selected color and font", () => {
  assert.match(app, /aria-label="Text style"/, "the stage has an accessible typography control");
  assert.match(app, /aria-label="Custom text colour"/, "a custom color picker is available alongside swatches");
  assert.match(app, /aria-label=\{`Font \$\{font\.label\}`\}/, "font options have accessible names");
  assert.match(app, /text_color: textColor/);
  assert.match(app, /text_font: textFont/);
  assert.match(app, /color: textColor/);
  assert.match(app, /fontFamily: getStoryTextFontFamily\(textFont\)/);
});

check("the status viewer reads the persisted typography for text and media overlays", () => {
  assert.match(app, /normalizeStoryTextColor\(activeStory\.text_color\)/);
  assert.match(app, /normalizeStoryTextFont\(activeStory\.text_font\)/);
  assert.match(app, /color: storyTextColor/);
  assert.match(app, /fontFamily: storyTextFontFamily/);
});

check("create and edit routes validate, persist, and preserve typography", () => {
  assert.match(createRoute, /normalizeStoryTextColor\(body\.text_color\)/);
  assert.match(createRoute, /normalizeStoryTextFont\(body\.text_font\)/);
  assert.match(createRoute, /text_color, text_font, text_rotation, media_x/);
  assert.match(editRoute, /has\("text_color"\)/);
  assert.match(editRoute, /has\("text_font"\)/);
  assert.match(editRoute, /text_color = \?, text_font = \?/);
});

console.log(`\n${checks - failures}/${checks} story-text-style checks passed`);
if (failures > 0) process.exit(1);
