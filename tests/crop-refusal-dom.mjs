// The refused Save, proven where the phone actually hits it.
//
// Reported from a phone with Avatars switched off in Admin → Media uploads:
// tapping Save in the crop editor "just closed the crop editor" with no red
// explanation. Three rounds of fixes landed the explanation and shipped the
// silence anyway, because every pin watched the WRONG LAYER:
//
//   * source regexes proved the words existed in the file;
//   * tests/crop-editor-ssr.mjs proved the editor renders an alert — but it
//     renders the editor IN ISOLATION, and the editor was never the problem.
//
// The real cause was composition. The profile sheet rendered the editor as a
// child of its own click-to-dismiss backdrop, outside the one element that
// called stopPropagation. So every tap inside the editor — Save included —
// bubbled to the backdrop, which dismissed the sheet, which unmounted the
// editor and the refusal banner it had just set, in the same tick. The message
// was always written; its host was destroyed before anybody could read it.
//
// Only a real DOM with real event bubbling can catch that. This suite mounts
// the REAL EditProfileModal and the REAL ImageCropModal, opens the editor
// through the REAL file input, dispatches a REAL bubbling click on Save, and
// asserts what the person sees: the sheet still there, the editor still there
// with the crop intact, and the refusal legible in both places — red, with the
// server's exact sentence. It also proves the fix did not simply deafen the
// backdrop: a tap on the backdrop itself still closes the sheet.
//
// jsdom does no layout and ships no canvas, no ResizeObserver, no object URLs
// and no image decoding. Those are platform gaps, so they are stubbed below —
// every stub stays dumb on purpose: none of them may decide the outcome under
// test. The component code, the React tree and the event path are all real.
import assert from "node:assert/strict";
import { register } from "node:module";
import { JSDOM } from "jsdom";

register("./lib/tsx-loader.mjs", import.meta.url);

const NEW_URL = "/api/media/9001";

// The refusal sentence is DERIVED, not copied: these are the very functions the
// upload route calls to build it (purpose -> category key -> label), so a rename
// on either side changes what this suite asserts instead of leaving a stale
// string passing here while the phone is shown something else.
const { readFile } = await import("node:fs/promises");
const { uploadKeyForPurpose, UPLOAD_CATEGORY_LABELS } = await import("../src/lib/upload-categories.ts");
const AVATAR_KEY = uploadKeyForPurpose("avatar");
const REFUSAL = `${UPLOAD_CATEGORY_LABELS[AVATAR_KEY]} uploads are temporarily disabled platform-wide by the administrator.`;
const ROUTE_SOURCE = await readFile(new URL("../src/app/api/media/upload/route.ts", import.meta.url), "utf8");
const { BUILD_ID } = await import("../src/generated/build-id.ts");

// ── A phone-shaped stage ────────────────────────────────────────────────────
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://elsku.test/",
  pretendToBeVisual: true,
});
const { window } = dom;
const defGlobal = (key, value) => {
  if (value === undefined) return;
  Object.defineProperty(globalThis, key, { value, writable: true, configurable: true });
};
for (const key of [
  "window", "document", "navigator", "HTMLElement", "HTMLInputElement", "HTMLCanvasElement",
  "Element", "Node", "Event", "MouseEvent", "File", "Blob", "FormData", "getComputedStyle",
  "requestAnimationFrame", "cancelAnimationFrame",
]) defGlobal(key, window[key]);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// No layout: hand every element a plausible phone rect, or the editor's
// measuring effect reports "still measuring your screen" and never reaches the
// upload at all.
const RECT = { x: 0, y: 0, top: 0, left: 0, width: 390, height: 430, right: 390, bottom: 430, toJSON: () => ({}) };
window.Element.prototype.getBoundingClientRect = () => ({ ...RECT });

class StubResizeObserver { observe() {} unobserve() {} disconnect() {} }
defGlobal("ResizeObserver", StubResizeObserver);
window.ResizeObserver = StubResizeObserver;

// Both URL objects: the component reaches for the global one, and node's
// createObjectURL insists on a node Blob where jsdom hands it a jsdom File.
window.URL.createObjectURL = () => "blob:stub";
window.URL.revokeObjectURL = () => {};
globalThis.URL.createObjectURL = () => "blob:stub";
globalThis.URL.revokeObjectURL = () => {};

