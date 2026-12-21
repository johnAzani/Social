// Mount the actual status composer in jsdom and exercise saved rotation,
// independent text/media touch transforms, drag, pinch, and the PATCH payload.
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
  overlay_text: "On-image words",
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
  text_color: "#ffffff",
  text_font: "classic",
  text_rotation: -12,
  media_x: 0,
  media_y: 0,
  media_scale: 1,
  media_rotation: 28,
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

let checks = 0;
const check = async (label, fn) => {
  checks += 1;
  try {
    await fn();
    console.log(`  ok  ${label}`);
  } catch (err) {
    console.log(`  FAIL  ${label}\n        ${err.message}`);
    throw err;
  }
};

const stage = () => view.container.querySelector('[role="group"][aria-label^="Touch the photo"]');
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

await check("photo preview, saved text overlay and separate caption load together", async () => {
  assert.ok(stage(), "photo canvas should be exposed as a gesture group");
  assert.ok(photo(), "photo preview should render");
  const savedOverlay = view.container.querySelector('[data-story-text-overlay][aria-label^="Status text overlay"]');
  assert.ok(savedOverlay, "saved text should render over the photo");
  assert.equal(view.container.querySelector('[role="radiogroup"][aria-label="Text styles"]'), null, "font presets start tucked away");
  assert.equal(view.container.querySelector('[role="toolbar"][aria-label="Text formatting"]'), null, "the formatting toolbar starts hidden");
  assert.equal(view.container.querySelector('button[aria-label="Text tools"]').getAttribute("aria-expanded"), "false", "text tools are available from a collapsed side button");
  assert.ok(savedOverlay.classList.contains("select-none"), "the arranged overlay cannot trigger Android text-selection handles");
  const contextMenu = new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true });
  savedOverlay.dispatchEvent(contextMenu);
  assert.equal(contextMenu.defaultPrevented, true, "long pressing the overlay must not open the native copy/search menu");
  assert.match(photo().style.transform, /rotate\(28deg\)/, "saved photo rotation should be restored in the composer");
  assert.match(savedOverlay.style.transform, /rotate\(-12deg\)/, "saved overlay rotation should be restored independently");
  assert.equal(view.container.querySelectorAll('input[type="range"]').length, 0, "transform sliders should be replaced by touch gestures");
  assert.doesNotMatch(view.container.textContent, /Text size|Text angle|Media angle|Photo zoom|Video zoom/);
  assert.equal(view.container.querySelector('[placeholder="Add a caption..."]').value, "A photo caption", "caption remains independently editable below the canvas");
  Object.defineProperty(photo(), "naturalWidth", { configurable: true, value: 900 });
  Object.defineProperty(photo(), "naturalHeight", { configurable: true, value: 1300 });
  await act(async () => photo().dispatchEvent(new window.Event("load")));
  await flush();
});

await check("the live composer presents safe-area-aware controls and a clear audience dock", async () => {
  const form = view.container.querySelector("form");
  assert.ok(form?.classList.contains("overflow-hidden"), "the full-screen composer should contain its canvas");
  assert.ok(view.container.textContent.includes("Edit status"), "the header should give this editing surface a clear title");
  assert.ok(view.container.querySelector('input[aria-label="Choose a status photo or video"]'), "media selection remains discoverable without an emoji-only button");
  assert.ok(view.container.querySelector('[role="radiogroup"][aria-label="Share audience"]'), "the audience choices are grouped for assistive technology");
  const audienceOptions = [...view.container.querySelectorAll('[role="radiogroup"][aria-label="Share audience"] [role="radio"]')];
  assert.equal(audienceOptions.length, 2, "Your story and Close Friends remain the two sharing audiences");
  assert.equal(audienceOptions[0].getAttribute("aria-checked"), "true", "the active audience is announced");
  assert.equal(audienceOptions[0].tabIndex, 0, "the selected audience is the group's keyboard entry point");
  assert.equal(audienceOptions[1].tabIndex, -1, "arrow navigation keeps a single radio in the tab order");
  const textTools = view.container.querySelector('button[aria-label="Text tools"]');
  assert.equal(textTools.getAttribute("aria-expanded"), "false", "the canvas starts without the text tool clutter");
  await dom.tap(textTools);
  await flush();
  assert.equal(textTools.getAttribute("aria-expanded"), "true", "the side button opens the text tools on demand");
  assert.ok(view.container.querySelector('button[aria-label="Font Poster"]'), "font presets should be available when expanded");
  assert.ok(view.container.querySelector('button[aria-label="Font Bubble"]'), "the Bubble preset should be available when expanded");
  assert.ok(view.container.querySelector('[role="toolbar"][aria-label="Text formatting"]'), "formatting stays available when expanded");
  await dom.tap(textTools);
  await flush();
  assert.equal(view.container.querySelector('[role="toolbar"][aria-label="Text formatting"]'), null, "the side button hides the tools again");
  assert.ok(view.container.querySelector('button[aria-label="Save status"]'), "the dock keeps a clearly labelled save action while editing");
});

