// A phone reported the Create Post sheet: pick a photo and all you get is a
// text line — "Attached image (image/jpeg)" — while the bytes have ALREADY
// left the device, because the pick handler uploaded on selection. There was
// no way to see what you attached before paying for it, and abandoning the
// sheet left an orphaned asset on the account (the "Not in use" rows the
// profile Media tab now badges).
//
// The contract this suite pins, at the layer the thumb touches:
//
//   1. `AttachmentPreview` shows the actual bytes back: an <img> for images,
//      a <video> with controls for video, a player for audio, an honest card
//      for anything else — plus name, size and a Remove that works.
//   2. Picking a file NEVER uploads. The pick handler makes an object URL and
//      stops; the upload happens when the person commits (Post / Send).
//   3. Closing the composer refunds everything: one door out, and it revokes
//      the object URL, so an abandoned draft costs zero bytes and zero rows.
//   4. A refusal at commit time (admin gate, too big, offline) is said INSIDE
//      the sheet and keeps the text and the preview — never a silent close.
//   5. The sheet scrolls inside itself on a phone, preview included.
//
// Run: npm run test:composer-preview

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";

register("./lib/tsx-loader.mjs", import.meta.url);

const appSource = readFileSync(new URL("../src/components/ElskuApp.tsx", import.meta.url), "utf8");
const chatSource = readFileSync(new URL("../src/components/WhatsAppChat.tsx", import.meta.url), "utf8");

let passed = 0;
let failed = 0;
const check = async (label, fn) => {
  try {
    await fn();
    passed++;
    console.log(`  ok  ${label}`);
  } catch (err) {
    failed++;
    console.log(`  FAIL  ${label}`);
    console.log(`        ${err.message.split("\n").slice(0, 6).join("\n        ")}`);
  }
};

/** Cut one top-level-ish `const name = ...` block out of a component body. */
const sliceOf = (src, marker) => {
  const at = src.indexOf(marker);
  assert.ok(at !== -1, `marker not found: ${marker}`);
  const end = src.indexOf("\n  };", at);
  assert.ok(end !== -1, `no close for ${marker}`);
  return src.slice(at, end);
};

// ── Layer 1: the preview component, in a real DOM, with real bytes ──────────
const { createDom } = await import("./lib/dom.mjs");
const dom = await createDom();
const React = dom.React;

let AttachmentPreview = null;
let kindNoun = null;
let importError = null;
try {
  ({ AttachmentPreview } = await import("../src/components/AttachmentPreview.tsx"));
  ({ kindNoun } = await import("../src/lib/media-format.ts"));
} catch (err) {
  importError = err;
}

const mountPreview = async (props) => {
  assert.equal(importError, null, `AttachmentPreview did not load: ${importError?.message}`);
  const removed = { count: 0 };
  const view = await dom.mount(
    React.createElement(AttachmentPreview, {
      onRemove: () => removed.count++,
      ...props,
    })
  );
  return { view, removed };
};

await check("the preview component exists and loads", () => {
  assert.equal(importError, null, `AttachmentPreview did not load: ${importError?.message}`);
  assert.equal(typeof AttachmentPreview, "function");
});

await check("an attached image is SHOWN, not described", async () => {
  const { view } = await mountPreview({ url: "blob:preview-image", mime: "image/jpeg", name: "lagos.jpg", size: 524_288 });
  const box = view.q("[data-attach-preview]");
  assert.ok(box, "no [data-attach-preview] root");
  assert.equal(box.getAttribute("data-attach-kind"), "image");
  const img = view.q("[data-attach-preview] img");
  assert.ok(img, "an attached image must render an <img>, not a sentence about one");
  assert.equal(img.getAttribute("src"), "blob:preview-image");
  assert.match(img.getAttribute("alt") || "", /lagos\.jpg/, "the preview's alt should name the file");
});

await check("the preview names the file and its true size", async () => {
  const { view } = await mountPreview({ url: "blob:preview-image", mime: "image/jpeg", name: "lagos.jpg", size: 524_288 });
  const text = view.q("[data-attach-preview]").textContent;
  assert.match(text, /lagos\.jpg/, "the person should see which file they picked");
  assert.match(text, /512 KB/, "the person should see what it weighs");
  assert.match(text, /Image/, "the kind should be stated in words");
});

