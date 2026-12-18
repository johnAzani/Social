/**
 * Single source of truth for the Android APK update offered inside the app.
 * Bump these values ONLY when shipping a new APK (versionCode/versionName in android-apk/app/build.gradle).
 * The matching `tag` release is published by .github/workflows/build-apk.yml on merge to main.
 * /api/app/config verifies the tagged APK asset is actually downloadable before
 * the update dialog is shown — so users can never be offered a stale build.
 */
export const APK_UPDATE = {
  versionCode: 7,
  versionName: "1.5.0",
  tag: "android-v1.5.0",
  downloadUrl: "https://github.com/johnAzani/Social/releases/download/android-v1.5.0/Elsku-Android.apk",
  /** Below this versionCode the app must update; between this and latest, update is offered. */
  minSupportedVersionCode: 1,
  /** Shown inside the update dialog as "What's new". Keep honest and short. */
  notes: [
    "Photos upload inside the app again: the picker asks for one photo at a time, the shape that works on your phone",
    "The file ferry answers every path — a pick that dies in transit now says so instead of going silent",
    "Installs as an update — same account, same data, nothing to migrate",
  ],
} as const;

export type ApkUpdateConfig = typeof APK_UPDATE & { available: boolean };
