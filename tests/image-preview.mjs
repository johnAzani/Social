/**
 * "On mobile devices when I select the images I am not getting the preview,
 *  why will video preview work and images preview will not work."
 *
 * Because the two paths are not the same path. `compressImageFile` returns
 * immediately for anything that is not `image/*`, so a video never touches an
 * <img>, a canvas or a decoder — it is staged the instant it is picked. Every
 * photo is `await`ed through all three, inside a `for` loop, before anything is
 * staged at all:
 *
 *   for (const rawFile of files) {
 *     const file = await compressImageFile(rawFile, ...);   // ← the gate
 *     const stagedUrl = URL.createObjectURL(file);
 *     staged.push({ url: stagedUrl, ... });
 *   }
 *   setComposerMediaList((cur) => [...cur, ...staged]);     // ← never reached
 *
 * That promise settles only from `img.onload`, `img.onerror`, or the `toBlob`
 * callback. On a phone all three can fail to arrive: a decoder that answers
 * neither load nor error (HEIC and AVIF on Android Chrome, a device under memory
 * pressure), or a THROW inside the onload handler — iOS Safari hands back a
 * canvas it cannot draw into for a 48 MP source and `drawImage` raises, and an
 * exception inside an event handler never rejects the promise that was waiting
 * on it. Either way the loop stalls, the setState below it never runs, and the
 * sheet shows nothing: no preview, no error, no words. Video is immune because
 * it never enters the gate. That is the whole of the reported asymmetry.
 *
 * A third mode is quieter. When the source is larger than the canvas a phone can
 * draw from, `drawImage` no-ops instead of throwing and `toBlob` hands back a
 * perfectly valid JPEG of nothing — small enough to "win" the size comparison, so
 * it is staged as the preview. Decodable, so no error event fires and the r199
 * honesty pass stays silent: an empty rectangle that looks exactly like a photo
 * that failed to load.
 *
 * So the fix has two halves, and this suite pins both.
 *
 *   1. `compressImageFile` always settles, with a real File, whatever the
 *      platform does: bounded by a timeout, wrapped so a throw resolves instead
 *      of stalling, refusing to draw a source too big for a mobile canvas, and
 *      rejecting an encode that comes back empty.
 *   2. The preview no longer waits for it. The ORIGINAL bytes are staged and
 *      flushed first — the photo appears the instant it is picked, on every
 *      format and every size — and compression runs afterwards, in the
 *      background, swapping in the smaller bytes. A tracker holds those in-flight
 *      jobs so publishing still uploads the compressed file: the preview must not
 *      cost the person their mobile data.
 *
 * Run: npm run test:image-preview   (no server needed)
 */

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
    // Truthiness, never assert.equal, when a DOM node might be in the message:
    // node diffs the two values on failure, and inspecting a jsdom element walks
    // the document and window behind it. See tests/preview-decode.mjs.
    console.log(`        ${String(err && err.message).split("\n").slice(0, 6).join("\n        ")}`);
  }
};

const { createDom } = await import("./lib/dom.mjs");
const dom = await createDom();

const mod = await import("../src/lib/compress.ts");
const { compressImageFile } = mod;

/** A File whose size we control, so the "is it smaller?" comparison is ours. */
const photo = (bytes, name = "IMG_2041.jpg", type = "image/jpeg") =>
  new dom.window.File([new Uint8Array(bytes)], name, { type });

/**
 * Fire `onload` the way a browser does: an exception thrown inside an event
 * handler is reported to window.onerror and swallowed — it never rejects the
 * promise that was waiting on the handler, and it never reaches the caller. That
 * is precisely why a throw inside compress.ts's onload stalls it for ever rather
 * than failing it. A stub that let the throw escape would crash this suite
 * instead of reproducing the phone.
 */
const fireLoad = (img) => setTimeout(() => { try { img.onload && img.onload(); } catch { /* the browser ate it */ } }, 0);

/**
 * Install the decoder. `onSrc(img)` decides what a phone would do: fire onload
 * with these dimensions, fire onerror, or — the case that broke this — nothing.
 */
const installImage = (onSrc) => {
  const order = [];
  class StubImage {
    constructor() {
      this.width = 0;
      this.height = 0;
      this.onload = null;
      this.onerror = null;
      this._src = "";
    }
    get src() {
      return this._src;
    }
    set src(value) {
      this._src = value;
      onSrc(this, order);
    }
  }
  Object.defineProperty(globalThis, "Image", { value: StubImage, writable: true, configurable: true });
  dom.window.Image = StubImage;
  return order;
};