// A 2D context that records nothing and refuses nothing: the pixels are not
// what is under test, the click path is.
const STUB_CTX = new Proxy({}, {
  get: (_t, prop) => (prop === "fillStyle" ? "#000" : () => {}),
  set: () => true,
});
window.HTMLCanvasElement.prototype.getContext = () => STUB_CTX;
window.HTMLCanvasElement.prototype.toBlob = function toBlob(cb) {
  cb(new window.Blob(["jpeg-bytes"], { type: "image/jpeg" }));
};

class StubImage {
  constructor() {
    this.width = 1200;
    this.height = 900;
    this.naturalWidth = 1200;
    this.naturalHeight = 900;
    this.onload = null;
    this._src = "";
  }
  get src() { return this._src; }
  set src(value) {
    this._src = value;
    setTimeout(() => this.onload && this.onload(), 0);
  }
}
defGlobal("Image", StubImage);
window.Image = StubImage;

// ── The server, as the admin's switch makes it answer ───────────────────────
// POST /api/media/upload is refused while Avatars are off platform-wide; the
// test flips it to a success later to prove the retry path.
let uploadRefused = true;
const calls = [];
const respond = (body, ok = true, status = 200) => ({
  ok,
  status,
  json: async () => body,
});
defGlobal("fetch", async (input, init) => {
  const url = String(input && input.url ? input.url : input);
  calls.push({ url, method: (init && init.method) || "GET" });
  if (url.includes("/api/build")) return respond({ id: BUILD_ID }); // this tab is current
  if (url.includes("/api/media/upload")) {
    return uploadRefused ? respond({ error: REFUSAL }, false, 403) : respond({ asset: { url: NEW_URL, mimeType: "image/jpeg" } });
  }
  if (url.includes("/api/users/me")) return respond({ ok: true, user: { avatar_url: NEW_URL } });
  return respond({});
});

const React = (await import("react")).default;
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { EditProfileModal } = await import("../src/components/ElskuApp.tsx");

// ── Mount the real sheet ────────────────────────────────────────────────────
const container = window.document.createElement("div");
window.document.body.appendChild(container);
const root = createRoot(container);
let closeCalls = 0;
const applied = [];
const user = {
  id: "u1", username: "ada", display_name: "Ada", bio: "", location: "", gender: "",
  birth_date: "", personalized_ads: 1, billing_currency: "USD", business_name: "", tax_id: "",
  billing_country: "", ads_on_my_content: 1, ad_blocked_categories: "", ad_consent_at: 0,
  social_links: "", avatar_url: "", cover_url: "", role: "user", verified: 0,
};

// The harness has to behave like the shell, or it flatters the bug: in the app
// `onClose` sets state that UNMOUNTS this sheet, taking the crop editor and
// its banner with it. A spy that only counts calls would leave the refusal on
// screen and report the silent close as a success.
function SheetHarness() {
  const [open, setOpen] = React.useState(true);
  return open
    ? React.createElement(EditProfileModal, {
        dark: false,
        user,
        onClose: () => {
          closeCalls += 1;
          setOpen(false);
        },
        onSaved: () => {},
        onDeleteAccount: () => {},
        onImageApplied: (field, url) => applied.push([field, url]),
      })
    : null;
}

await act(async () => {
  root.render(React.createElement(SheetHarness));
});

const sheetUp = () => container.textContent.includes("Edit Profile & Settings");
const editor = () => container.querySelector('[role="dialog"][aria-label="Crop and rotate"]');
const sheetAlerts = () =>
  [...container.querySelectorAll('[role="alert"]')]
    .filter((a) => !editor() || !editor().contains(a))
    .map((a) => ({ text: a.textContent, tone: a.className }));
const editorAlerts = () =>
  editor() ? [...editor().querySelectorAll('[role="alert"]')].map((a) => ({ text: a.textContent, tone: a.className })) : [];
const saveButton = () =>
  editor() ? [...editor().querySelectorAll("button")].find((b) => /Save as profile picture/i.test(b.textContent)) : null;
const flush = async (ms = 25) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const tap = async (el) => {
  await act(async () => {
    el.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
  });
  await flush();
};

let checks = 0;
let failures = 0;
const check = async (label, fn) => {
  checks += 1;
  try {
    await fn();
    console.log(`  ok  ${label}`);
  } catch (err) {
    failures += 1;
    console.log(`  FAIL  ${label}\n        ${err.message.split("\n").slice(0, 12).join("\n        ")}`);
  }
};

await check("the sentence asserted here is the one the real route sends", () => {
  assert.ok(AVATAR_KEY, "no upload category answers to purpose=avatar");
  assert.ok(
    ROUTE_SOURCE.includes("`\${label} uploads are temporarily disabled platform-wide by the administrator.`"),
    "the upload route no longer composes the platform-wide refusal this suite asserts"
  );
  assert.equal(REFUSAL, "Avatars uploads are temporarily disabled platform-wide by the administrator.");
});

