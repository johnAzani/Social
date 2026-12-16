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
  assert.match(appSource, /body: JSON\.stringify\(\{ \[field\]: d\.url \}\)/, "the immediate PATCH must carry only the uploaded field");
});

check("the route merges partial PATCHes, so one field cannot reset the rest", () => {
  assert.match(meRoute, /body\.avatar_url !== undefined \?/, "avatar_url must fall back to its current value when absent");
  assert.match(meRoute, /body\.cover_url !== undefined \?/, "cover_url must fall back to its current value when absent");
});

check("the shell swaps every on-screen copy in the same tick", () => {
  assert.match(appSource, /onImageApplied\(field, String\(d\.url\)\)/, "the modal must report the applied image upward");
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
  assert.match(appSource, /void uploadProfileBlob\(blob, kind\)/, "the editor's Save must feed the upload");
});

const cropSource = await readFile(new URL("../src/components/ImageCropModal.tsx", import.meta.url), "utf8");
check("the editor crops, rotates, zooms and can never show background in the frame", () => {
  assert.match(cropSource, /setRot\(\(r\) => \(r \+ 270\) % 360\)/, "rotate must turn a quarter turn a step");
  assert.match(cropSource, /pointers\.current\.size === 2/, "two-finger pinch must zoom");
  assert.match(cropSource, /Math\.max\(win\.w \/ fp\.w, win\.h \/ fp\.h/, "zoom must floor at covering the window");
  assert.match(cropSource, /shape === "circle" \? "50%"/, "the avatar frame must be round, the cover frame rectangular");
  assert.match(cropSource, /canvas\.toBlob/, "Save must export exactly what the frame shows");
});

console.log(`\n${checks - failures}/${checks} profile-realtime checks passed`);
if (failures > 0) process.exit(1);