await check("an attached video shows its first frame and can be played", async () => {
  const { view } = await mountPreview({ url: "blob:preview-video", mime: "video/mp4", name: "dance.mp4", size: 2_097_152 });
  const video = view.q("[data-attach-preview] video");
  assert.ok(video, "an attached video must render a <video>, not a film icon");
  assert.equal(video.getAttribute("src"), "blob:preview-video");
  assert.ok(video.hasAttribute("controls"), "a preview you cannot play is not a preview");
  assert.equal(video.getAttribute("preload"), "metadata", "do not pull whole video bytes just to show a frame");
});

await check("an attached audio clip gets a player", async () => {
  const { view } = await mountPreview({ url: "blob:preview-audio", mime: "audio/webm", name: "voice.weba", size: 40_960 });
  const audio = view.q("[data-attach-preview] audio");
  assert.ok(audio, "an attached audio clip must render a player");
  assert.ok(audio.hasAttribute("controls"));
});

await check("an unknown type gets an honest card, not a broken player", async () => {
  const { view } = await mountPreview({ url: "blob:preview-file", mime: "application/pdf", name: "contract.pdf", size: 102_400 });
  const box = view.q("[data-attach-preview]");
  assert.equal(box.getAttribute("data-attach-kind"), "file");
  assert.equal(view.q("[data-attach-preview] img"), null);
  assert.equal(view.q("[data-attach-preview] video"), null);
  assert.equal(view.q("[data-attach-preview] audio"), null);
  assert.match(box.textContent, /contract\.pdf/);
});

await check("Remove removes", async () => {
  const { view, removed } = await mountPreview({ url: "blob:preview-image", mime: "image/jpeg", name: "a.jpg", size: 10 });
  const btn = view.q("[data-attach-remove]");
  assert.ok(btn, "no remove control");
  dom.tap(btn);
  assert.equal(removed.count, 1, "tapping Remove must call onRemove exactly once");
});

await check("while the upload is in flight the preview says so and Remove waits", async () => {
  const { view } = await mountPreview({ url: "blob:preview-image", mime: "image/jpeg", name: "a.jpg", size: 10, busy: true });
  const box = view.q("[data-attach-preview]");
  assert.equal(box.getAttribute("aria-busy"), "true");
  assert.ok(view.q("[data-attach-busy]"), "a busy preview must say it is uploading");
  assert.equal(view.q("[data-attach-remove]").disabled, true, "Remove during upload would strand the request");
});

await check("kindNoun names a kind in the singular", () => {
  assert.equal(typeof kindNoun, "function", "media-format must export kindNoun");
  assert.equal(kindNoun("image"), "Image");
  assert.equal(kindNoun("video"), "Video");
  assert.equal(kindNoun("audio"), "Audio");
  assert.equal(kindNoun("file"), "File");
});

// ── Layer 2: the wiring the thumb actually hits ────────────────────────────
await check("the post composer renders the preview, and no longer describes it in words", () => {
  assert.match(appSource, /<AttachmentPreview/, "the Create Post sheet must render AttachmentPreview");
  assert.ok(
    !appSource.includes("Attached {composerMedia.kind}"),
    'the old text-only row ("Attached image (image/jpeg)") must be gone'
  );
  assert.ok(!appSource.includes("<audio src={composerMedia.url}"), "the audio special-case moved into the component");
});

await check("picking a post attachment does NOT upload", () => {
  const pick = sliceOf(appSource, "const handlePickComposerFile");
  assert.match(pick, /createObjectURL/, "the pick must preview from local bytes");
  assert.ok(!pick.includes("/api/media/upload"), "the pick handler must not send bytes before the person has seen them");
});

await check("posting uploads the preview first, then publishes", () => {
  const submit = sliceOf(appSource, "const handleCreatePost");
  const up = submit.indexOf("/api/media/upload");
  const post = submit.indexOf("/api/posts");
  assert.ok(up !== -1, "handleCreatePost must upload the staged file");
  assert.ok(post !== -1 && up < post, "the upload must precede the publish");
  // A post became a carousel: the commit uploads EVERY still-local slide, in
  // order, before the publish — a carousel whose third photo failed would
  // otherwise publish as a two-photo lie.
  assert.match(submit, /item\.file/, "only still-local slides need uploading");
});