await check("dragging overlay text moves its saved position without editing the caption", async () => {
  const overlay = view.container.querySelector('[data-story-text-overlay][aria-label^="Status text overlay"]');
  assert.ok(overlay, "existing overlay should be the text gesture target");
  const startingLeft = overlay.style.left;
  await act(async () => {
    pointer(overlay, "pointerdown", 9, 100, 100);
    pointer(overlay, "pointermove", 9, 130, 120);
    pointer(overlay, "pointerup", 9, 130, 120);
  });
  await flush();
  assert.notEqual(overlay.style.left, startingLeft, "drag should move only the overlay text");
  assert.equal(view.container.querySelector('[placeholder="Add a caption..."]').value, "A photo caption", "caption text should remain untouched");
});

await check("two-finger pinch and twist resize and rotate overlay text independently", async () => {
  const overlay = view.container.querySelector('[data-story-text-overlay][aria-label^="Status text overlay"]');
  await act(async () => {
    pointer(overlay, "pointerdown", 10, 100, 100);
    pointer(stage(), "pointerdown", 11, 200, 100);
    pointer(stage(), "pointermove", 10, 150, 30);
    pointer(stage(), "pointermove", 11, 150, 170);
    pointer(stage(), "pointerup", 11, 150, 170);
    pointer(stage(), "pointerup", 10, 150, 30);
  });
  await flush();
  assert.match(overlay.style.transform, /rotate\(78deg\)/, `twist should add 90 degrees to the saved -12 degree text angle; got ${overlay.style.transform}`);
  assert.match(overlay.style.transform, /scale\(1\.4\)/, `pinch should enlarge the overlay; got ${overlay.style.transform}`);
  assert.match(photo().style.transform, /rotate\(28deg\)/, "text rotation must not rotate the media");
  assert.equal(view.container.querySelector('[placeholder="Add a caption..."]').value, "A photo caption", "touching overlay text must not edit the separate caption");
});

await check("font style presets support keyboard arrow navigation", async () => {
  const textTools = view.container.querySelector('button[aria-label="Text tools"]');
  if (textTools.getAttribute("aria-expanded") !== "true") await dom.tap(textTools);
  await flush();
  const poster = view.container.querySelector('button[aria-label="Font Poster"]');
  poster.focus();
  await act(async () => poster.dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true })));
  await flush();
  const bubble = view.container.querySelector('button[aria-label="Font Bubble"]');
  assert.equal(bubble.getAttribute("aria-checked"), "true", "ArrowRight should select the next font preset");
  assert.equal(window.document.activeElement, bubble, "keyboard focus should follow the selected preset");
  await act(async () => bubble.dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true })));
  await flush();
  assert.equal(poster.getAttribute("aria-checked"), "true", "ArrowLeft should return to Poster");
});