/** Install the canvas. Returns the draw calls it received. */
const installCanvas = ({ drawThrows = false, blobBytes = 40_000, blob = undefined } = {}) => {
  const drawn = [];
  const ctx = {
    drawImage: (...args) => {
      drawn.push(args);
      if (drawThrows) throw new Error("IndexSizeError: The index is not in the allowed range");
    },
  };
  dom.window.HTMLCanvasElement.prototype.getContext = () => ctx;
  dom.window.HTMLCanvasElement.prototype.toBlob = function toBlob(cb) {
    cb(blob !== undefined ? blob : new dom.window.Blob([new Uint8Array(blobBytes)], { type: "image/jpeg" }));
  };
  return drawn;
};

/** Record revoke calls on the same timeline the canvas draws on. */
const watchRevoke = (order) => {
  const real = globalThis.URL.revokeObjectURL;
  globalThis.URL.revokeObjectURL = () => {
    order.push("revoke");
  };
  return () => {
    globalThis.URL.revokeObjectURL = real;
  };
};

/** Settle within `ms` or fail — a hang must be a FAIL, not a suite that never ends. */
const withBound = (promise, ms, what) =>
  Promise.race([
    promise.then((v) => ({ settled: true, v })),
    new Promise((r) => setTimeout(() => r({ settled: false }), ms)),
  ]).then((out) => {
    assert.ok(out.settled, `${what} never settled within ${ms}ms — the pick is lost`);
    return out.v;
  });

console.log("\nA preview that must not wait on a canvas\n");

// ── 1. the decoder never answers ────────────────────────────────────────────
await check("a decoder that answers neither load nor error cannot lose the photo", async () => {
  installImage(() => {}); // nothing fires: HEIC on Android Chrome, memory pressure
  installCanvas({});
  const original = photo(200_000, "IMG_0001.heic", "image/heic");
  const out = await withBound(compressImageFile(original, 1280, 0.82, 200), 1500, "compressImageFile");
  assert.equal(out, original, "it must fall back to the bytes the phone already holds");
});

// ── 2. the canvas throws ────────────────────────────────────────────────────
await check("a canvas that throws cannot lose the photo either", async () => {
  installImage((img) => {
    img.width = 3000;
    img.height = 2000;
    fireLoad(img);
  });
  installCanvas({ drawThrows: true }); // iOS: a source it cannot draw into
  const original = photo(200_000);
  const out = await withBound(compressImageFile(original, 1280, 0.82, 500), 1500, "compressImageFile");
  assert.equal(out, original, "a throw inside onload must resolve, not stall the promise");
});

// ── 3. the 48 MP source ─────────────────────────────────────────────────────
await check("a 48 MP phone photo is never asked of a mobile canvas", async () => {
  installImage((img) => {
    img.width = 8160; // 50 MP sensor, straight out of the camera app
    img.height = 6120;
    fireLoad(img);
  });
  const drawn = installCanvas({ blobBytes: 9_000 });
  const original = photo(4_800_000, "IMG_4800.jpg");
  const out = await withBound(compressImageFile(original, 1280, 0.82, 500), 1500, "compressImageFile");
  assert.equal(drawn.length, 0, "drawImage on a source this big yields a blank canvas, not an error");
  assert.equal(out, original, "so it must not be drawn at all");
});

// ── 4. the encode comes back empty ──────────────────────────────────────────
await check("an encode that comes back empty is not mistaken for a photo", async () => {
  installImage((img) => {
    img.width = 3000;
    img.height = 2000;
    fireLoad(img);
  });
  installCanvas({ blob: null });
  const original = photo(200_000);
  const out = await withBound(compressImageFile(original, 1280, 0.82, 500), 1500, "compressImageFile");
  assert.equal(out, original);
});

await check("a JPEG of nothing is not smaller-is-better, it is a blank preview", async () => {
  installImage((img) => {
    img.width = 3000;
    img.height = 2000;
    fireLoad(img);
  });
  installCanvas({ blobBytes: 12 }); // what a blank canvas encodes to
  const original = photo(200_000);
  const out = await withBound(compressImageFile(original, 1280, 0.82, 500), 1500, "compressImageFile");
  assert.equal(out, original, "12 bytes cannot hold 1280×853 of photograph");
});

