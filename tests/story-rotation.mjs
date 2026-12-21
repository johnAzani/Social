// Status media and canvas text rotate independently; bounded angles survive
// composer updates, API validation, the story row, and published rendering.
//
// Run: npm run test:story-rotation

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { register } from "node:module";

register("./lib/tsx-loader.mjs", import.meta.url);

const {
  DEFAULT_STORY_ROTATION,
  STORY_ROTATION_MIN,
  STORY_ROTATION_MAX,
  addStoryRotation,
  normalizeStoryRotation,
  shortestStoryRotationDelta,
} = await import("../src/lib/story-rotation.ts");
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

check("rotation defaults upright and stays within a half-turn", () => {
  assert.equal(DEFAULT_STORY_ROTATION, 0);
  assert.equal(STORY_ROTATION_MIN, -180);
  assert.equal(STORY_ROTATION_MAX, 180);
  assert.equal(normalizeStoryRotation(undefined), 0);
  assert.equal(normalizeStoryRotation(32.5), 32.5);
  assert.equal(normalizeStoryRotation(210), 180);
  assert.equal(normalizeStoryRotation(-240), -180);
  assert.equal(normalizeStoryRotation("90"), null);
  assert.equal(normalizeStoryRotation(Number.NaN), null);
});

check("touch rotation uses the shortest wraparound turn and stays bounded", () => {
  assert.equal(addStoryRotation(170, 15), -175);
  assert.equal(addStoryRotation(-170, -15), 175);
  assert.equal(addStoryRotation(0, 15), 15);
  assert.equal(shortestStoryRotationDelta(179, -179), 2);
  assert.equal(shortestStoryRotationDelta(-179, 179), -2);
  assert.equal(shortestStoryRotationDelta(0, 45), 45);
});

check("the composer removes sliders and routes every touch in a gesture to one layer", () => {
  assert.doesNotMatch(app, /type="range"/, "status editing uses touch gestures instead of range sliders");
  assert.doesNotMatch(app, /Text size|Text angle|Media angle|Photo zoom|Video zoom/);
  assert.match(app, /const gestureTargetRef = useRef<GestureTarget \| null>\(null\)/);
  assert.match(app, /const owner = gestureTargetRef\.current \?\?/);
  assert.match(app, /gestureTargetRef\.current = "media"/);
  assert.match(app, /gestureTargetRef\.current = "text"/);
  assert.match(app, /gestureTargetRef\.current = null/);
  assert.match(app, /touchAction: mediaUrl \|\| \(!editingText && stageText\.trim\(\)\) \? "none" : "auto"/);
});

check("two-finger pinch and twist independently update text and media angles", () => {
  assert.match(app, /mode: "transform"/);
  assert.match(app, /angle: pointerPairAngle\(a, b\)/);
  assert.match(app, /shortestStoryRotationDelta\(gesture\.angle, angle\)/);
  assert.match(app, /applyTextTransform\([\s\S]*?text_scale: gesture\.scale \* \(distance \/ gesture\.distance\),[\s\S]*?\}, rotation\);/);
  assert.match(app, /applyMediaTransform\([\s\S]*?media_scale: gesture\.scale \* \(distance \/ gesture\.distance\),[\s\S]*?\}, rotation\);/);
  assert.match(app, /text_rotation: textRotation/);
  assert.match(app, /media_rotation: mediaRotation/);
});

check("both composer and viewer rotate the media and text around their centers", () => {
  assert.match(app, /rotate\(\$\{mediaRotation\}deg\) scale\(\$\{mediaLayout\.media_scale\}\)/);
  assert.match(app, /rotate\(\$\{textRotation\}deg\) scale\(\$\{textLayout\.text_scale\}\)/);
  assert.match(app, /rotate\(\$\{storyMediaRotation\}deg\) scale\(\$\{storyMediaLayout\.media_scale\}\)/);
  assert.match(app, /rotate\(\$\{storyTextRotation\}deg\) scale\(\$\{storyTextLayout\.text_scale\}\)/);
});

check("story types and additive columns persist independent rotations", () => {
  assert.match(types, /text_rotation\?: number/);
  assert.match(types, /media_rotation\?: number/);
  assert.match(db, /ALTER TABLE stories ADD COLUMN text_rotation REAL NOT NULL DEFAULT 0/);
  assert.match(db, /ALTER TABLE stories ADD COLUMN media_rotation REAL NOT NULL DEFAULT 0/);
});

check("create and edit APIs validate and retain omitted rotation fields", () => {
  assert.match(createRoute, /normalizeStoryRotation\(body\.text_rotation\)/);
  assert.match(createRoute, /normalizeStoryRotation\(body\.media_rotation\)/);
  assert.match(createRoute, /text_rotation, media_x, media_y, media_scale, media_rotation/);
  assert.match(editRoute, /normalizeStoryRotation\(has\("text_rotation"\) \? body\.text_rotation : story\.text_rotation\)/);
  assert.match(editRoute, /normalizeStoryRotation\(has\("media_rotation"\) \? body\.media_rotation : story\.media_rotation\)/);
  assert.match(editRoute, /text_rotation = \?/);
  assert.match(editRoute, /media_rotation = \?/);
});

console.log(`\n${checks - failures}/${checks} story-rotation checks passed`);
if (failures > 0) process.exit(1);
