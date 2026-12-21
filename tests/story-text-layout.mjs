// Text-only statuses are movable, resizable canvas objects. The layout has to
// survive the whole trip: gestures -> POST/PATCH -> SQLite -> Stories GET ->
// the viewer. Photo captions deliberately keep their existing below-photo
// position; this contract is for text on the coloured status canvas.
//
// Run: npm run test:story-text-layout

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { register } from "node:module";

register("./lib/tsx-loader.mjs", import.meta.url);

const { DEFAULT_STORY_TEXT_LAYOUT, STORY_TEXT_SCALE_MAX, STORY_TEXT_SCALE_MIN, normalizeStoryTextLayout } =
  await import("../src/lib/story-text-layout.ts");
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

check("layout has a stable default and clamps every axis/size to its contract", () => {
  assert.deepEqual(DEFAULT_STORY_TEXT_LAYOUT, { text_x: 50, text_y: 50, text_scale: 1 });
  assert.deepEqual(normalizeStoryTextLayout({}), DEFAULT_STORY_TEXT_LAYOUT);
  assert.deepEqual(
    normalizeStoryTextLayout({ text_x: -12, text_y: 145, text_scale: 9 }),
    { text_x: 0, text_y: 100, text_scale: STORY_TEXT_SCALE_MAX }
  );
  assert.equal(STORY_TEXT_SCALE_MIN, 0.5);
});

check("non-numeric layout input is refused instead of entering CSS or SQLite", () => {
  assert.equal(normalizeStoryTextLayout({ text_x: "25" }), null);
  assert.equal(normalizeStoryTextLayout({ text_y: Number.NaN }), null);
  assert.equal(normalizeStoryTextLayout({ text_scale: Number.POSITIVE_INFINITY }), null);
  assert.deepEqual(
    normalizeStoryTextLayout({ text_scale: 1.5 }, { text_x: 72, text_y: 31, text_scale: 1 }),
    { text_x: 72, text_y: 31, text_scale: 1.5 }
  );
});

check("composer publishes the exact layout the member arranged", () => {
  assert.match(
    app,
    /body: JSON\.stringify\(\{\s*content,\s*bg_color: bgColor,\s*media_url: mediaUrl,\s*media_mime: mediaMime,\s*audience,\s*text_x: textLayout\.text_x,\s*text_y: textLayout\.text_y,\s*text_scale: textLayout\.text_scale,\s*media_x: mediaLayout\.media_x,\s*media_y: mediaLayout\.media_y,\s*media_scale: mediaLayout\.media_scale,\s*\}\)/,
    "the POST and PATCH payload must carry x, y and scale"
  );
  assert.match(app, /textLayout\.text_x !== initialTextLayout\.text_x/, "moving text makes an edit dirty");
  assert.match(app, /textLayout\.text_scale !== initialTextLayout\.text_scale/, "resizing text makes an edit dirty");
});

check("canvas drag moves text, a two-pointer pinch moves and scales it, and arrows work too", () => {
  assert.match(app, /onPointerDown=\{mediaUrl \? handleMediaPointerDown : handleStagePointerDown\}/, "canvas dispatches to the text gesture when no photo is present");
  assert.match(app, /onPointerMove=\{mediaUrl \? handleMediaPointerMove : handleStagePointerMove\}/, "canvas dispatches text movement when no photo is present");
  assert.match(app, /setPointerCapture\(event\.pointerId\)/, "the drag must continue when a finger leaves the text glyphs");
  assert.match(app, /text_x: gesture\.textX \+ \(\(center\.x - gesture\.center\.x\) \/ stage\.width\) \* 100/, "pinch center movement persists as normalized x");
  assert.match(app, /text_scale: gesture\.scale \* \(distance \/ gesture\.distance\)/, "pinch distance changes the saved scale");
  assert.match(app, /event\.key === "ArrowLeft"/, "keyboard users can nudge the text");
});

check("text size is adjustable, bounded, and has accessible +/- controls", () => {
  assert.match(app, /aria-label="Text size"/, "range has an accessible name");
  assert.match(app, /min=\{STORY_TEXT_SCALE_MIN\}/, "the smallest supported scale is explicit");
  assert.match(app, /max=\{STORY_TEXT_SCALE_MAX\}/, "the largest supported scale is explicit");
  assert.match(app, /aria-label="Decrease text size"/, "a non-drag size control exists");
  assert.match(app, /aria-label="Increase text size"/, "a non-drag size control exists");
});

check("text-only viewer paints the saved position and scale; photo captions stay below the photo", () => {
  assert.match(app, /left: `\$\{storyTextLayout\.text_x\}%`/, "viewer reads normalized x");
  assert.match(app, /top: `\$\{storyTextLayout\.text_y\}%`/, "viewer reads normalized y");
  assert.match(app, /scale\(\$\{storyTextLayout\.text_scale\}\)/, "viewer reads the saved scale");
  assert.match(app, /text-center text-lg font-bold leading-snug px-3 mt-2/, "photo content remains a below-photo caption");
});

check("Story's type and the additive database migration carry all three layout fields", () => {
  for (const field of ["text_x", "text_y", "text_scale"]) {
    assert.match(types, new RegExp(`${field}\\?: number`), `Story must type ${field}`);
    assert.match(db, new RegExp(`ALTER TABLE stories ADD COLUMN ${field} REAL NOT NULL DEFAULT`), `stories must migrate ${field}`);
  }
});

check("POST validates, defaults and inserts the layout", () => {
  assert.match(createRoute, /normalizeStoryTextLayout\(body\)/, "POST uses the shared validator");
  assert.match(createRoute, /text_x, text_y and text_scale must be finite numbers/, "invalid layout is a visible 400");
  assert.match(
    createRoute,
    /INSERT INTO stories \(id, author_id, content, media_url, media_mime, bg_color, media_width, media_height, media_lqip, audience, text_x, text_y, text_scale, media_x, media_y, media_scale, expires_at, created_at\)/,
    "POST writes placement/scale with the row"
  );
  assert.match(createRoute, /textLayout\.text_x,\s*textLayout\.text_y,\s*textLayout\.text_scale/, "INSERT values match those columns");
});

check("PATCH preserves omitted fields and updates layout atomically with the story", () => {
  assert.match(editRoute, /normalizeStoryTextLayout\(body, \{\s*text_x: story\.text_x,\s*text_y: story\.text_y,\s*text_scale: story\.text_scale,\s*\}\)/, "an edit that changes only a caption keeps the current placement");
  assert.match(
    editRoute,
    /UPDATE stories SET content = \?, media_url = \?, media_mime = \?, bg_color = \?, audience = \?, text_x = \?, text_y = \?, text_scale = \?, media_x = \?, media_y = \?, media_scale = \? WHERE id = \?/,
    "PATCH persists geometry in the same update"
  );
});

console.log(`\n${checks - failures}/${checks} story-text-layout checks passed`);
if (failures > 0) process.exit(1);
