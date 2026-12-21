// Mount the actual status composer in jsdom and exercise image drag, pinch,
// zoom-out and the PATCH payload with the same events a user sends.
//
// Run: npm run test:story-media-layout-dom

import assert from "node:assert/strict";
import { register } from "node:module";
import { createDom } from "./lib/dom.mjs";

register("./lib/tsx-loader.mjs", import.meta.url);

const dom = await createDom({ rect: { width: 390, height: 430 } });
const { React, act, flush, mount, stubFetch, window } = dom;
const { ConfirmProvider } = await import("../src/components/ConfirmSheet.tsx");
const { StoryCreateModal } = await import("../src/components/ElskuApp.tsx");

let submitted = null;
let created = 0;
stubFetch(async (url, init) => {
  if (url === "/api/stories/story-photo-dom" && init?.method === "PATCH") {
    submitted = JSON.parse(init.body);
    return { body: { story: {} } };
  }
  return { body: {} };
});

const me = {
  id: "owner",
  username: "owner",
  display_name: "Status Owner",
  avatar_url: "",
};
const story = {
  id: "story-photo-dom",
  author_id: "owner",
  author_username: "owner",
  author_name: "Status Owner",
  author_avatar: "",
  content: "A photo caption",
  media_url: "/api/media/story-photo-dom",
  media_mime: "image/jpeg",
  media_width: 900,
  media_height: 1300,
  media_lqip: "",
  bg_color: "#00a884",
  audience: "all",
  text_x: 50,
  text_y: 18,
  text_scale: 1,
  media_x: 0,
  media_y: 0,
  media_scale: 1,
  view_count: 0,
  expires_at: Date.now() + 60_000,
  created_at: Date.now(),
};

const view = await mount(
  React.createElement(
    ConfirmProvider,
    null,
    React.createElement(StoryCreateModal, {
      dark: false,
      story,
      me,
      onClose: () => {},
      onCreated: () => { created += 1; },
    })
  )
);

const check = async (label, fn) => {
  try {
    await fn();
    console.log(`  ok  ${label}`);
  } catch (err) {
    console.log(`  FAIL  ${label}\n        ${err.message}`);
    throw err;
  }
};

const stage = () => view.container.querySelector('[role="group"][aria-label^="Drag the photo"]');
const photo = () => view.container.querySelector('img[alt="Status photo preview"]');
const pointer = (target, type, pointerId, clientX, clientY) => {
  const event = new window.MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX,
    clientY,
  });
  Object.defineProperty(event, "pointerId", { value: pointerId });
  Object.defineProperty(event, "pointerType", { value: "touch" });
  target.dispatchEvent(event);
};

await check("photo preview loads with its saved transform and caption field", async () => {
  assert.ok(stage(), "photo canvas should be exposed as a gesture group");
  assert.ok(photo(), "photo preview should render");
  assert.ok(view.container.querySelector('[placeholder="Add a caption..."]'), "caption remains below the canvas");
  Object.defineProperty(photo(), "naturalWidth", { configurable: true, value: 900 });
  Object.defineProperty(photo(), "naturalHeight", { configurable: true, value: 1300 });
  await act(async () => photo().dispatchEvent(new window.Event("load")));
  await flush();
});

await check("single-finger drag moves the image on the real canvas", async () => {
  await act(async () => {
    pointer(stage(), "pointerdown", 1, 100, 100);
    pointer(stage(), "pointermove", 1, 130, 100);
    pointer(stage(), "pointerup", 1, 130, 100);
  });
  await flush();
  assert.match(photo().style.left, /calc\(57\.6/, `expected a visible horizontal drag; got ${photo().style.left}`);
});

await check("two-pointer pinch moves and zooms the image together", async () => {
  await act(async () => {
    pointer(stage(), "pointerdown", 2, 100, 100);
    pointer(stage(), "pointerdown", 3, 200, 100);
    pointer(stage(), "pointermove", 3, 260, 120);
    pointer(stage(), "pointerup", 3, 260, 120);
    pointer(stage(), "pointerup", 2, 100, 100);
  });
  await flush();
  assert.ok(Number(photo().style.transform.match(/scale\(([^)]+)\)/)?.[1]) > 1.5, `pinch should zoom in; got ${photo().style.transform}`);
});

await check("Photo zoom can reduce the picture below fit and publish the saved framing", async () => {
  const zoom = view.container.querySelector('input[aria-label="Photo zoom"]');
  assert.ok(zoom, "accessible zoom slider should render");
  await act(async () => {
    const setValue = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
    setValue.call(zoom, "0.5");
    zoom.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  await flush();
  assert.equal(Number(photo().style.transform.match(/scale\(([^)]+)\)/)?.[1]), 0.5, "range should zoom out to 50%");

  await act(async () => {
    view.container.querySelector("form").dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
  });
  await flush();
  assert.equal(created, 1, "successful PATCH should finish the edit");
  assert.equal(submitted?.media_scale, 0.5, "the saved payload should include the zoomed-out scale");
  assert.ok(submitted.media_x > 0, "the saved payload should include the dragged horizontal position");
  assert.ok(submitted.media_y > 0, "the pinch center movement should be saved vertically");
});

await view.unmount();
console.log("\n4/4 story-media-layout DOM checks passed");
