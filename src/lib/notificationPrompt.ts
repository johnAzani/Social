/**
 * Whether the in-app "turn on notifications?" prompt should be visible.
 *
 * This is a pure function on purpose: the prompt used to be a mandatory
 * full-screen wall whose visibility was decided inline in ElskuApp.tsx, and the
 * condition was subtly wrong — `permission` started as the string "default"
 * while the real browser permission was still unread. Every refresh then painted
 * the wall for a frame before an effect corrected it to "granted", which read to
 * users as a dialog that flashes and disappears.
 *
 * The rule now: an unknown permission (`null`) is *not* "not granted". Nothing is
 * shown until the permission has actually been read.
 */
export type NotificationPermissionState =
  | "default"
  | "denied"
  | "granted"
  // Browsers without the Notifications API at all.
  | "unsupported";

export interface NotificationPromptInputs {
  /** Is anybody signed in? Never prompt anonymous visitors. */
  hasUser: boolean;
  /** Has the first /api/auth/me round-trip settled? */
  meResolved: boolean;
  /** The browser permission that was actually read, or null if not read yet. */
  permission: NotificationPermissionState | null;
  /** Did this account already choose "maybe later"? Remembered across refreshes. */
  dismissed: boolean;
}

export function shouldShowNotificationPrompt({
  hasUser,
  meResolved,
  permission,
  dismissed,
}: NotificationPromptInputs): boolean {
  // An unread permission must never render: that is the flashing-dialog bug.
  if (permission === null) return false;
  if (!hasUser) return false;
  if (!meResolved) return false;
  if (dismissed) return false;
  if (permission === "unsupported") return false;
  return permission !== "granted";
}