// ── 5. no regression: an ordinary photo still gets smaller ──────────────────
await check("an ordinary photo still gets smaller", async () => {
  installImage((img) => {
    img.width = 3000;
    img.height = 2000;
    fireLoad(img);
  });
  const drawn = installCanvas({ blobBytes: 40_000 });
  const out = await withBound(compressImageFile(photo(200_000, "IMG_0002.jpg"), 1280, 0.82, 500), 1500, "compressImageFile");
  assert.equal(drawn.length, 1, "a photo a canvas CAN hold must still be drawn");
  assert.equal(drawn[0][3], 1280, "and scaled to the cap");
  assert.equal(out.type, "image/jpeg");
  assert.ok(/\.jpg$/i.test(out.name), `renamed for the bytes it now holds: ${out.name}`);
  assert.ok(out.size < 200_000, "the whole point: less mobile data");
});

// ── 6. the object URL outlives the canvas ───────────────────────────────────
await check("the bytes are not revoked while the canvas is still reading them", async () => {
  const order = [];
  installImage((img) => {
    img.width = 3000;
    img.height = 2000;
    order.push("load");
    fireLoad(img);
  });
  const ctxDrawn = [];
  dom.window.HTMLCanvasElement.prototype.getContext = () => ({
    drawImage: () => {
      order.push("draw");
      ctxDrawn.push(1);
    },
  });
  dom.window.HTMLCanvasElement.prototype.toBlob = function toBlob(cb) {
    order.push("encode");
    cb(new dom.window.Blob([new Uint8Array(40_000)], { type: "image/jpeg" }));
  };
  const restore = watchRevoke(order);
  try {
    await withBound(compressImageFile(photo(200_000), 1280, 0.82, 500), 1500, "compressImageFile");
  } finally {
    restore();
  }
  // A mobile browser decodes an <img> lazily: revoking the blob URL the instant
  // onload fires can leave drawImage with nothing to read, which is a blank
  // canvas and no error. Revoke after the encode, never before the draw.
  assert.ok(order.includes("draw"), `nothing was drawn: ${order.join(" → ")}`);
  assert.ok(
    order.indexOf("revoke") === -1 || order.indexOf("revoke") > order.indexOf("draw"),
    `revoked before the canvas was done: ${order.join(" → ")}`
  );
});

// ── 7. a video is not a photo, and never was ────────────────────────────────
await check("a video is returned untouched and asks nothing of a decoder", async () => {
  let constructed = 0;
  installImage(() => {
    constructed++;
  });
  const clip = photo(9_000_000, "VID_0007.mp4", "video/mp4");
  const out = await withBound(compressImageFile(clip, 1280, 0.82, 200), 1000, "compressImageFile");
  assert.equal(out, clip);
  assert.equal(constructed, 0, "this is why video preview always worked: it never met the gate");
});

// ── 8. the tracker: preview first, smaller bytes at the commit ──────────────
await check("publishing still gets the compressed bytes, however late they land", async () => {
  assert.equal(typeof mod.makeCompressTracker, "function", "compress.ts must export makeCompressTracker");
  const tracker = mod.makeCompressTracker();
  const small = photo(40_000, "IMG_0002.jpg");
  let release;
  tracker.start("blob:one", new Promise((r) => (release = () => r(small))));
  assert.equal(tracker.size, 1, "an in-flight compression is tracked");
  const gate = tracker.settle();
  let settledEarly = false;
  void gate.then(() => (settledEarly = true));
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(!settledEarly, "settle() must WAIT — publishing early would upload the 5 MB original");
  release();
  const map = await gate;
  assert.equal(map.get("blob:one"), small, "and hand the smaller bytes to the upload");
  assert.equal(tracker.size, 0, "settled jobs are drained: nothing is compressed twice");
});

await check("a compression that fails cannot block the upload", async () => {
  const tracker = mod.makeCompressTracker();
  tracker.start("blob:bad", Promise.reject(new Error("canvas gone")));
  tracker.start("blob:good", Promise.resolve(photo(40_000)));
  const map = await withBound(tracker.settle(), 1000, "settle()");
  assert.ok(!map.has("blob:bad"), "the failed one is simply absent — the original uploads");
  assert.ok(map.has("blob:good"));
});

await check("settling with nothing in flight is instant and empty", async () => {
  const tracker = mod.makeCompressTracker();
  const map = await withBound(tracker.settle(), 500, "settle()");
  assert.equal(map.size, 0);
});

