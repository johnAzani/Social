/**
 * "Me trying to upload photos I am trying from the Android apk."
 *
 * One sentence, and four rounds of browser-side theory were looking at the wrong
 * machine. The APK is a WebView shell, and a WebView does not get file picks for
 * free: MainActivity.onShowFileChooser ferries them across, and its paths around
 * a multi-select pick are exactly where silence lives —
 *
 *   - the catch around startActivityForResult returns false WITHOUT answering the
 *     callback: no change, no cancel, ever;
 *   - a RESULT_OK whose data is empty (what a misbehaving OEM gallery returns for
 *     EXTRA_ALLOW_MULTIPLE picks) parses to null and is handed straight back, and
 *     the WebView turns a null callback into a silent cancel;
 *   - an activity recreated while the picker was up finds filePathCallback null
 *     and drops the result on the floor.
 *
 * Single-select picks carry their URI in Intent data and arrive fine — which is
 * precisely why videos work and photos do not: the photo input is the
 * multi-select one.
 *
 * The phone cannot wait for a new APK to take a photo. So the fix has two speeds:
 *
 *   NOW, from the web: the APK's WebView announces itself in the user agent
 *   ("ElskuApp/<version>"), and a fixed APK will announce a bridge
 *   (window.ElskuBridge.filePickerVersion()). Absent the bridge, the composer
 *   routes photo picks through the SINGLE-select input — the same shape as the
 *   video input that provably works on the reporting device. Multi-select returns
 *   the moment a bridge-carrying APK is installed.
 *
 *   NEXT APK: the bridge answers every path (the catch answers the callback),
 *   reads clipData itself when parseResult comes back empty on RESULT_OK, tells
 *   the page via window.__elskuPickEmpty when a pick died in transit, and exposes
 *   its version so the web half knows it may offer multi again.
 *
 * Run: npm run test:apk-bridge   (no server needed)
 */

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { register } from "node:module";

register("./lib/tsx-loader.mjs", import.meta.url);

const appSource = readFileSync(new URL("../src/components/ElskuApp.tsx", import.meta.url), "utf8");
const javaSource = readFileSync(
  new URL("../android-apk/app/src/main/java/social/kora/app/MainActivity.java", import.meta.url),
  "utf8"
);
const probeSource = readFileSync(new URL("../src/app/diagnostics/pick/page.tsx", import.meta.url), "utf8");
const serviceSource = readFileSync(
  new URL("../android-apk/app/src/main/java/social/kora/app/ElskuMessagingService.java", import.meta.url),
  "utf8"
);
const fcmSource = readFileSync(new URL("../src/lib/fcm.ts", import.meta.url), "utf8");
const deploySource = readFileSync(new URL("../.github/workflows/deploy-cloudflare.yml", import.meta.url), "utf8");
const authSource = readFileSync(new URL("../src/lib/auth.ts", import.meta.url), "utf8");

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
    console.log(`        ${String(err && err.message).split("\n").slice(0, 6).join("\n        ")}`);
  }
};

let mod = null;
try {
  mod = await import("../src/lib/pick-speech.ts");
} catch (err) {
  mod = { importError: err };
}

console.log("\nThe APK gets a working photo path today, and a fixed bridge next release\n");

const APK_UA =
  "Mozilla/5.0 (Linux; Android 12; TECNO CG7) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/96.0.4664.104 Mobile Safari/537.36 ElskuApp/1.4.0";
const WEB_UA =
  "Mozilla/5.0 (Linux; Android 12; TECNO CG7) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/96.0.4664.104 Mobile Safari/537.36";

await check("inside an old APK, photos travel the single-select road", async () => {
  assert.ok(mod && !mod.importError, `pick-speech must import: ${mod?.importError?.message}`);
  assert.equal(mod.imagePickShape(APK_UA, undefined), "single", "no bridge: the multi path is the silent one");
  assert.equal(mod.imagePickShape(APK_UA, null), "single");
});

await check("a bridge-carrying APK gets multi-select back", async () => {
  assert.equal(mod.imagePickShape(APK_UA, { filePickerVersion: () => 2 }), "multi");
});

await check("an APK whose bridge is older than the fix stays single", async () => {
  assert.equal(mod.imagePickShape(APK_UA, { filePickerVersion: () => 1 }), "single");
});

await check("a plain browser keeps multi-select, bridge or no bridge", async () => {
  assert.equal(mod.imagePickShape(WEB_UA, undefined), "multi", "browsers were never the broken party");
  assert.equal(mod.imagePickShape(WEB_UA, { filePickerVersion: () => 2 }), "multi");
});

