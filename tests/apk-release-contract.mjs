// The APK release contract, enforced.
//
// Born 2026-12-14: #231 shipped versionCode 6 in build.gradle and repointed
// APK_UPDATE.tag/downloadUrl at the new release, but left APK_UPDATE's own
// versionCode/versionName at 5. The update dialog compares the running APK's
// versionCode against APK_UPDATE.versionCode — 5 < 5 is false — so every
// installed build was silently told it was up to date. No test failed. No
// alarm rang. Users just never saw the dialog.
//
// This suite makes that class of miss impossible: the three places that must
// agree (build.gradle, appConfig.ts, and the release/download naming) are
// cross-asserted on every PR, and the config route is pinned to the baked
// canary (no request-time GitHub egress from the Worker — shared Cloudflare
// IPs get rate-limited there, which was the second half of the same bug).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const gradle = readFileSync("android-apk/app/build.gradle", "utf8");
const config = readFileSync("src/lib/appConfig.ts", "utf8");
const brand = readFileSync("src/lib/brand.ts", "utf8");
const route = readFileSync("src/app/api/app/config/route.ts", "utf8");
const downloadPage = readFileSync("src/app/download/page.tsx", "utf8");

const gCode = Number(/versionCode\s+(\d+)/.exec(gradle)?.[1]);
const gName = /versionName\s+"([^"]+)"/.exec(gradle)?.[1];
const cCode = Number(/versionCode:\s*(\d+)/.exec(config)?.[1]);
const cName = /versionName:\s*"([^"]+)"/.exec(config)?.[1];
const cTag = /tag:\s*"([^"]+)"/.exec(config)?.[1];
const cUrl = /downloadUrl:\s*"([^"]+)"/.exec(config)?.[1];
const artifact = /apkArtifact:\s*"([^"]+)"/.exec(brand)?.[1];

let failures = 0;
const check = (label, fn) => {
  try {
    fn();
    console.log(`  ok  ${label}`);
  } catch (err) {
    failures += 1;
    console.log(`  FAIL  ${label}\n        ${err.message}`);
  }
};

console.log("APK release contract");

check("build.gradle and APK_UPDATE agree on versionCode", () =>
  assert.equal(cCode, gCode, `appConfig says ${cCode}, build.gradle says ${gCode} — bump BOTH when shipping an APK`));
check("build.gradle and APK_UPDATE agree on versionName", () =>
  assert.equal(cName, gName, `appConfig says ${cName}, build.gradle says ${gName} — bump BOTH when shipping an APK`));
check("APK_UPDATE.tag is android-v<versionName>", () =>
  assert.equal(cTag, `android-v${cName}`, `tag ${cTag} does not match versionName ${cName}`));
check("APK_UPDATE.downloadUrl points at the tag and the branded artifact", () =>
  assert.ok(
    cUrl?.endsWith(`/releases/download/${cTag}/${artifact}`),
    `downloadUrl ${cUrl} must end with /releases/download/${cTag}/${artifact}`
  ));
check("the download page offers the same branded artifact under android-latest", () =>
  assert.ok(
    downloadPage.includes(`android-latest/${artifact}`) || downloadPage.includes("apkArtifact"),
    "download page must resolve the android-latest asset through brand.apkArtifact"
  ));
check("the config route reads the baked canary, not GitHub at request time", () => {
  assert.ok(route.includes("generated/app-update.json"), "route must import src/generated/app-update.json");
  assert.ok(!/fetch\(/.test(route), "route must not fetch at request time (Worker egress to GitHub is rate-limited/blocked)");
  assert.ok(!route.includes("api.github.com"), "no GitHub API calls from the Worker — the canary is baked at deploy time");
});

if (failures) {
  console.error(`\nAPK RELEASE CONTRACT BROKEN (${failures})`);
  process.exit(1);
}
console.log("\nAPK RELEASE CONTRACT HOLDS");
