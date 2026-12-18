/**
 * A preview that cannot show the picture must say so.
 *
 * The composer-preview suite proves the preview is *wired*: an <img> exists, its
 * src is the staged bytes, the file is named, the size is true, Remove removes.
 * Every one of those checks passes on a phone that is showing a torn-photo glyph
 * in a dark box, because jsdom never loads an image — to a markup test, "bytes
 * the browser cannot decode" and "a photograph" are the same element.
 *
 * That is not a hypothetical. A picker can hand back bytes this browser cannot
 * open: HEIC or HEIF straight off an Android or iPhone camera, AVIF from a
 * downloader, a cloud-only photo that streams in as an empty file, a truncated
 * download, a 0-byte share. The person taps the photo icon, picks a photo, and
 * the sheet answers with a dark rectangle and nothing to read. "The preview did
 * not work" is a completely accurate report of that, and no amount of green in a
 * markup suite contradicts it.
 *
 * So this suite dispatches the event a real browser fires when it cannot decode
 * the bytes — `error` on the media element — and asserts what the person sees
 * next: words, the file's name, the likely cause, a way forward, and a Remove
 * that still works. It also asserts the two silent-failure traps around it: a
 * tile that goes dark without text, and a failure state that follows the *next*
 * photo because the card is reused across picks.
 *
 * Run: npm run test:preview-decode   (no server needed)
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";

register("./lib/tsx-loader.mjs", import.meta.url);

const appSource = readFileSync(new URL("../src/components/ElskuApp.tsx", import.meta.url), "utf8");
const chatSource = readFileSync(new URL("../src/components/WhatsAppChat.tsx", import.meta.url), "utf8");
const previewSource = readFileSync(new URL("../src/components/AttachmentPreview.tsx", import.meta.url), "utf8");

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

const { createDom } = await import("./lib/dom.mjs");
const dom = await createDom();
const React = dom.React;

let AttachmentPreview = null;
let importError = null;
try {
  ({ AttachmentPreview } = await import("../src/components/AttachmentPreview.tsx"));
} catch (err) {
  importError = err;
}

const mount = async (props) => {
  assert.equal(importError, null, `AttachmentPreview did not load: ${importError?.message}`);
  const removed = { count: 0 };
  const view = await dom.mount(
    React.createElement(AttachmentPreview, { onRemove: () => removed.count++, ...props })
  );
  return { view, removed };
};

/** Fire what a browser fires when it cannot decode the bytes. */
const fireDecodeError = async (view, selector = "img") => {
  const el = view.q(`[data-attach-preview] ${selector}`);
  assert.ok(el, `nothing to fail: no ${selector} in the preview`);
  await dom.act(async () => {
    el.dispatchEvent(new dom.window.Event("error"));
  });
  await dom.flush();
};

const HEIC = { url: "blob:heic-bytes", mime: "image/heic", name: "IMG_0001.heic", size: 2_400_000 };

await check("an image the browser cannot decode says so instead of showing a broken box", async () => {
  const { view, removed } = await mount(HEIC);
  assert.ok(view.q("[data-attach-preview] img"), "it starts as a real image element");
  await fireDecodeError(view);
  // Never assert.equal against a DOM node: on failure node diffs the value, and
  // inspecting a jsdom element walks the document and window behind it — enough
  // to OOM the process before a single line prints. Truthiness carries the same
  // verdict for none of the cost.
  assert.ok(
    !view.q("[data-attach-preview] img"),
    "a broken <img> must be replaced, not left to render the browser's torn-photo glyph on a dark card"
  );
  assert.match(view.text, /can't|cannot|couldn't|unable/i, "and must say so in words");
  assert.match(view.text, /HEIC/i, "naming the format is the actionable half of the sentence");
  assert.match(view.text, /IMG_0001\.heic/, "the file is still named — it is the one thing the person can act on");
  const remove = view.button(/Remove/i);
  assert.ok(remove, "the way out must still be here");
  await dom.tap(remove);
  assert.equal(removed.count, 1, "and must still work on a file you cannot see");
  await view.unmount();
});

await check("the compact tile admits it too, in the space a tile has", async () => {
  const { view } = await mount({ compact: true, ...HEIC });
  assert.ok(view.q("[data-attach-preview] img"), "a tile starts as an image");
  await fireDecodeError(view);
  assert.ok(!view.q("[data-attach-preview] img"), "and stops being one when the bytes will not open");
  assert.ok(view.text.trim().length > 0, "a dark 6rem tile with nothing in it is the reported bug");
  assert.ok(view.text.length < 90, `it must fit a tile, not a paragraph: ${JSON.stringify(view.text)}`);
  assert.ok(view.q("[data-attach-preview] button"), "Remove survives in the tile");
  await view.unmount();
});

