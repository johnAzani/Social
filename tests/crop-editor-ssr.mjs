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
// "The red box renders" deserved a proof that does not depend on trusting a
// regex. It was NOT the whole story: the phone was right, and the editor was
// closing before anybody could read the box. The sheet rendered the editor as
// a child of its click-to-dismiss backdrop, outside the one element that
// stopped propagation, so every tap in the editor — Save included — bubbled up
// and unmounted the sheet along with the alert it had just set. Isolated
// renders and source pins could not see that, because the bug was in how the
// two real components compose. tests/crop-refusal-dom.mjs mounts them
// together in a real DOM and clicks Save.
import assert from "node:assert/strict";
import { register } from "node:module";

register("./lib/tsx-loader.mjs", import.meta.url);

const { renderToString } = await import("react-dom/server");
const React = (await import("react")).default;
const { default: ImageCropModal } = await import("../src/components/ImageCropModal.tsx");

// Derived from the same label map the upload route uses, so this suite cannot
// drift into asserting a sentence the server never sends.
const { uploadKeyForPurpose, UPLOAD_CATEGORY_LABELS } = await import("../src/lib/upload-categories.ts");
const REFUSAL = `${UPLOAD_CATEGORY_LABELS[uploadKeyForPurpose("avatar")]} uploads are temporarily disabled platform-wide by the administrator.`;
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

// ── The wiring, not the component ───────────────────────────────────────────
// The two checks above render ImageCropModal IN ISOLATION. That is why three
// rounds of "fixed" shipped a phone that still closed the editor in silence:
// the bug was never in the component. The editor was rendered as a child of
// the profile sheet's click-to-dismiss backdrop but outside the one element
// that stopped propagation, so every tap in it — Save included — bubbled to
// the backdrop, dismissed the sheet, and unmounted the editor together with
// the refusal banner it had just set. These pins watch the nesting.
const { readFile } = await import("node:fs/promises");
const appSource = await readFile(new URL("../src/components/ElskuApp.tsx", import.meta.url), "utf8");
const modalSource = await readFile(new URL("../src/components/ImageCropModal.tsx", import.meta.url), "utf8");

check("the editor contains its own clicks, whoever hosts it", () => {
  assert.match(
    modalSource,
    /role="dialog"\s+aria-label=\{title\}\s+onClick=\{\(e\) => e\.stopPropagation\(\)\}/,
    "the full-screen editor root must stop click propagation, or a host backdrop can dismiss it mid-Save"
  );
});

check("the profile sheet hosts the editor OUTSIDE its click-to-dismiss backdrop", () => {
  const sheet = appSource.slice(
    appSource.indexOf("function EditProfileModal"),
    appSource.indexOf("{crop && (")
  );
  assert.match(
    sheet,
    /if \(e\.target === e\.currentTarget\) onClose\(\);/,
    "the sheet backdrop must dismiss only on clicks that land on the backdrop itself"
  );
  assert.match(
    appSource.slice(appSource.indexOf("function EditProfileModal")),
    /<\/form>\s*<\/div>\s*\{crop && \(/,
    "the form closes, then the backdrop closes, and only then may the editor render — a sibling, never a child of the backdrop"
  );
});

check("no dialog backdrop in the shell closes on a bubbled descendant click", () => {
  // Walk every full-screen root that carries an onClick and classify its
  // handler. Guarded = dismisses only when the click landed on the backdrop
  // itself. The two exceptions are VIEWERS: tapping the photo or the dark
  // area to dismiss is the feature there, not the landmine.
  const lines = appSource.split("\n");
  const roots = [];
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].includes('className="fixed inset-0')) continue;
    const window = lines.slice(i, i + 4).join("\n");
    const m = window.match(/onClick=\{([\s\S]{0,160}?)\}/);
    if (!m) continue;
    roots.push({
      at: i + 1,
      guarded: m[1].includes("e.target === e.currentTarget"),
      label: m[1].replace(/\s+/g, " ").trim().slice(0, 60),
    });
  }
  const unguarded = roots.filter((r) => !r.guarded);
  assert.ok(roots.length >= 9, `expected to find the shell's backdrop roots, found ${roots.length}`);
  assert.ok(
    unguarded.every((r) => r.label.includes("closeStoryFeed") || r.label.includes("setAvatarLightbox")),
    `a dialog backdrop closes on bubbled descendant clicks (line ${unguarded.map((r) => r.at).join(", ")}): ${unguarded.map((r) => r.label).join(" | ")}`
  );
  const guarded = roots.filter((r) => r.guarded).length;
  assert.ok(guarded >= 7, `expected the self-click guard on all seven dialog backdrops, found ${guarded}`);
});

console.log(`\n${checks - failures}/${checks} crop-editor SSR checks passed`);
if (failures > 0) process.exit(1);
