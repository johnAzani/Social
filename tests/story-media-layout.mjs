// Photo statuses can be moved and zoomed on the canvas; the same geometry must
// survive the create/edit API and be painted by the viewer, while captions stay
// below the photo.
//
// Run: npm run test:story-media-layout

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { register } from "node:module";

register("./lib/tsx-loader.mjs", import.meta.url);

const {
  DEFAULT_STORY_MEDIA_LAYOUT,
  STORY_MEDIA_OFFSET_MAX,
  STORY_MEDIA_SCALE_MAX,
  STORY_MEDIA_SCALE_MIN,
  normalizeStoryMediaLayout,
} = await import("../src/lib/story-media-layout.ts");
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

check("photo layout defaults to centered fit and bounds zoom/offset", () => {
  assert.deepEqual(DEFAULT_STORY_MEDIA_LAYOUT, { media_x: 0, media_y: 0, media_scale: 1 });
  assert.deepEqual(normalizeStoryMediaLayout({}), DEFAULT_STORY_MEDIA_LAYOUT);
  assert.deepEqual(
    normalizeStoryMediaLayout({ media_x: 900, media_y: -900, media_scale: 9 }),
    { media_x: STORY_MEDIA_OFFSET_MAX, media_y: -STORY_MEDIA_OFFSET_MAX, media_scale: STORY_MEDIA_SCALE_MAX }
  );
  assert.equal(STORY_MEDIA_SCALE_MIN, 0.25);
});

check("malformed photo geometry is refused and PATCH can inherit the saved transform", () => {
  assert.equal(normalizeStoryMediaLayout({ media_x: "10" }), null);
  assert.equal(normalizeStoryMediaLayout({ media_y: Number.NaN }), null);
  assert.equal(normalizeStoryMediaLayout({ media_scale: Number.POSITIVE_INFINITY }), null);
  assert.deepEqual(
    normalizeStoryMediaLayout({ media_scale: 1.5 }, { media_x: 25, media_y: -12, media_scale: 1 }),
    { media_x: 25, media_y: -12, media_scale: 1.5 }
  );
});

check("photo layout participates in edit dirtiness and the publish payload", () => {
  assert.match(app, /mediaLayout\.media_x !== initialMediaLayout\.media_x/, "moving a photo marks the edit dirty");
  assert.match(app, /mediaLayout\.media_y !== initialMediaLayout\.media_y/, "moving a photo vertically marks the edit dirty");
  assert.match(app, /mediaLayout\.media_scale !== initialMediaLayout\.media_scale/, "zoom marks the edit dirty");
  assert.match(
    app,
    /media_x: mediaLayout\.media_x,\s*media_y: mediaLayout\.media_y,\s*media_scale: mediaLayout\.media_scale,/,
    "POST/PATCH carries the full photo transform"
  );
});

check("drag and pinch manipulate the photo with pointer capture and 1:1 normalized movement", () => {
  assert.match(app, /target\.closest\("\[data-story-text-overlay\]"\)\) handleMediaPointerDown\(event\)/, "photo/video pan gestures leave a text overlay target alone");
  assert.match(app, /handleMediaPointerMove\(event\);\s*handleStagePointerMove\(event\);/, "media pan and text overlay movement share the canvas");
  assert.match(app, /setPointerCapture\(event\.pointerId\)/, "drag continues when a finger leaves the photo");
  assert.match(app, /media_x: gesture\.mediaX \+ \(\(event\.clientX - gesture\.pointer\.x\) \/ stage\.width\) \* 100/, "single-finger drag moves x with the finger");
  assert.match(app, /media_y: gesture\.mediaY \+ \(\(event\.clientY - gesture\.pointer\.y\) \/ stage\.height\) \* 100/, "single-finger drag moves y with the finger");
  assert.match(app, /media_scale: gesture\.scale \* \(distance \/ gesture\.distance\)/, "pinch distance changes photo zoom");
});

check("photo controls include zoom-out, zoom-in, an accessible range and reset", () => {
  assert.match(app, /mediaZoomLabel = mediaMime\.startsWith\("video\/"\) \? "Video zoom" : "Photo zoom"/, "the same accessible slider is named for either media type");
  assert.match(app, /aria-label=\{mediaZoomLabel\}/, "the zoom slider has an accessible name");
  assert.match(app, /min=\{STORY_MEDIA_SCALE_MIN\}/, "zoom out is bounded at the minimum");
  assert.match(app, /max=\{STORY_MEDIA_SCALE_MAX\}/, "zoom in is bounded at the maximum");
  assert.match(app, /aria-label=\{`Zoom out \$\{mediaLabel\}`\}/, "there is a direct zoom-out control for photo and video");
  assert.match(app, /aria-label=\{`Zoom in \$\{mediaLabel\}`\}/, "there is a direct zoom-in control for photo and video");
  assert.match(app, /aria-label=\{`Reset \$\{mediaLabel\} position and zoom`\}/, "media can return to fit/center");
  assert.match(app, /Drag to move · pinch or use \{mediaZoomLabel\}/, "the canvas explains the gestures");
});

