// The status composer is the WhatsApp-style full screen — preview, caption,
// "Your story" / "Close Friends", one send — and Close Friends is a real
// audience, not a label: the feed, the chat-row rings, the view recorder and
// the picker's API all enforce the same list.
//
// This suite exists because the old composer was a centred card that promised
// things the viewer never did: text drawn ON the photo (the viewer renders
// content as a caption BELOW it), font buttons that were never sent to the
// server, and no audience at all. It also exists because a 'close' status
// that the feed forgets to filter is a privacy hole wearing a green pill —
// so every server clause here is pinned at the call site AND mutation-proved.
//
// Contract:
//   * compose sends { content, bg_color, media_url, media_mime, audience,
//     text_x, text_y, text_scale, media_x, media_y, media_scale } from a full-screen surface with Back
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
  assert.match(appSource, /className="fixed inset-0 z-50 bg-black text-white flex flex-col"/, "compose surface must be full-screen");
  assert.match(appSource, /aria-label="Back"/, "a Back button must exist");
  assert.match(appSource, /Discard this status\?/, "Back with work on screen must cost a word first");
  assert.match(appSource, /placeholder="Add a caption\.\.\."/, "the caption field is the screenshot's bottom input");
  assert.match(appSource, /Your story\s*<\/button>/, "the Your story pill");
  assert.match(appSource, /Close Friends\s*<\/button>/, "the Close Friends pill");
  assert.match(appSource, /aria-label=\{isEdit \? "Save status" : "Publish status"\}/, "one send button, labelled for both paths");
});

check("the composer sends the audience with the status", () => {
  assert.match(
    appSource,
    /body: JSON\.stringify\(\{\s*content,\s*bg_color: bgColor,\s*media_url: mediaUrl,\s*media_mime: mediaMime,\s*audience,\s*text_x: textLayout\.text_x,\s*text_y: textLayout\.text_y,\s*text_scale: textLayout\.text_scale,\s*media_x: mediaLayout\.media_x,\s*media_y: mediaLayout\.media_y,\s*media_scale: mediaLayout\.media_scale,\s*\}\)/,
    "POST/PATCH must carry content, bg, media, mime, audience, placement and scale"
  );
});

check("the composer never draws what the viewer will not render", () => {
  // The old font row changed a preview the viewers never see (the route
  // accepts no font; the viewer renders content in its own weight).
  assert.ok(!/fontStyle/.test(appSource), "font choices that never reach the server are gone");
  // Text lands in the caption the viewer renders below the photo — no
  // overlay textarea sitting on the image.
  assert.ok(
    !/placeholder="Tap to type your story\.\.\."/.test(appSource),
    "the overlay-on-photo textarea is gone; content is the caption"
  );
});

check("POST validates the audience instead of coercing it", () => {
  assert.match(storiesRoute, /audience must be 'all' or 'close'/, "an unknown audience must 400");
  assert.match(storiesRoute, /body\.audience === undefined \? "all" : String\(body\.audience\)/, "absent means all; present is taken literally");
  assert.match(storiesRoute, /INSERT INTO stories \(id, author_id, content, media_url, media_mime, bg_color, media_width, media_height, media_lqip, audience, text_x, text_y, text_scale, media_x, media_y, media_scale, expires_at, created_at\)/, "the INSERT writes audience, text layout, and photo layout");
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
  assert.match(storyIdRoute, /UPDATE stories SET content = \?, media_url = \?, media_mime = \?, bg_color = \?, audience = \?, text_x = \?, text_y = \?, text_scale = \?, media_x = \?, media_y = \?, media_scale = \? WHERE id = \?/, "the UPDATE writes audience, text layout, and photo layout");
});

check("the close-friends API only accepts people you follow", () => {
  assert.match(cfRoute, /Close friends can only include accounts you follow/, "strangers cannot be hand-crafted onto a list");
  assert.match(cfRoute, /SELECT following_id as id FROM follows WHERE follower_id = \?/, "the check reads the follow edge");
  assert.match(cfRoute, /MAX_CLOSE_FRIENDS = 50/, "the list is bounded");
});

check("the schema and the deletion path carry the new table", () => {
  assert.match(dbSource, /CREATE TABLE IF NOT EXISTS close_friends \(/, "close_friends lives in db.ts with the other shared tables");
  assert.match(dbSource, /ALTER TABLE stories ADD COLUMN audience TEXT NOT NULL DEFAULT 'all'/, "stories gain the audience column");
  assert.match(deletionSource, /\{ table: "close_friends", column: "user_id" \}/, "their own list dies with them");
  assert.match(deletionSource, /\{ table: "close_friends", column: "friend_id" \}/, "they drop off every list that named them (D1 enforces no FKs)");
});

console.log(`\n${checks - failures}/${checks} status-compose checks passed`);
if (failures > 0) process.exit(1);
