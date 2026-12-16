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
// Only a real DOM with real event bubbling can catch that, so this suite mounts
// the REAL EditProfileModal and the REAL ImageCropModal (tests/lib/dom.mjs
// provides the DOM and stubs only the platform gaps jsdom does not implement).
// It is the exemplar for rule 9 in docs/ENGINEERING.md: reproduce the report at
// the layer it came from, watch it fail, then fix it.
import assert from "node:assert/strict";
import { register } from "node:module";
import { readFile } from "node:fs/promises";
import { createDom } from "./lib/dom.mjs";

register("./lib/tsx-loader.mjs", import.meta.url);

const NEW_URL = "/api/media/9001";

// The refusal sentence is DERIVED, not copied: these are the very functions the
// upload route calls to build it (purpose -> category key -> label), so a rename
// on either side changes what this suite asserts instead of leaving a stale
// string passing here while the phone is shown something else.
const { uploadKeyForPurpose, UPLOAD_CATEGORY_LABELS } = await import("../src/lib/upload-categories.ts");
const AVATAR_KEY = uploadKeyForPurpose("avatar");
const REFUSAL = `${UPLOAD_CATEGORY_LABELS[AVATAR_KEY]} uploads are temporarily disabled platform-wide by the administrator.`;
const ROUTE_SOURCE = await readFile(new URL("../src/app/api/media/upload/route.ts", import.meta.url), "utf8");
const { BUILD_ID } = await import("../src/generated/build-id.ts");

const dom = await createDom();
const { React } = dom;

// The server, as the admin's switch makes it answer: refused while Avatars are
// off platform-wide, flipped to a success later to prove the retry path.
let uploadRefused = true;
dom.stubFetch(async (url) => {
  if (url.includes("/api/build")) return { body: { id: BUILD_ID } }; // this tab is current
  if (url.includes("/api/media/upload")) {
    return uploadRefused
      ? { body: { error: REFUSAL }, ok: false, status: 403 }
      : { body: { asset: { url: NEW_URL, mimeType: "image/jpeg" } } };
  }
  if (url.includes("/api/users/me")) return { body: { ok: true, user: { avatar_url: NEW_URL } } };
  return { body: {} };
});

// Imported AFTER the DOM exists: the module graph expects document by render time.
const { EditProfileModal } = await import("../src/components/ElskuApp.tsx");

let closeCalls = 0;
const applied = [];
const user = {
  id: "u1", username: "ada", display_name: "Ada", bio: "", location: "", gender: "",
  birth_date: "", personalized_ads: 1, billing_currency: "USD", business_name: "", tax_id: "",
  billing_country: "", ads_on_my_content: 1, ad_blocked_categories: "", ad_consent_at: 0,
  social_links: "", avatar_url: "", cover_url: "", role: "user", verified: 0,
};

// The harness has to behave like the shell, or it flatters the bug: in the app
// `onClose` sets state that UNMOUNTS this sheet, taking the crop editor and its
// banner with it. A spy that only counts calls would leave the refusal on screen
// and report the silent close as a pass.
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

const view = await dom.mount(React.createElement(SheetHarness));
const container = view.container;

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
    ROUTE_SOURCE.includes("`${label} uploads are temporarily disabled platform-wide by the administrator.`"),
    "the upload route no longer composes the platform-wide refusal this suite asserts"
  );
  assert.equal(REFUSAL, "Avatars uploads are temporarily disabled platform-wide by the administrator.");
});

await check("the real sheet mounts and this tab reads as current", () => {
  assert.ok(sheetUp(), "the profile sheet did not render");
  assert.ok(dom.calls.some((c) => c.url.includes("/api/build")), "the build-freshness guard never ran");
  assert.ok(!/outdated|Update available/i.test(container.textContent), "a current tab must not be told it is stale");
});

await check("picking a photo opens the real crop editor, ready to Save", async () => {
  // The avatar picker by hook, never by index: the sheet has two file inputs and
  // picking the cover by accident would test a different refusal sentence.
  const input = container.querySelector("input[data-avatar-picker]");
  assert.ok(input, "the avatar file picker lost its data-avatar-picker hook");
  Object.defineProperty(input, "files", {
    value: [new dom.window.File([new Uint8Array(16)], "me.jpg", { type: "image/jpeg" })],
    configurable: true,
  });
  await dom.act(async () => {
    input.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  });
  await dom.flush();
  assert.ok(editor(), "the crop editor did not mount from the file picker");
  const btn = saveButton();
  assert.ok(btn, "the editor's Save button is missing — is this the avatar (circle) editor?");
  assert.ok(!btn.disabled, "Save is still disabled: the editor never measured its stage or loaded the image");
});

await check("a refused Save keeps the sheet AND the editor alive", async () => {
  await dom.tap(saveButton());
  assert.equal(closeCalls, 0, "the Save tap dismissed the profile sheet — the click bubbled to the backdrop");
  assert.ok(sheetUp(), "the profile sheet is gone: the refusal had nowhere to be read");
  assert.ok(editor(), "the crop editor was unmounted by a refused Save: the crop is lost");
  assert.ok(dom.calls.some((c) => c.url.includes("/api/media/upload")), "Save never reached the upload route");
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
  await dom.tap(saveButton()); // refused again: still open, still nothing dismissed
  assert.equal(closeCalls, 0, "the second Save tap dismissed the sheet");
  assert.ok(editor(), "the editor closed on the second refused Save");

  uploadRefused = false; // the admin switches Avatars back on
  await dom.tap(saveButton());
  await dom.flush();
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
  await dom.tap(backdrop);
  assert.equal(closeCalls, 1, "tapping the backdrop itself must still dismiss the sheet — the guard must not deafen it");
  assert.ok(!sheetUp(), "the backdrop tap reported a close but left the sheet on screen");
});

await view.unmount();

console.log(`\n${checks - failures}/${checks} crop-refusal DOM checks passed`);
if (failures > 0) process.exit(1);