// ── 9. source pins: the composer no longer gates the preview ────────────────
const slice = (src, from, to) => {
  const i = src.indexOf(from);
  assert.ok(i >= 0, `anchor not found: ${from}`);
  const j = to ? src.indexOf(to, i) : -1;
  return src.slice(i, j > 0 ? j : undefined);
};

const pick = slice(appSource, "const handlePickComposerFile = async (", "\n  const togglePollBuilder");
const publish = slice(appSource, "const handleCreatePost = async (", "\n  const handleInteract");
const attach = slice(chatSource, "const handleAttach = async (", "\n  const clearRecInterval");
const send = slice(chatSource, "const submitDraft = async (", "\n  const handleAttach");

await check("the photo is staged from the bytes the phone already holds, before any canvas", async () => {
  // The staged bytes are the pick's own: either the File the picker returned, or
  // a zero-copy wrapper of it carrying a MIME sniffed from the name. Never an
  // encode — the canvas runs after the flush below.
  const norm = pick.indexOf("const file = rawFile.type ? rawFile : new File([rawFile]");
  assert.ok(norm >= 0, "staged bytes are the pick's own, at most re-labelled with a sniffed MIME");
  const createUrl = pick.indexOf("URL.createObjectURL(file)");
  assert.ok(createUrl >= 0, "the pick's bytes are the ones staged");
  assert.ok(norm < createUrl, "labelled before staging, not after");
  const flush = pick.indexOf("setComposerMediaList((cur) => [...cur, ...staged])");
  assert.ok(flush >= 0, "the staged list must be flushed to state");
  const compress = pick.indexOf("compressImageFile(");
  assert.ok(compress >= 0, "compression still happens — mobile data is not free");
  assert.ok(createUrl < compress, `staging happens after compression:\n  createUrl=${createUrl} compress=${compress}`);
  assert.ok(flush < compress, `the preview is flushed after compression starts:\n  flush=${flush} compress=${compress}`);
});

await check("nothing in the staging loop awaits a decoder any more", async () => {
  assert.ok(
    !/= await compressImageFile/.test(pick),
    "an awaited compressImageFile inside the loop is the gate that lost the photo"
  );
  assert.ok(
    !/= await compressImageFile/.test(attach),
    "chat stages attachments the same way and had the same gate"
  );
});

await check("chat's strip shows the attachment before the canvas finishes", async () => {
  const norm = attach.indexOf("const file = raw.type ? raw : new File([raw]");
  assert.ok(norm >= 0, "chat stages the pick's own bytes too");
  const createUrl = attach.indexOf("URL.createObjectURL(file)");
  assert.ok(createUrl >= 0, "and stages them, not an encode");
  assert.ok(norm < createUrl, "labelled before staging, not after");
  const flush = attach.indexOf("setPendingMedia((prev) => [...prev, ...staged])");
  assert.ok(flush >= 0, "and flush the strip");
  const compress = attach.indexOf("compressImageFile(");
  assert.ok(compress >= 0);
  assert.ok(createUrl < compress, "staging must not wait on compression");
  assert.ok(flush < compress, "the strip must not wait on compression");
});

await check("publishing waits for compression, so the smaller bytes still go up", async () => {
  const settle = publish.indexOf("compressTracker.settle()");
  assert.ok(settle >= 0, "handleCreatePost must settle in-flight compression");
  assert.ok(
    settle < publish.indexOf("storeMediaBlob({"),
    "the offline branch stores bytes too — it must wait as well"
  );
  assert.ok(/fd\.append\("file", bytes\)/.test(publish), `upload must send the settled bytes:\n${publish.match(/fd\.append\("file"[^\n]*/)?.[0]}`);
  assert.ok(
    !/fd\.append\("file", item\.file\)/.test(publish),
    "uploading item.file ignores compression that finished after the render"
  );
});

await check("sending a message waits for compression too", async () => {
  const settle = send.indexOf("compressTracker.settle()");
  assert.ok(settle >= 0, "submitDraft must settle in-flight compression");
  assert.ok(settle < send.indexOf("queueMediaOffline({"), "the offline send stores bytes too");
  assert.ok(/fd\.append\("file", bytes\)/.test(send), "the online send must use the settled bytes");
  assert.ok(!/fd\.append\("file", item\.file\)/.test(send), "not the bytes as they were at render time");
});

console.log(
  failed
    ? `\n${passed}/${passed + failed} image-preview checks passed\nIMAGE PREVIEW BROKEN`
    : `\n${passed}/${passed + failed} image-preview checks passed\nIMAGE PREVIEW VERIFIED`
);
process.exit(failed ? 1 : 0);
