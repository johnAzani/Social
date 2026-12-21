// The status composer is the WhatsApp-style full screen — preview, caption,
// "Your story" / "Close Friends", one send — and Close Friends is a real
// audience, not a label: the feed, the chat-row rings, the view recorder and
// the picker's API all enforce the same list.
//
// The composer keeps the caption as a separate below-media field while the
// optional overlay_text and its saved layout are painted over photos/videos.
// This suite also pins down the real audience filter: a 'close' status the feed
// forgets to filter is a privacy hole wearing a green pill.
//
// Contract:
//   * compose sends { content, overlay_text, text_color, text_font, italic,
//     outline, alignment, background, glow, bg_color, media_url, media_mime,
//     audience, text_x, text_y, text_scale, rotations, media_x, media_y,
//     media_scale } from a full-screen surface with Back
//     (discard-confirm), the caption field, audience pills and one send;
//   * POST/PATCH validate the audience — an unknown value is a 400, never a
//     silent widening;
//   * GET /api/stories and the chat-row rings show 'close' only to the author
//     or a listed friend who also follows;
//   * POST /api/stories/[id]/view refuses a viewer the feed would not show;
//   * /api/close-friends only accepts people the member follows, capped;
//   * account deletion drops close-friends rows both ways (D1 enforces no FKs).
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const appSource = await readFile(new URL("../src/components/ElskuApp.tsx", import.meta.url), "utf8");
const storiesRoute = await readFile(new URL("../src/app/api/stories/route.ts", import.meta.url), "utf8");
const storyIdRoute = await readFile(new URL("../src/app/api/stories/[id]/route.ts", import.meta.url), "utf8");
const viewRoute = await readFile(new URL("../src/app/api/stories/[id]/view/route.ts", import.meta.url), "utf8");
const cfRoute = await readFile(new URL("../src/app/api/close-friends/route.ts", import.meta.url), "utf8");
const dbSource = await readFile(new URL("../src/lib/db.ts", import.meta.url), "utf8");
const rowsSource = await readFile(new URL("../src/lib/conversationRows.ts", import.meta.url), "utf8");
const deletionSource = await readFile(new URL("../src/lib/account-deletion.ts", import.meta.url), "utf8");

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

