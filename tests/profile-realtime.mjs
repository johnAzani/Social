// Profile images apply in real time: an upload IS the change.
//
// Reported from a phone: "I uploaded a new profile photo, it successfully
// uploaded but the profile photo did not change in real-time." The upload
// handler staged the new URL in the form draft and waited for the form's
// Save to PATCH it — so a successful upload changed nothing on screen: the
// header avatar, the profile page and the sheet itself kept the old photo
// until a manual save or a reload.
//
// The contract pinned here:
//   * a successful upload PATCHes /api/users/me immediately, with ONLY the
//     uploaded field in the body;
//   * the route merges partial bodies — every absent field falls back to its
//     current value — so a one-field PATCH cannot reset anything else (this
//     is what makes the immediate apply safe);
//   * the modal reports the applied image to the shell, and the shell swaps
//     every copy on screen (me → header/status/profile, profileData → an
//     open profile page) in the same tick.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const appSource = await readFile(new URL("../src/components/ElskuApp.tsx", import.meta.url), "utf8");
const meRoute = await readFile(new URL("../src/app/api/users/me/route.ts", import.meta.url), "utf8");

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

check("a successful upload persists itself with a one-field PATCH", () => {
  assert.match(appSource, /const patch = await fetch\("\/api\/users\/me"/, "the upload no longer PATCHes the profile");
  assert.match(appSource, /body: JSON\.stringify\(\{ \[field\]: url \}\)/, "the immediate PATCH must carry only the uploaded field");
});

check("every profile/story upload client reads the shape the route actually returns", () => {
  // The route answers { asset: { url } }. A top-level `url` never existed, so
  // a SUCCESSFUL upload fell into the failure branch — the photo reached the
  // server, the phone said nothing, nothing changed on screen. That misread
  // (plus the unrendered statusMsg) was the entire "failed silently" report;
  // the story composer had its own copy of the same misread.
  assert.match(appSource, /const url = String\(d\.asset\?\.url \|\| ""\);/, "the profile upload must read asset.url");
  assert.match(appSource, /const url = String\(d\?\.asset\?\.url \|\| ""\);/, "the story upload must read asset.url");
  assert.ok(!/setMediaUrl\(d\.url/.test(appSource), "the story upload still reads a url that never existed");
});

check("the route merges partial PATCHes, so one field cannot reset the rest", () => {
  assert.match(meRoute, /body\.avatar_url !== undefined \?/, "avatar_url must fall back to its current value when absent");
  assert.match(meRoute, /body\.cover_url !== undefined \?/, "cover_url must fall back to its current value when absent");
});

check("the shell swaps every on-screen copy in the same tick", () => {
  assert.match(appSource, /onImageApplied\(field, url\)/, "the modal must report the applied image upward");
  assert.match(appSource, /onImageApplied=\{\(field, url\) =>/, "the shell must accept the applied image");
  assert.match(appSource, /setMe\(\(prev\) => \(prev \? \{ \.\.\.prev, \[field\]: url \} : prev\)\)/, "me must carry the new image");
  assert.match(
    appSource,
    /setProfileData\(\(prev\) => \(prev && prev\.id === me\.id \? \{ \.\.\.prev, \[field\]: url \} : prev\)\)/,
    "an open profile page of my own must carry the new image"
  );
});

check("a picked photo opens the crop-and-rotate editor, never a bare upload", () => {
  assert.match(appSource, /setCrop\(\{ file: f, kind: "avatar" \}\)/, "the avatar picker must open the editor");
  assert.match(appSource, /setCrop\(\{ file: f, kind: "cover" \}\)/, "the cover picker must open the editor");
  assert.ok(!/void uploadProfileImage\(f/.test(appSource), "a picker still uploads without cropping");
});

const cropSource = await readFile(new URL("../src/components/ImageCropModal.tsx", import.meta.url), "utf8");
check("the editor crops, rotates, zooms and can never show background in the frame", () => {
  assert.match(cropSource, /setRot\(\(r\) => \(r \+ 270\) % 360\)/, "rotate must turn a quarter turn a step");
  assert.match(cropSource, /pointers\.current\.size === 2/, "two-finger pinch must zoom");
  assert.match(cropSource, /Math\.max\(win\.w \/ fp\.w, win\.h \/ fp\.h/, "zoom must floor at covering the window");
  assert.match(cropSource, /shape === "circle" \? "50%"/, "the avatar frame must be round, the cover frame rectangular");
  assert.match(cropSource, /canvas\.toBlob/, "Save must export exactly what the frame shows");
});

check("a refused upload is never silent: the sheet banners it, the editor repeats it", () => {
  // The admin's media switches answer a blocked avatar with a clear server
  // error — and the sheet wrote it to a state NOTHING rendered. Every
  // failure path in the form was pure silence. The message must render as an
  // alert, the editor (which covers the sheet) must repeat it, and a refused
  // Save must keep the crop open so the framing survives a retry.
  assert.match(appSource, /\{statusMsg && \(/, "the sheet must render its status message");
  assert.match(appSource, /role="alert"/, "the status must be announced as an alert");
  assert.match(appSource, /const ok = await uploadProfileBlob\(blob, crop\.kind\);/, "the editor must learn whether the upload landed");
  assert.match(appSource, /if \(ok\) setCrop\(null\);/, "a refused upload must keep the crop open for retry");
  assert.match(appSource, /error=\{statusMsg && !statusOk \? statusMsg : ""\}/, "the editor must show the refusal inside itself");
});

check("uploadProfileBlob reports success and failure to its caller", () => {
  assert.match(appSource, /Promise<boolean> =>/, "the upload must return whether it landed");
  assert.match(
    appSource,
    /setStatusMsg\(kind === "avatar" \? "Profile photo updated\." : "Cover updated\.", true\)/,
    "success must carry the ok tone"
  );
});

console.log(`\n${checks - failures}/${checks} profile-realtime checks passed`);
if (failures > 0) process.exit(1);
