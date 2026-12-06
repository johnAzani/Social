/**
 * Single source of truth for the Android APK update offered inside the app.
 * Bump these values ONLY when shipping a new APK (versionCode/versionName in android-apk/app/build.gradle).
 * The matching `tag` release is published by .github/workflows/build-apk.yml on merge to main.
 * /api/app/config verifies the tagged APK asset is actually downloadable before
 * the update dialog is shown — so users can never be offered a stale build.
 */
export const APK_UPDATE = {
  versionCode: 3,
  versionName: "1.2.0",
  tag: "android-v1.2.0",
  downloadUrl: "https://github.com/johnAzani/Social/releases/download/android-v1.2.0/Kora-Android.apk",
  /** Below this versionCode the app must update; between this and latest, update is offered. */
  minSupportedVersionCode: 1,
  /** Shown inside the update dialog as "What's new". Keep honest and short. */
  notes: [
    "In-app update system — you'll always know when a fresh Kora APK is ready",
    "Android Push bridge reports your app version for accurate update checks",
  ],
} as const;

export type ApkUpdateConfig = typeof APK_UPDATE & { available: boolean };