await check("the composer routes photo picks through that verdict", async () => {
  const at = appSource.indexOf("const openPick = ");
  assert.ok(at !== -1);
  const block = appSource.slice(at, at + 900);
  assert.match(block, /imagePickShape\(/, "openPick must ask the capability gate");
  assert.match(block, /singleImageInputRef/, "and hold the single-select door");
});

await check("the page listens for a pick that died in the APK's transit", async () => {
  assert.match(appSource, /__elskuPickEmpty/, "the hook the bridge calls when a pick came back empty");
  const at = appSource.indexOf("__elskuPickEmpty");
  const block = appSource.slice(Math.max(0, at - 600), at + 600);
  assert.match(block, /emptyPickMessage\("image"\)/, "and it lands as the persistent sentence, not a toast");
});

await check("the bridge answers the callback on the path that used to return false", async () => {
  const at = javaSource.indexOf("startActivityForResult(params.createIntent()");
  assert.ok(at !== -1);
  const block = javaSource.slice(at, at + 400);
  assert.match(block, /cb\.onReceiveValue\(null\)/, "the catch must answer, or the input waits for ever");
});

await check("the bridge reads clipData when parseResult comes back empty on RESULT_OK", async () => {
  assert.match(javaSource, /getClipData\(\)/, "multi results live in clipData on every Android since 4.4");
  const at = javaSource.indexOf("getClipData()");
  const block = javaSource.slice(Math.max(0, at - 800), at + 400);
  assert.match(block, /RESULT_OK/, "and only a successful result is worth re-reading");
});

await check("a pick that died in transit is told to the page, not dropped", async () => {
  assert.match(javaSource, /__elskuPickEmpty/, "the bridge names the hook");
  assert.match(javaSource, /evaluateJavascript/, "and speaks it into the page");
});

await check("the bridge carries its version, so the web half knows when multi is safe", async () => {
  assert.match(javaSource, /ElskuBridge/, "the interface name the web gate reads");
  assert.match(javaSource, /filePickerVersion/, "and the capability it reports");
  assert.match(javaSource, /addJavascriptInterface/, "exposed synchronously, before any page script runs");
});

await check("the probe page reports the bridge, so the next screenshot closes the loop", async () => {
  assert.match(probeSource, /ElskuBridge/, "probe shows whether the APK carries the bridge");
  assert.match(probeSource, /data-probe-ua/, "and still shows the agent that named the APK in the first place");
});

// ── the locked-in rule: an APK change installs can hear about ───────────────
const configSource = readFileSync(new URL("../src/lib/appConfig.ts", import.meta.url), "utf8");
const gradleSource = readFileSync(new URL("../android-apk/app/build.gradle", import.meta.url), "utf8");
const dialogSource = readFileSync(new URL("../src/components/ApkUpdateDialog.tsx", import.meta.url), "utf8");

await check("the release carrying a bridge change is a version installs can hear about", async () => {
  // THE rule, locked in after a fixed bridge shipped under an unchanged
  // versionName and every installed copy stayed silent for it: the dialog gates
  // on running < published, so an unchanged version is an inaudible release.
  // Floor moves only forward, and only with an android-apk change.
  const offered = Number(/versionCode:\s*(\d+)/.exec(configSource)?.[1] || 0);
  const built = Number(/versionCode\s+(\d+)/.exec(gradleSource)?.[1] || 0);
  assert.equal(offered, built, "appConfig and build.gradle must move together");
  const bridgeVersion = Number(/public int filePickerVersion\(\)\s*\{\s*return (\d+);/.exec(javaSource)?.[1] || 0);
  assert.ok(bridgeVersion >= 2, "the bridge in this tree carries the fix");
  assert.ok(offered >= 7, `versionCode ${offered} would ship the v${bridgeVersion} bridge inaudibly — installs compare versions, and equal is silent`);
});

await check("the dialog gates on strictly-older, so equal can never mean up to date", async () => {
  assert.match(dialogSource, /running < Number\(u\.versionCode/, "strictly older: an equal version is the silence this rule exists to prevent");
  assert.ok(!/running <=/.test(dialogSource), "and never <=, which would hide an update from the build that needs it");
});

await check("Later is session-scoped: every new session brings the update back up", async () => {
  // "Always bring up the update in that apk" — a permanent dismiss would bury a
  // security fix under one impatient tap. sessionStorage dies with the session;
  // localStorage would not.
  assert.match(dialogSource, /sessionStorage\.setItem\("elsku\.apkUpdate\.later"/, "dismissal lasts a session, not for ever");
  assert.ok(!/localStorage/.test(dialogSource), "and no localStorage: the update must come back next session");
});

// ── the knowledge itself is pinned: it lives in the repo, not in chat memory ──
await check("the locked-in device knowledge lives in the repo, where the next round reads it", async () => {
  // "Please always know all this things so I don't waste my time." Knowledge
  // that lives only in a conversation gets relearned at the user's expense, one
  // round at a time. The doc is the memory; this check makes deleting it loud.
  const docPath = new URL("../docs/DEVICE-KNOWLEDGE.md", import.meta.url);
  assert.ok(
    existsSync(docPath),
    "docs/DEVICE-KNOWLEDGE.md is missing — the rounds that paid for every line of it would be relearned from scratch"
  );
  const doc = readFileSync(docPath, "utf8");
  for (const marker of [
    "onShowFileChooser",
    "imagePickShape",
    "ElskuBridge.filePickerVersion",
    "sessionStorage",
    "Bake APK availability canary",
  ]) {
    assert.ok(doc.includes(marker), `the doc must carry "${marker}" — a reported round paid for that fact`);
  }
  assert.match(doc, /do not retry/i, "and it must keep the dead ends, so nobody pays for them twice");
});

// ── the tray the APK builds: a payload this rich must not be rendered poor ──
//
// The server sends the sender's face and the post's photo on every push it can
// (src/lib/push-visuals.ts, proven on the wire in tests/push-delivery.mjs and
// tests/fcm-delivery.mjs). On a browser the service worker hands them to Chrome.
// On the APK, NOTHING renders them except ElskuMessagingService, and until this
// round it read the title and the body and discarded the rest — a stock Android
// info glyph, no face, no photo, no deep link, and an id from the clock so
// unrelated alerts could not replace one another. The phone that reports
// `shell=apk` in the pulse diary was getting the poorest push in the fleet.
// §28.4: pin the command that RUNS. The canary step is extracted from the
// workflow rather than grepped file-wide, so an explanatory comment cannot
// satisfy a pin that is about behaviour — and so this cannot pass on a step that
// has been renamed out of existence (the extraction asserts its own length).
const canaryStep =
  /- name: Bake APK availability canary[\s\S]*?run: \|\n([\s\S]*?)\n      - name: Set up Node/.exec(deploySource)?.[1] || "";

await check("a release that does not exist yet is an answer, not a dead deploy", async () => {
  assert.ok(canaryStep.length > 800, `extracted ${canaryStep.length} chars of the step that actually runs — a rename or a re-indent must not silently empty this`);
  // The first deploy after an APK version bump ALWAYS sees a 404: this job and
  // Build Android APK start from the same push, so the release cannot exist yet.
  assert.match(canaryStep, /\[ "\$HTTP" != "404" \]/, "404 must be excluded from the lookup-failure branch");
  assert.match(canaryStep, /if \[ "\$HTTP" = "404" \]; then/, "and have its own branch");
  const branch = canaryStep.split('if [ "$HTTP" = "404" ]; then')[1] || "";
  assert.match(branch, /available": false/, "which bakes the documented safe answer");
  assert.match(branch, /exit 0/, "and lets the deploy continue — a canary whose promise is 'any lookup problem bakes false' must never be the thing that stops the deploy");
  assert.match(branch, /::warning::release \$TAG does not exist yet/, "loudly, naming the tag it could not find");
  assert.match(branch, /GITHUB_STEP_SUMMARY/, "and leaving the forensic trail the step keeps for every other answer");
  // What must STAY a failure: a 5xx, a rate limit or a dead curl cannot be told
  // apart from "no release yet" by an honest reader, and baking false on those is
  // how the dialog went missing in the first place.
  assert.match(canaryStep, /::error::GitHub release lookup failed/, "a 5xx or a curl failure still refuses to bake a stale canary");
  assert.match(canaryStep, /--retry 4 --retry-delay 5 --retry-all-errors/, "and still retries before believing a transient failure");
});

await check("the renderer reads the four things the server actually sends, by the same names", async () => {
  // A cross-language contract with no compiler in common: rename a key on either
  // side and the picture silently stops arriving, on every phone, for ever.
  for (const key of ["icon", "image", "url", "tag"]) {
    assert.ok(serviceSource.includes(`data.get("${key}")`), `the APK must read data.get("${key}")`);
  }
  // The server half: createNotification resolves the visuals once and hands both
  // senders the same two keys, and fcm.ts puts them in the message's data map.
  assert.match(authSource, /\.\.\.\(visuals\.icon \? \{ icon: visuals\.icon \} : \{\}\)/, "createNotification must send the face as `icon`");
  assert.match(authSource, /\.\.\.\(visuals\.image \? \{ image: visuals\.image \} : \{\}\)/, "and the post's photo as `image`");
  assert.match(fcmSource, /data: \{ url: "\/", tag: "elsku-push", \.\.\.data \}/, "fcm.ts must pass that data map through to the device");
});

await check("the face is the LARGE icon, because the small icon is flattened to a silhouette", async () => {
  assert.match(serviceSource, /setLargeIcon\(face\)/, "the sender's face belongs in the large-icon slot");
  assert.ok(!/setSmallIcon\(face\)|setSmallIcon\(.*[Bb]itmap/.test(serviceSource),
    "and never the small one: the system reduces a small icon to a monochrome silhouette, so a photograph there is a grey blob — worse than the glyph it replaced");
  assert.match(serviceSource, /setSmallIcon\(smallIcon\(\)\)/, "the small icon stays a resource, read from the installed application info");
});

await check("the post's photo is the big picture, and it does not compete with the face", async () => {
  assert.match(serviceSource, /BigPictureStyle\(\)/, "a photo post expands into a big picture");
  assert.match(serviceSource, /bigPicture\(picture\)/, "carrying the fetched bitmap");
  assert.match(serviceSource, /bigLargeIcon\(\(Bitmap\) null\)/, "and dropping the large icon when expanded, so the photo is the picture");
  assert.match(serviceSource, /BigTextStyle\(\)\.bigText\(body\)/, "with the words-only style kept for a push that has no photo to offer");
});

await check("a push tap lands on the thing it was about, in both of the two cases", async () => {
  // Foreground: our builder runs, so the intent carries the deep link itself.
  assert.match(serviceSource, /Intent intent = new Intent\(this, MainActivity\.class\)/, "the tap intent is explicit — it can never be answered by a browser or a chooser");
  assert.match(serviceSource, /intent\.setData\(link\)/, "and carries the URL as intent data");
  assert.match(serviceSource, /MainActivity\.APP_URL \+ url/, "a server path is glued onto the origin the WebView itself loads");
  // Closed: FCM renders the notification and hands the tap over with the data
  // payload in the intent EXTRAS, which no data-URI handler ever sees.
  // The CALL, not the method's existence: a pin that matches the definition is
  // satisfied by a handler nothing ever calls, which is exactly the shape this
  // mutation test caught (removing the call from onCreate left the suite green).
  assert.match(javaSource, /!handlePushExtrasIntent\(getIntent\(\)\)\)/,
    "onCreate must route the launch intent through the push extras, or a tapped push while the app was closed still lands on the home feed");
  assert.match(javaSource, /handlePushExtrasIntent\(intent\);/, "and onNewIntent must do the same for a tap on an already-open app");
  assert.match(javaSource, /getStringExtra\("url"\)/, "by the same `url` key the server sends");
  assert.match(javaSource, /host\.equals\("elsku\.com"\)/, "and only ever for our own host");
});

await check("decoration is bounded, and a picture that cannot be had costs only the picture", async () => {
  // FCM gives a message handler a background thread, not unlimited time. Two
  // radio fetches with no ceiling is how a notification arrives after the moment
  // it was about has passed.
  assert.match(serviceSource, /DECORATION_BUDGET_MS = 6000L/, "the whole decoration has a hard budget");
  assert.match(serviceSource, /CONNECT_TIMEOUT_MS = 1500/, "so does the connect");
  assert.match(serviceSource, /READ_TIMEOUT_MS = 2500/, "and the read");
  assert.match(serviceSource, /MAX_IMAGE_BYTES = 6 \* 1024 \* 1024/, "and a payload bigger than a phone should decode is refused, not loaded");
  assert.match(serviceSource, /catch \(Throwable t\) \{[\s\S]*?return null;[\s\S]*?\}\s*finally/, "every fetch failure returns nothing rather than throwing");
  assert.ok(!/throw /.test(serviceSource.split("private static Bitmap fetchBitmap")[1] || ""), "the fetcher never throws into the message handler");
  assert.match(serviceSource, /A push that arrives plain is a push that arrived/, "and the reason is written down where the next reader finds it");
});

await check("the tray's replacement key is the server's per-event tag, not the clock", async () => {
  assert.match(serviceSource, /nm\.notify\(notifyTag\(tag\), notifyId\(tag\), builder\.build\(\)\)/, "both the tag and the id come from the event");
  assert.match(serviceSource, /return tag\.hashCode\(\);/, "so a second alert about the same event replaces the first");
  assert.ok(!/nm\.notify\(\(int\) \(System\.currentTimeMillis\(\) % 100000\), notification\)/.test(serviceSource),
    "and the old id-only notify is gone: it made every alert new, and collided by accident");
});

console.log(
  failed
    ? `\n${passed}/${passed + failed} apk-bridge checks passed\nAPK BRIDGE BROKEN`
    : `\n${passed}/${passed + failed} apk-bridge checks passed\nAPK BRIDGE VERIFIED`
);
process.exit(failed ? 1 : 0);
