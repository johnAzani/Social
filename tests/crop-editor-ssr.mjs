// The crop editor's refusal alert, proven in ACTUAL MARKUP — not in source.
//
// Reported from a phone: with Avatars switched off in Admin → Media uploads,
// tapping Save "just closed the crop editor" with no red explanation. Source
// pins can prove the alert exists in the component; they cannot prove it
// RENDERS — a conditional gone wrong, a prop mis-wired, a class that hides
// the box, all pass a regex and all ship a silent editor. So this suite
// server-renders the editor the way a phone would mount it and inspects the
// HTML: with an `error` the markup must contain a role="alert" box carrying
// the exact refusal sentence and the Save button beneath it; without one, no
// alert box at all.
//
// (The phone report itself turned out to be a tab opened before any of the
// feedback code existed — mobile browsers keep an open tab's JS heap alive
// for hours — but "the red box renders" deserved a proof that does not
// depend on trusting a regex.)
import assert from "node:assert/strict";
import { register } from "node:module";

register("./lib/tsx-loader.mjs", import.meta.url);

const { renderToString } = await import("react-dom/server");
const React = (await import("react")).default;
const { default: ImageCropModal } = await import("../src/components/ImageCropModal.tsx");

const REFUSAL = "Avatars uploads are temporarily disabled platform-wide by the administrator.";
const noop = () => {};
const fakeFile = new File([new Uint8Array(8)], "avatar.jpg", { type: "image/jpeg" });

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

const render = (error) =>
  renderToString(
    React.createElement(ImageCropModal, {
      file: fakeFile,
      shape: "circle",
      aspect: 1,
      outWidth: 512,
      title: "Crop and rotate",
      error,
      onCancel: noop,
      onSave: noop,
    })
  );

check("a refused upload renders a visible alert carrying the exact reason", () => {
  const html = render(REFUSAL);
  assert.match(html, /role="alert"/, "the refusal must be announced as an alert");
  assert.ok(html.includes(REFUSAL), "the alert must carry the server's exact sentence");
  assert.ok(
    html.indexOf('role="alert"') < html.indexOf("Save as profile picture"),
    "the alert must sit ABOVE the Save button, in the always-visible footer"
  );
  assert.match(html, /text-rose-400/, "the alert must be toned red, not neutral");
});

check("with no refusal the editor renders no alert box", () => {
  const html = render("");
  assert.ok(!html.includes('role="alert"'), "an empty error must not render an empty alert");
  assert.match(html, /Save as profile picture/, "the Save button must still render");
});

console.log(`\n${checks - failures}/${checks} crop-editor SSR checks passed`);
if (failures > 0) process.exit(1);
