/**
 * Single source of truth for the Android APK update offered inside the app.
 * Bump these values ONLY when shipping a new APK (versionCode/versionName in android-apk/app/build.gradle).
 * The matching `tag` release is published by .github/workflows/build-apk.yml on merge to main.
 * /api/app/config verifies the tagged APK asset is actually downloadable before
 * the update dialog is shown — so users can never be offered a stale build.
 */
export const APK_UPDATE = {
  versionCode: 5,
  versionName: "1.3.1",
  tag: "android-v1.4.0",
  downloadUrl: "https://github.com/johnAzani/Social/releases/download/android-v1.4.0/Elsku-Android.apk",
  /** Below this versionCode the app must update; between this and latest, update is offered. */
  minSupportedVersionCode: 1,
  /** Shown inside the update dialog as "What's new". Keep honest and short. */
  notes: [
    "Fixes 'App not installed' update failures — builds are now signed with one permanent key",
    "Google sign-in now works with your phone's connected Gmail accounts",
    "Sign-in opens in a Chrome Custom Tab — same account chooser as Chrome",
  ],
} as const;

export type ApkUpdateConfig = typeof APK_UPDATE & { available: boolean };
