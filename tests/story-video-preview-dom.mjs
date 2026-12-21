// Mount the real StoriesRail and prove a video status is represented by a
// frame from its own media, not only by the tile wash, avatar and play glyph.
//
// Run: npm run test:story-video-preview-dom

import assert from "node:assert/strict";
import { register } from "node:module";
import { createDom } from "./lib/dom.mjs";

register("./lib/tsx-loader.mjs", import.meta.url);

const dom = await createDom();
const { React, mount } = dom;
const StoriesRail = (await import("../src/components/StoriesRail.tsx")).default;

const firstFrame = "data:image/jpeg;base64,QUJDREVGR0g=";
const videoStory = {
  id: "story-video-preview",
  author_id: "author-video-preview",
  author_username: "amara",
  author_name: "Amara",
  author_avatar: "/avatar-amara.jpg",
  content: "",
  media_url: "/api/media/video-preview",
  media_mime: "video/mp4",
  media_lqip: firstFrame,
  bg_color: "#623a85",
  view_count: 0,
  expires_at: Date.now() + 60_000,
  created_at: Date.now(),
};

const view = await mount(
  React.createElement(StoriesRail, {
    me: { id: "reader", username: "reader", display_name: "Reader", avatar_url: "", role: "user" },
    cardBg: "bg-zinc-900",
    storiesLoading: false,
    hasStories: true,
    storiesKnown: true,
    storiesFailure: null,
    myStories: [],
    storyGroups: [[videoStory]],
    seenMap: {},
    onRetry: () => {},
    onMyStatusClick: () => {},
    onOpenCreate: () => {},
    onOpenGroup: () => {},
  })
);

try {
  const card = view.container.querySelector("button");
  assert.ok(card, "the other person's status should render as a tappable card");

  const frame = card.querySelector("img[data-story-video-preview]");
  assert.ok(
    frame,
    "a video story with a saved first-frame thumbnail must paint that frame in the home rail, instead of only showing the solid wash, avatar and play icon"
  );
  assert.equal(frame.getAttribute("src"), firstFrame, "the tile must use the saved first-frame pixels");
  assert.equal(frame.getAttribute("alt"), "", "the decorative frame must not duplicate the author's name for screen readers");
  assert.match(frame.className, /object-cover/, "the frame should fill the story card, like a photo preview");
  assert.ok(card.querySelector('img[alt="Amara"]'), "the author's avatar remains a separate affordance");
  assert.ok(card.querySelector("svg"), "the play affordance remains over the actual frame");
  assert.equal(card.querySelectorAll("img").length, 2, "the tile contains the video frame and the distinct avatar, not a generic tile in place of the frame");
  console.log("  ok  the home Stories rail paints a video's saved first frame behind its play affordance");
  console.log("\n1/1 story-video-preview DOM checks passed");
} finally {
  await view.unmount();
}