await check("status editing tools update the overlay preview and persist every control", async () => {
  const textTools = view.container.querySelector('button[aria-label="Text tools"]');
  if (textTools.getAttribute("aria-expanded") !== "true") await dom.tap(textTools);
  await flush();
  const colorButton = view.container.querySelector('button[aria-label="Text colour"]');
  assert.ok(colorButton, "the color-wheel tool should be accessible in the canvas toolbar");
  const backgroundButton = view.container.querySelector('button[aria-label="Text background"]');
  await dom.tap(backgroundButton);
  await flush();
  assert.equal(backgroundButton.getAttribute("aria-pressed"), "true", "the highlight toggle enables the text backing");
  assert.ok(view.container.querySelector('[role="group"][aria-label="Text background colour"]'), "tapping the highlight control opens its color choices");
  await dom.tap(view.container.querySelector('button[aria-label="Text colour Pink"]'));
  await dom.tap(view.container.querySelector('button[aria-label="Font Poster"]'));
  await dom.tap(view.container.querySelector('button[aria-label="Italic text"]'));
  await dom.tap(view.container.querySelector('button[aria-label="Text outline"]'));
  await dom.tap(view.container.querySelector('button[aria-label="Text alignment center"]'));
  await dom.tap(view.container.querySelector('button[aria-label="Text alignment right"]'));
  await dom.tap(view.container.querySelector('button[aria-label="Text background colour Blue"]'));
  await dom.tap(view.container.querySelector('button[aria-label="Text glow"]'));
  await flush();

  const overlay = view.container.querySelector('[data-story-text-overlay][aria-label^="Status text overlay"]');
  assert.equal(overlay.style.color, "rgb(255, 107, 157)", "swatch color should update the overlay immediately");
  assert.equal(overlay.style.fontFamily, "Georgia, Times New Roman, serif", "Poster selection should update the overlay immediately");
  assert.equal(overlay.style.fontStyle, "italic", "italic should update the preview immediately");
  assert.equal(overlay.style.textAlign, "left", "alignment should cycle from center to right to left");
  assert.equal(overlay.style.backgroundColor, "rgba(37, 99, 235, 0.68)", "highlight should wrap the text in its chosen blue rather than a fixed black");
  assert.ok(overlay.style.WebkitTextStroke.includes("rgba(0, 0, 0"), "outline should be visible on the text preview");
  assert.ok(overlay.style.textShadow.includes("0px 0px 14px"), `the sparkle control should add a glow; got ${overlay.style.textShadow}`);
  assert.equal(view.container.querySelector('button[aria-label="Text colour Pink"]').getAttribute("aria-pressed"), "true");
  assert.equal(view.container.querySelector('button[aria-label="Font Poster"]').getAttribute("aria-checked"), "true");
  assert.equal(view.container.querySelector('button[aria-label="Italic text"]').getAttribute("aria-pressed"), "true");
  assert.equal(view.container.querySelector('button[aria-label="Text outline"]').getAttribute("aria-pressed"), "true");
  assert.equal(view.container.querySelector('button[aria-label="Text background"]').getAttribute("aria-pressed"), "true");
  assert.equal(view.container.querySelector('button[aria-label="Text background colour Blue"]').getAttribute("aria-pressed"), "true");
  assert.ok(view.container.querySelector('input[aria-label="Custom text background colour"]'), "custom highlight colors are available alongside swatches");
  assert.equal(view.container.querySelector('button[aria-label="Text glow"]').getAttribute("aria-pressed"), "true");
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

await check("two-finger twist rotates the photo without rotating overlay text", async () => {
  await act(async () => {
    pointer(stage(), "pointerdown", 12, 100, 100);
    pointer(stage(), "pointerdown", 13, 200, 100);
    pointer(stage(), "pointermove", 12, 150, 50);
    pointer(stage(), "pointermove", 13, 150, 150);
    pointer(stage(), "pointerup", 13, 150, 150);
    pointer(stage(), "pointerup", 12, 150, 50);
  });
  await flush();
  assert.match(photo().style.transform, /rotate\(118deg\)/, `90-degree twist should add to the photo's saved 28-degree angle; got ${photo().style.transform}`);
  const overlay = view.container.querySelector('[data-story-text-overlay][aria-label^="Status text overlay"]');
  assert.match(overlay.style.transform, /rotate\(78deg\)/, "the media gesture must leave the overlay's independent angle unchanged");
  assert.match(photo().style.transform, /scale\(1\)/, "a twist at a constant finger distance should not zoom the photo");
});

await check("pinch gestures zoom in and out and preserve pan for the saved payload", async () => {
  await act(async () => {
    pointer(stage(), "pointerdown", 20, 100, 100);
    pointer(stage(), "pointerdown", 21, 200, 100);
    pointer(stage(), "pointermove", 20, 150, 110);
    pointer(stage(), "pointermove", 21, 350, 110);
    pointer(stage(), "pointerup", 21, 350, 110);
    pointer(stage(), "pointerup", 20, 150, 110);
  });
  await flush();
  assert.equal(Number(photo().style.transform.match(/scale\(([^)]+)\)/)?.[1]), 2, `pinch should zoom in to 200%; got ${photo().style.transform}`);

  await act(async () => {
    pointer(stage(), "pointerdown", 22, 100, 100);
    pointer(stage(), "pointerdown", 23, 200, 100);
    pointer(stage(), "pointermove", 23, 125, 100);
    pointer(stage(), "pointerup", 23, 125, 100);
    pointer(stage(), "pointerup", 22, 100, 100);
  });
  await flush();
  assert.equal(Number(photo().style.transform.match(/scale\(([^)]+)\)/)?.[1]), 0.5, `pinch should zoom back out to 50%; got ${photo().style.transform}`);
  assert.match(photo().style.transform, /rotate\(118deg\)/, "pinching at a constant angle should preserve the photo rotation");
  const overlay = view.container.querySelector('[data-story-text-overlay][aria-label^="Status text overlay"]');
  assert.match(overlay.style.transform, /rotate\(78deg\)/, "pinching media should preserve the text rotation");
  assert.match(overlay.style.transform, /scale\(1\.4\)/, "media zoom should preserve the overlay scale");

  await act(async () => {
    view.container.querySelector("form").dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
  });
  await flush();
  assert.equal(created, 1, "successful PATCH should finish the edit");
  assert.equal(submitted?.media_scale, 0.5, "the saved payload should include the zoomed-out scale");
  assert.ok(submitted.media_x > 0, "the saved payload should include the dragged horizontal position");
  assert.ok(submitted.media_y > 0, "pinch-center movement should be saved vertically");
  assert.equal(submitted?.content, "A photo caption", "caption remains separate in the saved payload");
  assert.equal(submitted?.overlay_text, "On-image words", "overlay text is persisted independently");
  assert.equal(submitted?.text_color, "#ff6b9d", "chosen overlay color is persisted");
  assert.equal(submitted?.text_font, "serif", "chosen Poster font is persisted");
  assert.equal(submitted?.text_italic, true, "italic is persisted");
  assert.equal(submitted?.text_outline, true, "outline is persisted");
  assert.equal(submitted?.text_align, "left", "alignment is persisted");
  assert.equal(submitted?.text_background, true, "text background is persisted");
  assert.equal(submitted?.text_background_color, "#2563eb", "the chosen independent highlight color is persisted");
  assert.equal(submitted?.text_glow, true, "glow is persisted");
  assert.equal(submitted?.text_scale, 1.4, "the overlay pinch scale is persisted");
  assert.equal(submitted?.text_rotation, 78, "the overlay twist rotation is persisted");
  assert.equal(submitted?.media_rotation, 118, "the photo twist rotation is persisted");
});

