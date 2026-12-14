/**
 * The canonical brand identity — the single place the product name is defined.
 *
 * Until the Elsku rebrand the name "Kora" was hardcoded at ~600 call sites across
 * 112 files, which made the name impossible to change safely and impossible to
 * audit. This module exists so the *display* name has one source of truth.
 *
 * Deliberately NOT exported from here: the infrastructure identifiers listed in
 * `FROZEN_IDENTIFIERS` below. They still read "kora" on purpose. They are not
 * branding — they are external contracts, and renaming any one of them breaks
 * something a user can observe. See that constant for the exact failure mode of
 * each. Anything new that is user-visible should take `BRAND_NAME`; anything
 * that is a deploy, package, cookie or storage identifier should not.
 */

/** The product name as a user reads it: in the UI, in notifications, in legal copy. */
export const BRAND_NAME = "Elsku";

/** The canonical domain. Icelandic *elsku* — the affectionate address form, "dear". */
export const BRAND_DOMAIN = "elsku.com";

/** `BRAND_NAME`, lowercased, for slugs, tags and storage keys that are ours to own. */
export const BRAND_SLUG = BRAND_NAME.toLowerCase();

/**
 * The canonical public origin every crawler-facing URL is built from
 * (share cards, og:url, og:image, absolute links).
 *
 * Production sets `KORA_PUBLIC_HOST` (bare host, no scheme) on the Worker;
 * the brand domain is the default everywhere else, so a missing env var can
 * never silently resurrect a legacy origin in scraped metadata again.
 */
export const PUBLIC_ORIGIN = `https://${(process.env.KORA_PUBLIC_HOST || BRAND_DOMAIN).replace(/\/+$/, "")}`;

/**
 * Identifiers that intentionally keep the pre-rebrand "kora" spelling.
 *
 * Each entry is a contract with something outside this repository — a store
 * listing, a cloud resource, a deployed secret, a cookie already sitting in a
 * user's browser. Changing the string here does not change the thing it points
 * at; it just breaks the pointer. The values are the real identifiers, so this
 * doubles as documentation and as a greppable guard: if one of these ever stops
 * matching the codebase, a rename has gone too far.
 */
export const FROZEN_IDENTIFIERS = {
  /** Android `applicationId` + Gradle `namespace` + Firebase `package_name`. A new id is a new app on the Play Store; existing installs could never update to it. */
  androidPackage: "social.kora.app",
  /** Firebase `project_id` and `storage_bucket`. The whole push-notification backend hangs off it. */
  firebaseProject: "kora-69440",
  /** APK signing-key alias (`KORA_KEY_ALIAS`, default `kora`). A different alias means a different signing key, and Android refuses to update across keys. */
  signingKeyAlias: "kora",
  /** Published release artifact behind the in-app download button. Renamed to the Elsku name alongside the App Links release (1.4.0); the release assets were renamed in place so the button never 404s. */
  apkArtifact: "Elsku-Android.apk",
  /** Cloudflare Worker name (`wrangler.jsonc`), Render service name (`render.yaml`) and the live `*.workers.dev` hostname. Renaming creates a second Worker and orphans the deployed one. */
  workerName: "kora-social",
  /** Cloudflare D1 database name. This is the production database. */
  d1Database: "kora-db",
  /** Cloudflare R2 bucket holding every uploaded image, video and voice note. */
  r2Bucket: "kora-media",
  /** Local SQLite filename (`KORA_DB_PATH`, default `./data/kora.db`). */
  sqliteFile: "kora.db",
  /** Session cookie name. Renaming it signs every existing user out at once, and it is asserted literally across the test suite. */
  sessionCookie: "kora_session",
  /**
   * Deployment environment variables — `KORA_SEED_DEMO`, `KORA_DB_PATH`,
   * `KORA_BASE_URL`, `KORA_UPLOAD_DIR`, `KORA_PUBLIC_HOST`,
   * `KORA_MIGRATION_NGN_PER_USD`, `KORA_GUARD_IMPL`, `KORA_CLICK_ID__`,
   * `KORA_KEY_ALIAS`, plus the test harness's `KORA_BASE` / `KORA_ROOT` /
   * `KORA_EXTERNAL_SERVER`. These are set in CI, in `render.yaml` and in the
   * live Cloudflare environment; the code can be renamed but the deployed
   * values cannot, so the prefix is frozen until every environment is migrated
   * in the same change.
   */
  envPrefix: "KORA_",
} as const;
