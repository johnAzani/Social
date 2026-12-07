/**
 * Single source of truth for the legal pages.
 *
 * The version string is what gets stored against a user's acceptance, so the
 * date on the page and the thing we have on record can never drift apart.
 * Bump `TERMS_VERSION` when the terms change materially: every account that
 * accepted an older version is asked once to accept the new one.
 */
export const TERMS_VERSION = "2026-12-07";
export const PRIVACY_VERSION = "2026-12-07";

/** Human-readable date shown at the top of both pages. */
export const LEGAL_UPDATED_LABEL = "7 December 2026";

/**
 * The current pair a signed-in account must have accepted. Kept as one value so
 * the API, the banner and the pages all compare the same thing.
 */
export function currentPolicyVersion(): string {
  return `terms:${TERMS_VERSION}+privacy:${PRIVACY_VERSION}`;
}

/** A user has accepted the current pair when the stored string matches exactly. */
export function policyAccepted(stored: string | null | undefined): boolean {
  return String(stored || "") === currentPolicyVersion();
}
