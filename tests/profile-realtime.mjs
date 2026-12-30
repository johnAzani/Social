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
const nextConfig = await readFile(new URL("../next.config.ts", import.meta.url), "utf8");
const buildRoute = await readFile(new URL("../src/app/api/build/route.ts", import.meta.url), "utf8");
const swSource = await readFile(new URL("../public/sw.js", import.meta.url), "utf8");
const cropModalSource = await readFile(new URL("../src/components/ImageCropModal.tsx", import.meta.url), "utf8");
const genScript = await readFile(new URL("../scripts/gen-build-id.mjs", import.meta.url), "utf8");
const gitignore = await readFile(new URL("../.gitignore", import.meta.url), "utf8");
const prChecksWf = await readFile(new URL("../.github/workflows/pr-checks.yml", import.meta.url), "utf8");
const deployWf = await readFile(new URL("../.github/workflows/deploy-cloudflare.yml", import.meta.url), "utf8");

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

check("every build carries a unique id, baked into client and worker alike", () => {
  // The id is a JSON module imported by BOTH sides, so the compiler inlines
  // the same value into the client chunk and the server bundle of one build.
  // An env var cannot do this: Next re-injects config env into process.env at
  // every server start, so a served worker would answer with a fresh id per
  // isolate restart and every tab would reload in a storm.
  assert.match(nextConfig, /nextCmd === "build"/, "the id must regenerate on build");
  assert.match(nextConfig, /nextCmd === "dev"/, "dev must stamp too");
  assert.match(nextConfig, /existsSync\("src\/generated\/build-id\.ts"\)/, "a fresh checkout must stamp before compiling");
  assert.match(nextConfig, /gen-build-id\.mjs/, "next.config must stamp via the generator");
  assert.match(buildRoute, /import \{ BUILD_ID \} from "@\/generated\/build-id"/, "the route must serve the compiled-in build id");
  assert.match(buildRoute, /no-store/, "a cached build id would tell every stale tab it is current");
  assert.match(genScript, /GITHUB_SHA/, "a CI build must stamp with its commit");
  // A bare `build/` pattern matches ANY directory named build at ANY depth —
  // it silently kept src/app/api/build/route.ts out of git once already, and
  // an uncommitted route means the guard 404s in production forever.
  assert.ok(!/^build\/$/m.test(gitignore), "the ignore list must scope build/ to the repo root");
  // The id module is gitignored, so EVERY workflow that type-checks a fresh
  // checkout must generate it first — the deploy workflow once missed the step
  // and died in its own Type-check after the merge was already green in CI.
  assert.match(prChecksWf, /node scripts\/gen-build-id\.mjs/, "pr-checks must generate the build id before tsc");
  assert.match(deployWf, /node scripts\/gen-build-id\.mjs/, "the deploy workflow must generate the build id before tsc");
});

check("no click inside the crop editor can die without a word", () => {
  // A Save click used to have four silent exits: window not measured yet,
  // canvas context null, toBlob returning null (low-memory phones), and a
  // rejecting onSave. Each looked exactly like "the server refused and told
  // me nothing" — the spinner stopped and the screen said zero. Every exit
  // now writes the same rose alert above Save.
  const cropSource = cropModalSource;
  assert.match(cropSource, /const \[localError, setLocalError\] = useState\(""\)/, "the editor must own a voice for its own failures");
  assert.match(cropSource, /setLocalError\("The editor is still measuring your screen/, "an unmeasured window must speak");
  assert.match(cropSource, /setLocalError\("This device could not open a canvas/, "a null canvas context must speak");
  assert.match(cropSource, /setLocalError\("This device could not prepare the image file/, "a null toBlob must speak");
  assert.match(cropSource, /setLocalError\("Something interrupted the upload/, "a rejecting onSave must speak");
  assert.match(cropSource, /\{error \|\| localError\}/, "both voices must render in the alert above Save");
  // And the tab can always say WHICH build it is running, for the next time
  // a phone reports a bug that shipped hours ago.
  assert.match(appSource, /build \{BUILD_ID\}/, "the settings sheet must show the running build id");
});

check("a tab older than the deploy reloads itself instead of running old code", () => {
  // The phone keeps an open tab's JS heap alive for hours and restores it from
  // the bfcache with no document load — that is how a user clicks through
  // yesterday's bundle an hour after the fix shipped and reports the fixed bug
  // as "still broken". The guard compares the baked id with the live one on
  // boot, on bfcache restore and on every return to the foreground.
  assert.match(appSource, /import \{ BUILD_ID \} from "@\/generated\/build-id"/, "the client must carry the compiled-in build id");
  assert.match(appSource, /fetch\(`\/api\/build\?cb=\$\{Date\.now\(\)\}`, \{ cache: "no-store" \}\)/, "the client must ask the server which build is live — cache-busted, so no intermediary can answer it stale");
  assert.match(appSource, /forceFreshReload\(\)/, "a stale tab must reload itself past the worker, not through its cache");
  assert.match(appSource, /elsku-stale-reload/, "the reload must be throttled so no loop is possible");
  assert.match(appSource, /event\.persisted\) void check\(\)/, "a bfcache restore must re-check the build");
  assert.match(appSource, /document\.visibilityState === "visible"\) void check\(\)/, "returning to the tab must re-check the build");
  assert.match(appSource, /setInterval\(\(\) => void check\(\), 5 \* 60 \* 1000\)/, "a foreground tab across a deploy must re-check on a timer");
  // The cache name is a version, and the version IS the mechanism: activate
  // purges every cache that is not the current one, so a bumped name is what
  // actually deletes last week's chunks from a phone. Pinning the literal name
  // (as this line once did, at v13) cannot express "must move on" — it can only
  // go stale and fail the next bump, which is exactly the failure this line
  // produced. So: pin the shape, pin the purge, and pin a FLOOR that moves
  // whenever the name moves.
  const cacheVersion = Number((swSource.match(/elsku-offline-v(\d+)/) || [])[1] || 0);
  assert.ok(cacheVersion >= 14, `the offline cache name must move on so old chunks are purged (saw v${cacheVersion})`);
  assert.match(swSource, /keys\.filter\(\(k\) => k !== CACHE_NAME\)/, "activate must purge every cache but the current one");
});

check("the settings sheet shows a human-readable staleness verdict", () => {
  // The automatic reload can miss (a tab restored from a dead browser process,
  // a fetch blocked while the guard was young). The sheet then says so in
  // plain sight and offers the reload as a button — "which build am I on"
  // stops being a support guessing game.
  assert.match(appSource, /data-stale-update/, "the sheet must offer a manual update when stale");
  assert.match(appSource, /outdated — tap to update/, "the stale verdict must be readable English");
  assert.match(appSource, /• up to date/, "the current verdict must be visible too");
  assert.match(appSource, /setBuildState\(String\(d\.id\) === BUILD_ID \? "current" : "stale"\)/, "the verdict must compare against the live build id");
});

console.log(`\n${checks - failures}/${checks} profile-realtime checks passed`);
if (failures > 0) process.exit(1);
