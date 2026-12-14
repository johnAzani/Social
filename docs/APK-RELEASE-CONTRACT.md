# APK release contract

The rules that keep the Android update path honest. Enforced in CI by
`tests/apk-release-contract.mjs` (`npm run test:apk-contract`, a step in
`pr-checks.yml`). Born from the 2026-12-14 incident: #231 shipped
versionCode 6 but left `APK_UPDATE.versionCode` at 5, so every installed
build compared `5 < 5`, was told it was up to date, and never saw the update
dialog — silently, for days.

## The version triple (must always agree)

1. `android-apk/app/build.gradle` — `versionCode` / `versionName` (what the
   APK actually carries).
2. `src/lib/appConfig.ts` — `APK_UPDATE.versionCode` / `versionName` (what
   the web compares the running APK against via the `AndroidPush` bridge).
3. `APK_UPDATE.tag` = `android-v<versionName>`, and `APK_UPDATE.downloadUrl`
   ends with `/releases/download/<tag>/<brand.apkArtifact>`.

**Shipping a new APK = bump 1 and 2 together**, in the same commit. The CI
guard fails the PR otherwise, with a message that says exactly this.

## Availability canary (never probe GitHub from the Worker)

`/api/app/config` reports `available` from `src/generated/app-update.json`,
**baked at deploy-build time** by `deploy-cloudflare.yml` (authenticated
Actions token on the runner). The Worker makes zero request-time calls to
GitHub: shared Cloudflare egress IPs are rate-limited/blocked on
api.github.com and the release blob CDN — two successive "reasonable"
request-time probes both died there and hid the dialog even when the asset
existed.

The race the old probe guarded against (web deploy landing minutes before
the APK publish) is closed by `deploy-cloudflare.yml` also triggering on
`workflow_run: Build Android APK (completed)` — the re-deploy after each
publish bakes `available: true`.

Failure mode is always safe: any lookup problem bakes `false`, and the
dialog stays hidden rather than offering a missing or stale APK.

## Dialog rules (ApkUpdateDialog)

Shown only when ALL hold: the `AndroidPush` bridge exists (we're in the
APK); the config says `available`; running `versionCode` < published; the
user hasn't tapped "Later" this session. APKs older than the bridge are
treated as versionCode 2.

## Artifact rename procedure (already done once, Kora→Elsku)

Rename in this order: workflow upload names + `brand.apkArtifact` + download
page + `APK_UPDATE.downloadUrl` in one commit; rename the live release
assets **in place via the API** (`PATCH /repos/…/releases/assets/{id}`)
before merge so no URL 404s in the window between merge and the next build.

## Launcher icon

No repo work per release: `build-apk.yml` copies `public/icons/icon-192.png`
into `mipmap-xxxhdpi/ic_launcher.png` at build time. Change the mark, and
the next APK build carries it.