check("photo stays inside its canvas bounds while it is moved and zoomed out", () => {
  assert.match(app, /rotatedWidth = Math\.abs\(imageWidth \* Math\.cos\(mediaAngle\)\) \+ Math\.abs\(imageHeight \* Math\.sin\(mediaAngle\)\)/, "horizontal bounds account for the rotated image dimensions");
  assert.match(app, /rotatedHeight = Math\.abs\(imageWidth \* Math\.sin\(mediaAngle\)\) \+ Math\.abs\(imageHeight \* Math\.cos\(mediaAngle\)\)/, "vertical bounds account for the rotated image dimensions");
  assert.match(app, /Math\.abs\(rotatedWidth \* normalized\.media_scale - stage\.width\)/, "horizontal movement is bounded after rotation");
  assert.match(app, /Math\.abs\(rotatedHeight \* normalized\.media_scale - stage\.height\)/, "vertical movement is bounded after rotation");
  assert.match(app, /object-contain/, "the initial photo fit keeps the whole image available to zoom out");
});

check("photo upload sends decoded dimensions for a stable viewer frame", () => {
  assert.match(app, /readMediaDimensionsWithTimeout\(localUrl, ready\.type\)/, "a decode timeout cannot block the upload forever");
  assert.match(app, /fd\.append\("w", String\(uploadWidth\)\)/, "upload carries the photo width hint");
  assert.match(app, /fd\.append\("h", String\(uploadHeight\)\)/, "upload carries the photo height hint");
  assert.match(createRoute, /SELECT width, height, lqip FROM media_assets WHERE id = \?/, "story creation inherits measured asset dimensions");
});

check("status media accepts video uploads, measures the clip and previews it inline", () => {
  assert.match(app, /accept="image\/\*,video\/mp4,video\/webm"/, "the status picker includes common supported video formats");
  assert.match(app, /const uploadMedia = async \(file: File\)/, "photos and videos use the status upload flow");
  assert.match(app, /file\.type\.startsWith\("image\/"\) \? await compressImageFile\(file\) : file/, "video bytes are not sent through image compression");
  assert.match(app, /aria-label="Status video preview"/, "the selected video has a visible preview");
  assert.match(app, /mediaMime\.startsWith\("video\/"\)/, "video rendering follows the uploaded MIME type");
});

check("viewer paints the saved image transform without moving the caption", () => {
  assert.match(app, /left: `calc\(50% \+ \$\{storyMediaLayout\.media_x\}%\)`/, "viewer uses saved horizontal translation");
  assert.match(app, /top: `calc\(50% \+ \$\{storyMediaLayout\.media_y\}%\)`/, "viewer uses saved vertical translation");
  assert.match(app, /scale\(\$\{storyMediaLayout\.media_scale\}\)/, "viewer uses saved zoom");
  assert.match(app, /activeStory\.overlay_text && \(/, "text overlays paint above either photo or video media");
  assert.match(app, /text-center text-lg font-bold leading-snug px-3 mt-2/, "the separate photo/video caption remains below the media canvas");
});

check("Story type and additive schema migration carry photo position and zoom", () => {
  for (const field of ["media_x", "media_y", "media_scale"]) {
    assert.match(types, new RegExp(`${field}\\?: number`), `Story must type ${field}`);
    assert.match(db, new RegExp(`ALTER TABLE stories ADD COLUMN ${field} REAL NOT NULL DEFAULT`), `stories must migrate ${field}`);
  }
});

check("POST validates/defaults/inserts photo geometry, PATCH preserves and updates it", () => {
  assert.match(createRoute, /normalizeStoryMediaLayout\(body\)/, "POST uses the shared validator");
  assert.match(createRoute, /media_x, media_y and media_scale must be finite numbers/, "invalid photo geometry is a visible 400");
  assert.match(
    createRoute,
    /INSERT INTO stories \(id, author_id, content, overlay_text, media_url, media_mime, bg_color, media_width, media_height, media_lqip, audience, text_x, text_y, text_scale, text_color, text_font, text_rotation, media_x, media_y, media_scale, media_rotation, expires_at, created_at\)/,
    "POST stores photo layout with the status"
  );
  assert.match(editRoute, /normalizeStoryMediaLayout\(body, \{\s*media_x: story\.media_x,\s*media_y: story\.media_y,\s*media_scale: story\.media_scale,\s*\}\)/, "PATCH inherits omitted photo geometry");
  assert.match(
    editRoute,
    /UPDATE stories SET content = \?, overlay_text = \?, media_url = \?, media_mime = \?, bg_color = \?, audience = \?, text_x = \?, text_y = \?, text_scale = \?, text_color = \?, text_font = \?, text_rotation = \?, media_x = \?, media_y = \?, media_scale = \?, media_rotation = \? WHERE id = \?/,
    "PATCH writes photo position and zoom with the rest of the status"
  );
});

console.log(`\n${checks - failures}/${checks} story-media-layout checks passed`);
if (failures > 0) process.exit(1);