await view.unmount();

const videoView = await mount(
  React.createElement(
    ConfirmProvider,
    null,
    React.createElement(StoryCreateModal, {
      dark: false,
      story: {
        ...story,
        id: "story-video-dom",
        media_url: "/api/media/story-video-dom",
        media_mime: "video/mp4",
        overlay_text: "Video overlay",
        content: "Video caption",
      },
      me,
      onClose: () => {},
      onCreated: () => {},
    })
  )
);

await check("video status keeps its player and caption while dropping transform sliders", async () => {
  const video = videoView.container.querySelector('video[aria-label="Status video preview"]');
  assert.ok(video, "video stories should preview in the composer");
  assert.ok(video.hasAttribute("controls"), "the author can preview and seek the selected clip");
  assert.equal(videoView.container.querySelectorAll('input[type="range"]').length, 0, "video transform sliders should be removed");
  assert.doesNotMatch(videoView.container.textContent, /Video zoom|Video rotation|Media angle/);
  assert.ok(videoView.container.querySelector('[data-story-text-overlay]'), "the saved overlay should paint on the video stage");
  assert.equal(videoView.container.querySelector('[placeholder="Add a caption..."]').value, "Video caption", "video caption remains separate");
});

await check("video rotates by touch independently from its overlay", async () => {
  const video = videoView.container.querySelector('video[aria-label="Status video preview"]');
  const videoStage = videoView.container.querySelector('[role="group"][aria-label^="Touch the video"]');
  await act(async () => {
    pointer(video, "pointerdown", 30, 100, 100);
    pointer(video, "pointerdown", 31, 200, 100);
    pointer(video, "pointermove", 30, 150, 50);
    pointer(video, "pointermove", 31, 150, 150);
    pointer(video, "pointerup", 31, 150, 150);
    pointer(video, "pointerup", 30, 150, 50);
  });
  await flush();
  assert.ok(videoStage, "video gesture layer should expose its touch instructions");
  assert.match(video.style.transform, /rotate\(118deg\)/, `a two-finger twist should rotate video; got ${video.style.transform}`);
  const overlay = videoView.container.querySelector('[data-story-text-overlay][aria-label^="Status text overlay"]');
  assert.match(overlay.style.transform, /rotate\(-12deg\)/, "video rotation should not rotate its text overlay");
});