await check("a refused upload is said inside the sheet and keeps the draft", () => {
  const submit = sliceOf(appSource, "const handleCreatePost");
  assert.match(submit, /setComposerUploadError/, "a refusal at Post time must set an in-sheet error");
  const sheet = appSource.slice(appSource.indexOf("{composerModalOpen && ("), appSource.indexOf("</form>"));
  assert.match(sheet, /composerUploadError/, "the sheet must render the refusal");
  assert.match(sheet, /role="alert"/, "the refusal must be announced, not decorative");
});

await check("the composer has one door out and it refunds the bytes", () => {
  const closer = sliceOf(appSource, "const closeComposer");
  assert.match(closer, /clearComposerMedia/, "closing must clear the staged media");
  const clearer = sliceOf(appSource, "const clearComposerMedia");
  assert.match(clearer, /revokeObjectURL/, "clearing must revoke the object URL");
  // The setter may appear exactly once in the file: inside closeComposer, the
  // single door out. Anywhere else is an exit that skips the refund.
  const withoutCloser = appSource.replace(closer, "");
  const stray = (withoutCloser.match(/setComposerModalOpen\(false\)/g) || []).length;
  const viaCloser = (withoutCloser.match(/closeComposer\(\)/g) || []).length;
  assert.ok(viaCloser >= 2, `every exit (backdrop, X) must go through closeComposer, found ${viaCloser}`);
  assert.equal(stray, 0, "a setComposerModalOpen(false) outside closeComposer bypasses the refund");
});

await check("the full-screen Create Post body scrolls while the publish dock stays anchored", () => {
  const sheet = appSource.slice(appSource.indexOf("{composerModalOpen && ("), appSource.indexOf("</form>", appSource.indexOf("{composerModalOpen && (")));
  assert.match(sheet, /data-post-composer-scroll className="[^"]*min-h-0 flex-1 overflow-y-auto/, "the long draft and previews must scroll inside the full-screen composer");
  assert.match(sheet, /<footer\s+data-post-composer-dock/, "the media tools and Post button must remain in the bottom dock");
});

await check("chat stages local previews and uploads at send", () => {
  const attach = sliceOf(chatSource, "const handleAttach");
  assert.match(attach, /createObjectURL/, "chat must preview from local bytes");
  assert.ok(!attach.includes("/api/media/upload"), "chat must not upload on pick");
  const send = sliceOf(chatSource, "const submitDraft");
  const up = send.indexOf("/api/media/upload");
  const sent = send.indexOf("sendMessage({");
  assert.ok(up !== -1 && sent !== -1 && up < sent, "send must upload each staged file before sending it");
});

await check("chat shows a real frame for staged video, and cancel refunds", () => {
  assert.match(chatSource, /<video src=\{pm\.url\}/, "a staged video must show its first frame in the strip");
  const strip = chatSource.slice(
    chatSource.indexOf("{pendingMedia.length > 0 && ("),
    chatSource.indexOf('aria-label="Cancel attachments"')
  );
  assert.match(strip, /revokeObjectURL/, "removing a staged attachment must revoke its object URL");
});

await check("a single staged photo still gets the full preview card", () => {
  // "Did you removed preview for images?" — no, but the wiring that decides
  // WHETHER a preview renders at all was never pinned: the suite rendered the
  // component in isolation while the composer's conditions went untested. A
  // preview nobody pins is a preview somebody can delete by refactor.
  const at = appSource.indexOf("composerMediaList.length === 1 && composerMedia");
  assert.ok(at !== -1, "the composer must render the full preview for exactly one staged item");
  const block = appSource.slice(at, at + 400);
  assert.match(block, /<AttachmentPreview/, "the full card must be the single-item preview");
  assert.match(block, /onRemove=/, "and it must keep its Remove");
});

await check("a multi-photo strip is a preview, not a postage stamp", () => {
  const at = appSource.indexOf("composerMediaList.length > 1");
  assert.ok(at !== -1, "the composer must render a strip for several staged items");
  const block = appSource.slice(at, at + 900);
  assert.match(block, /grid-cols-3/, "three columns: a tile you can actually inspect on a phone");
  assert.match(block, /h-24/, "and tall enough to check what you are about to publish");
  assert.match(block, /compact/, "tiles use the compact tile form");
  assert.match(block, /onRemove=/, "each tile keeps its own Remove");
});

console.log(`\n${passed}/${passed + failed} composer-preview checks passed`);
process.exit(failed ? 1 : 0);