await check("picking a second photo is not punished for the first one's failure", async () => {
  const { view } = await mount({ url: "blob:broken", mime: "image/heic", name: "bad.heic", size: 1000 });
  await fireDecodeError(view);
  assert.ok(!view.q("[data-attach-preview] img"), "failed first");
  // The single-item card has no key, so React reuses the same instance for the
  // next photo a person picks. A failure state that is not reset by a new url
  // would show every later photo as broken — a worse bug than the first one.
  await view.render(
    React.createElement(AttachmentPreview, {
      url: "blob:good",
      mime: "image/jpeg",
      name: "good.jpg",
      size: 2000,
      onRemove: () => {},
    })
  );
  const img = view.q("[data-attach-preview] img");
  assert.ok(img, "the next photo must get its own chance");
  assert.equal(img.getAttribute("src"), "blob:good");
  await view.unmount();
});

await check("a video that will not play, and an audio that will not either, say so too", async () => {
  const { view } = await mount({ url: "blob:v", mime: "video/mp4", name: "clip.mp4", size: 9_000_000 });
  await fireDecodeError(view, "video");
  assert.ok(!view.q("[data-attach-preview] video"), "a player that cannot play is not a preview");
  assert.match(view.text, /can't|cannot|couldn't|unable/i);
  assert.match(view.text, /clip\.mp4/, "and still names the file");
  await view.unmount();

  const { view: av } = await mount({ url: "blob:a", mime: "audio/webm", name: "voice.weba", size: 90_000 });
  await fireDecodeError(av, "audio");
  assert.ok(!av.q("[data-attach-preview] audio"));
  assert.match(av.text, /can't|cannot|couldn't|unable/i);
  await av.unmount();
});

await check("the sentence names a way forward, for every kind of failure", async () => {
  const { undecodableMessage } = await import("../src/lib/media-format.ts");
  assert.equal(typeof undecodableMessage, "function", "the words must be one shared, testable sentence");
  const heic = undecodableMessage("image/heic");
  assert.match(heic, /HEIC/, "the format is named");
  assert.match(heic, /JPEG|PNG|screenshot|camera/i, "and so is the fix");
  const jpeg = undecodableMessage("image/jpeg");
  assert.match(jpeg, /cloud|damaged|download|another/i, "an ordinary JPEG that will not open is usually cloud-only or damaged");
  assert.notEqual(heic, jpeg, "one sentence does not fit every failure");
  const vid = undecodableMessage("video/mp4");
  assert.match(vid, /video|MP4|clip/i);
  const aud = undecodableMessage("audio/webm");
  assert.match(aud, /audio|voice|play/i);
  for (const m of [heic, jpeg, vid, aud]) {
    assert.ok(!/your fault|you broke|invalid user/i.test(m), "the sentence must not blame the person");
    assert.ok(m.length > 20 && m.length < 230, `a sentence, not an essay (${m.length} chars)`);
  }
});

await check("the composer speaks when the bytes will not open, and keeps the pick", () => {
  // The measurement call in the composer. It keys off the staged url rather than
  // the File: the preview is now staged from the ORIGINAL bytes and compression
  // swaps in a smaller File afterwards, so identity is exactly what changes.
  // See tests/image-preview.mjs.
  const at = appSource.indexOf("void readMediaGeometry(item.url");
  assert.ok(at !== -1, "the composer measures every staged photo");
  const block = appSource.slice(at, at + 900);
  assert.match(block, /undecodableMessage/, "a photo that cannot be decoded is named, in so many words");
  assert.match(block, /setComposerUploadError/, "and the sheet's own alert carries it");
  assert.ok(!/removeComposerItem|\.filter\(/.test(block), "the person's pick is never removed behind their back");
});

await check("chat says the same thing about the same failure", () => {
  const at = chatSource.indexOf("void readMediaGeometry(item.url");
  assert.ok(at !== -1, "chat measures its staged attachments too");
  const block = chatSource.slice(at, at + 900);
  assert.match(block, /undecodableMessage/, "one vocabulary for one failure, in both composers");
  assert.match(block, /showToast/, "spoken where chat speaks");
  assert.ok(!/setPendingMedia\(\[\]\)/.test(block), "and chat does not empty the strip over it either");
});

await check("chat's own attachment strip does not show a broken glyph either", () => {
  const at = chatSource.indexOf("pendingMedia.map((pm, i)");
  assert.ok(at !== -1, "the chat strip still renders its thumbs");
  const block = chatSource.slice(at, at + 2000);
  assert.match(block, /onError/, "a 12×12 thumb that cannot open must not sit there torn");
});

await check("every media element in the preview is wired to fail loudly", () => {
  // The trap this pins shut: one onError on the image and none on the video, or
  // the compact branch wired and the full card not. Each is a preview that goes
  // dark in exactly the situation this suite exists for.
  const tags = previewSource.match(/<(img|video|audio)\b[\s\S]*?\/?>/g) || [];
  assert.ok(tags.length >= 4, `the preview renders img, video and audio in both forms; found ${tags.length}`);
  for (const tag of tags) {
    assert.match(tag, /onError/, `a media element with no onError renders a broken glyph:\n${tag.slice(0, 90)}`);
  }
});

console.log(`\n${passed}/${passed + failed} preview-decode checks passed`);
if (failed > 0) {
  console.error("PREVIEW DECODE BROKEN");
  process.exit(1);
}
console.log("PREVIEW DECODE VERIFIED");