await videoView.unmount();

const STORY_FIRST_FRAME = "data:image/jpeg;base64,QUJDREVGR0g=";
let measuredFrameTime = null;
window.HTMLCanvasElement.prototype.getContext = () => ({
  drawImage(source) {
    if (String(source?.tagName || "").toLowerCase() === "video") {
      measuredFrameTime = Number(source.currentTime);
    }
  },
  getImageData(_x, _y, width, height) {
    return { data: new Uint8ClampedArray(Math.max(1, width * height * 4)).fill(120), width, height };
  },
});
window.HTMLCanvasElement.prototype.toDataURL = () => STORY_FIRST_FRAME;

const originalCreateElement = window.document.createElement.bind(window.document);
window.document.createElement = (name, options) => {
  const element = originalCreateElement(name, options);
  if (String(name).toLowerCase() === "video") {
    let currentTime = 0;
    Object.defineProperties(element, {
      videoWidth: { configurable: true, value: 1280 },
      videoHeight: { configurable: true, value: 720 },
      duration: { configurable: true, value: 60 },
      currentTime: {
        configurable: true,
        get: () => currentTime,
        set: (value) => { currentTime = Number(value); },
      },
    });
    let src = "";
    Object.defineProperty(element, "src", {
      configurable: true,
      get: () => src,
      set: (value) => {
        src = value;
        setTimeout(() => {
          element.onloadedmetadata?.(new window.Event("loadedmetadata"));
          element.dispatchEvent(new window.Event("loadeddata"));
        }, 0);
      },
    });
  }
  return element;
};
let uploadedFile = null;
let uploadedPurpose = "";
let uploadedLqip = null;
stubFetch(async (url, init) => {
  if (url === "/api/media/upload") {
    const form = init.body;
    uploadedFile = form.get("file");
    uploadedPurpose = form.get("purpose");
    uploadedLqip = form.get("lqip");
    return { status: 201, body: { asset: { url: "/api/media/status-video-upload", mimeType: "video/mp4", width: 1280, height: 720 } } };
  }
  return { body: {} };
});
const uploadView = await mount(
  React.createElement(
    ConfirmProvider,
    null,
    React.createElement(StoryCreateModal, {
      dark: false,
      story: null,
      me,
      onClose: () => {},
      onCreated: () => {},
    })
  )
);

await check("selecting a video uploads it as story media and shows the clip preview", async () => {
  const picker = uploadView.container.querySelector('input[type="file"][aria-label="Choose a status photo or video"]');
  const file = new window.File([new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112])], "clip.mp4", { type: "video/mp4" });
  Object.defineProperty(picker, "files", { configurable: true, value: [file] });
  await act(async () => picker.dispatchEvent(new window.Event("change", { bubbles: true })));
  await flush(50);
  assert.equal(uploadedPurpose, "story", "video must use the story upload category");
  assert.equal(uploadedFile?.type, "video/mp4", "video bytes keep their video MIME through upload");
  assert.equal(uploadedFile?.name, "clip.mp4", "the picked video file is uploaded unchanged");
  assert.ok(uploadView.container.querySelector('video[aria-label="Status video preview"]'), "the uploaded clip should appear in the composer");
  assert.equal(uploadView.container.querySelectorAll('input[type="range"]').length, 0, "video transforms should use touch instead of range controls");
});

await check("video status upload carries a thumbnail made from its first frame", async () => {
  assert.equal(uploadedLqip, STORY_FIRST_FRAME, "the measured first frame must travel with the video asset");
  assert.equal(measuredFrameTime, 0, "a status card previews frame zero, not a later representative frame");
});

await uploadView.unmount();
window.document.createElement = originalCreateElement;
console.log(`\n${checks}/${checks} story-media-layout DOM checks passed`);