check("the composer is the full screen the screenshot asked for", () => {
  assert.match(appSource, /className="fixed inset-0 z-50 bg-black text-white flex flex-col overflow-hidden"/, "compose surface must be full-screen without disabling editable-field selection");
  assert.match(appSource, /className="status-text-editor[^\"]*select-text/, "status text remains selectable while editing");
  assert.match(appSource, /aria-label="Back"/, "a Back button must exist");
  assert.match(appSource, /Discard this status\?/, "Back with work on screen must cost a word first");
  assert.match(appSource, /placeholder="Add a caption\.\.\."/, "the caption field is the screenshot's bottom input");
  assert.match(appSource, /Your story\s*<\/button>/, "the Your story pill");
  assert.match(appSource, /Close Friends\s*<\/button>/, "the Close Friends pill");
  assert.match(appSource, /aria-label=\{isEdit \? "Save status" : "Publish status"\}/, "one send button, labelled for both paths");
});

check("the composer uses a clean, safe-area-aware responsive layout with accessible audience controls", () => {
  assert.match(appSource, /pt-\[max\(0\.75rem,env\(safe-area-inset-top\)\)\]/, "the header clears a device notch and status bar");
  assert.match(appSource, /pb-\[max\(0\.75rem,env\(safe-area-inset-bottom\)\)\]/, "the share dock clears the home indicator");
  assert.match(appSource, /overflow-hidden transition-colors duration-300/, "the preview canvas stays contained while background colors change");
  assert.match(appSource, /aria-label="Share audience"/, "audience choices are grouped accessibly");
  assert.match(appSource, /aria-checked=\{audience === "all"\}/, "Your story exposes its selected state");
  assert.match(appSource, /aria-checked=\{audience === "close"\}/, "Close Friends exposes its selected state");
  assert.match(appSource, /aria-label="Text tools"/, "a side-rail control reveals text tools on demand");
  assert.match(appSource, /const \[showTextTools, setShowTextTools\] = useState\(false\)/, "formatting controls start hidden");
  assert.match(appSource, /onContextMenu=\{\(event\) => \{[\s\S]*?target\.closest\("textarea, input\[type='text'\], input:not\(\[type\]\), \[contenteditable='true'\]"\)[\s\S]*?event\.preventDefault\(\);/, "Android's native menu is suppressed on canvas controls but left available in editable fields");
  assert.match(appSource, /role="toolbar"\s+aria-label="Text formatting"/, "the compact formatting toolbar stays labelled when expanded");
});

check("status media picker accepts images plus MP4/WebM videos and previews clips inline", () => {
  assert.match(appSource, /accept="image\/\*,video\/mp4,video\/webm"/, "picker accepts images, MP4 and WebM");
  assert.match(appSource, /const uploadMedia = async \(file: File\)/, "photo/video uploads share the story upload path");
  assert.match(appSource, /<video[\s\S]*?aria-label="Status video preview"[\s\S]*?onLoadedMetadata=\{handleMediaLoad\}/, "video preview has controls and supplies the same media dimensions");
  assert.match(appSource, /readMediaDimensionsWithTimeout\(localUrl, ready\.type\)/, "the viewer receives measured photo/video dimensions");
});

check("the composer sends the audience with the status", () => {
  assert.match(
    appSource,
    /body: JSON\.stringify\(\{\s*content,\s*overlay_text: overlayText,\s*text_color: textColor,\s*text_font: textFont,\s*text_italic: textFormat\.italic,\s*text_outline: textFormat\.outline,\s*text_align: textFormat\.alignment,\s*text_background: textFormat\.background,\s*text_background_color: textBackgroundColor,\s*text_glow: textFormat\.glow,\s*text_rotation: textRotation,\s*media_rotation: mediaRotation,\s*bg_color: bgColor,\s*media_url: mediaUrl,\s*media_mime: mediaMime,\s*audience,\s*text_x: textLayout\.text_x,\s*text_y: textLayout\.text_y,\s*text_scale: textLayout\.text_scale,\s*media_x: mediaLayout\.media_x,\s*media_y: mediaLayout\.media_y,\s*media_scale: mediaLayout\.media_scale,\s*\}\)/,
    "POST/PATCH must carry content, bg, media, mime, audience, placement and scale"
  );
});

check("media captions stay below while optional text overlays are editable and persisted", () => {
  assert.ok(!/fontStyle/.test(appSource), "font choices that never reach the server are gone");
  assert.match(appSource, /placeholder=\{mediaUrl \? "Add text over your media\.\.\." : "Type your status\.\.\."\}/, "Aa opens an on-media text editor for photo/video stories");
  assert.match(appSource, /overlay_text: overlayText/, "the overlay is sent separately from the caption");
  assert.match(appSource, /activeStory\.overlay_text/, "the viewer paints the saved overlay");
  assert.match(appSource, /role="radiogroup"\s+aria-label="Text styles"/, "font preset controls are available in the composer");
  assert.match(appSource, /role="toolbar"\s+aria-label="Text formatting"/, "text formatting controls are available on the canvas");
  assert.match(appSource, /text_color: textColor/);
  assert.match(appSource, /text_font: textFont/);
  assert.match(appSource, /color: storyTextColor/);
  assert.match(appSource, /fontFamily: storyTextFontFamily/);
  assert.match(appSource, /placeholder="Add a caption\.\.\."/, "the existing below-media caption remains available");
});

check("POST validates the audience instead of coercing it", () => {
  assert.match(storiesRoute, /audience must be 'all' or 'close'/, "an unknown audience must 400");
  assert.match(storiesRoute, /body\.audience === undefined \? "all" : String\(body\.audience\)/, "absent means all; present is taken literally");
  assert.match(storiesRoute, /text_background_color must be a six-digit hex color/, "the editable highlight color must be validated");
  assert.match(storiesRoute, /INSERT INTO stories \(id, author_id, content, overlay_text, media_url, media_mime, bg_color, media_width, media_height, media_lqip, audience, text_x, text_y, text_scale, text_color, text_font, text_italic, text_outline, text_align, text_background, text_background_color, text_glow, text_rotation, media_x, media_y, media_scale, media_rotation, expires_at, created_at\)/, "the INSERT writes overlay text, audience, text layout, and media layout");
});

check("the feed shows a close status only to its people", () => {
  assert.match(
    storiesRoute,
    /AND \(s\.audience = 'all' OR s\.author_id = \? OR EXISTS \(\s*SELECT 1 FROM close_friends cf WHERE cf\.user_id = s\.author_id AND cf\.friend_id = \?\)\)/,
    "GET /api/stories must filter by audience (author OR listed friend)"
  );
  assert.match(
    rowsSource,
    /AND \(s\.audience = 'all' OR s\.author_id = \? OR EXISTS \(\s*SELECT 1 FROM close_friends cf WHERE cf\.user_id = s\.author_id AND cf\.friend_id = \?\)\)/,
    "the chat-row status rings must count the same stories the feed shows"
  );
});

check("the view recorder refuses a viewer the feed would hide", () => {
  assert.match(viewRoute, /SELECT author_id, audience, expires_at FROM stories WHERE id = \?/, "the recorder reads the audience first");
  assert.match(viewRoute, /if \(!allowed\) \{/, "an allow decision gates the insert");
  assert.match(viewRoute, /status: 403/, "a refused view is a 403, not a silent drop");
  assert.ok(
    viewRoute.indexOf("if (!allowed)") < viewRoute.indexOf("INSERT OR IGNORE INTO story_views"),
    "the gate must sit above the insert"
  );
  assert.match(viewRoute, /story\.audience === "all"/, "a follower sees an all-status");
  assert.match(viewRoute, /FROM close_friends WHERE user_id = \? AND friend_id = \?/, "a listed friend sees a close one");
});

check("PATCH keeps the audience honest too", () => {
  assert.match(storyIdRoute, /audience must be 'all' or 'close'/, "edit path validates like the create path");
  assert.match(storyIdRoute, /UPDATE stories SET content = \?, overlay_text = \?, media_url = \?, media_mime = \?, media_width = \?, media_height = \?, media_lqip = \?, bg_color = \?, audience = \?, text_x = \?, text_y = \?, text_scale = \?, text_color = \?, text_font = \?, text_italic = \?, text_outline = \?, text_align = \?, text_background = \?, text_background_color = \?, text_glow = \?, text_rotation = \?, media_x = \?, media_y = \?, media_scale = \?, media_rotation = \? WHERE id = \?/, "the UPDATE writes caption, overlay, media preview metadata, audience, text layout, and media layout");
});

check("the close-friends API only accepts people you follow", () => {
  assert.match(cfRoute, /Close friends can only include accounts you follow/, "strangers cannot be hand-crafted onto a list");
  assert.match(cfRoute, /SELECT following_id as id FROM follows WHERE follower_id = \?/, "the check reads the follow edge");
  assert.match(cfRoute, /MAX_CLOSE_FRIENDS = 50/, "the list is bounded");
});

check("the schema and the deletion path carry the new table", () => {
  assert.match(dbSource, /CREATE TABLE IF NOT EXISTS close_friends \(/, "close_friends lives in db.ts with the other shared tables");
  assert.match(dbSource, /ALTER TABLE stories ADD COLUMN audience TEXT NOT NULL DEFAULT 'all'/, "stories gain the audience column");
  assert.match(dbSource, /ALTER TABLE stories ADD COLUMN overlay_text TEXT NOT NULL DEFAULT ''/, "stories gain a separate optional text-overlay column");
  assert.match(dbSource, /ALTER TABLE stories ADD COLUMN text_color TEXT NOT NULL DEFAULT '#ffffff'/, "legacy stories keep the default text color");
  assert.match(dbSource, /ALTER TABLE stories ADD COLUMN text_background_color TEXT NOT NULL DEFAULT '#000000'/, "legacy stories keep the black highlight default");
  assert.match(dbSource, /ALTER TABLE stories ADD COLUMN text_font TEXT NOT NULL DEFAULT 'classic'/, "legacy stories keep the default text font");
  assert.match(dbSource, /ALTER TABLE stories ADD COLUMN text_rotation REAL NOT NULL DEFAULT 0/, "legacy text stays upright by default");
  assert.match(dbSource, /ALTER TABLE stories ADD COLUMN media_rotation REAL NOT NULL DEFAULT 0/, "legacy media stays upright by default");
  assert.match(deletionSource, /\{ table: "close_friends", column: "user_id" \}/, "their own list dies with them");
  assert.match(deletionSource, /\{ table: "close_friends", column: "friend_id" \}/, "they drop off every list that named them (D1 enforces no FKs)");
});

console.log(`\n${checks - failures}/${checks} status-compose checks passed`);
if (failures > 0) process.exit(1);