await check("the real sheet mounts and this tab reads as current", () => {
  assert.ok(sheetUp(), "the profile sheet did not render");
  assert.ok(calls.some((c) => c.url.includes("/api/build")), "the build-freshness guard never ran");
  assert.ok(!/outdated|Update available/i.test(container.textContent), "a current tab must not be told it is stale");
});

await check("picking a photo opens the real crop editor, ready to Save", async () => {
  // The avatar picker by hook, never by index: the sheet has two file inputs
  // and picking the cover by accident would test a different refusal sentence.
  const input = container.querySelector("input[data-avatar-picker]");
  assert.ok(input, "the avatar file picker lost its data-avatar-picker hook");
  Object.defineProperty(input, "files", {
    value: [new window.File([new Uint8Array(16)], "me.jpg", { type: "image/jpeg" })],
    configurable: true,
  });
  await act(async () => {
    input.dispatchEvent(new window.Event("change", { bubbles: true }));
  });
  await flush();
  assert.ok(editor(), "the crop editor did not mount from the file picker");
  const btn = saveButton();
  assert.ok(btn, "the editor's Save button is missing — is this the avatar (circle) editor?");
  assert.ok(!btn.disabled, "Save is still disabled: the editor never measured its stage or loaded the image");
});

await check("a refused Save keeps the sheet AND the editor alive", async () => {
  await tap(saveButton());
  assert.equal(closeCalls, 0, "the Save tap dismissed the profile sheet — the click bubbled to the backdrop");
  assert.ok(sheetUp(), "the profile sheet is gone: the refusal had nowhere to be read");
  assert.ok(editor(), "the crop editor was unmounted by a refused Save: the crop is lost");
  assert.ok(calls.some((c) => c.url.includes("/api/media/upload")), "Save never reached the upload route");
});

await check("the refusal is legible inside the editor, in red, with the server's sentence", () => {
  const found = editorAlerts();
  assert.ok(found.length, "the editor shows no alert after a refused Save");
  assert.ok(
    found.some((a) => a.text.includes(REFUSAL)),
    `the editor's alert does not carry the refusal: ${found.map((a) => a.text.trim()).join(" | ")}`
  );
  assert.ok(
    found.every((a) => /text-rose/.test(a.tone)),
    "the editor's refusal must be toned red, not neutral"
  );
});

await check("the same refusal is legible in the sheet behind it", () => {
  const found = sheetAlerts();
  assert.ok(found.length, "the sheet shows no status alert after a refused Save");
  assert.ok(
    found.some((a) => a.text.includes(REFUSAL)),
    `the sheet's alert does not carry the refusal: ${found.map((a) => a.text.trim()).join(" | ")}`
  );
  assert.ok(found.some((a) => /text-rose/.test(a.tone)), "the sheet's refusal must be toned red");
});

await check("the crop survives for a retry, and the retry succeeds", async () => {
  await tap(saveButton()); // refused again: still open, still nothing dismissed
  assert.equal(closeCalls, 0, "the second Save tap dismissed the sheet");
  assert.ok(editor(), "the editor closed on the second refused Save");

  uploadRefused = false; // the admin switches Avatars back on
  await tap(saveButton());
  await flush();
  assert.deepEqual(applied, [["avatar_url", NEW_URL]], "a successful upload must apply the new photo immediately");
  assert.ok(!editor(), "the editor should close once the upload succeeds");
  assert.equal(closeCalls, 0, "a successful upload must not dismiss the sheet either");
  const ok = sheetAlerts().find((a) => /Profile photo updated/i.test(a.text));
  assert.ok(ok, "the sheet must confirm the update");
  assert.ok(/text-emerald/.test(ok.tone), "a success must be toned green, not red");
});

await check("the backdrop still closes the sheet when it is what gets tapped", async () => {
  const backdrop = [...container.querySelectorAll("div")].find((d) => d.className.includes("fixed inset-0"));
  assert.ok(backdrop, "the sheet's backdrop is gone");
  await tap(backdrop);
  assert.equal(closeCalls, 1, "tapping the backdrop itself must still dismiss the sheet — the guard must not deafen it");
  assert.ok(!sheetUp(), "the backdrop tap reported a close but left the sheet on screen");
});

await act(async () => root.unmount());

console.log(`\n${checks - failures}/${checks} crop-refusal DOM checks passed`);
if (failures > 0) process.exit(1);
