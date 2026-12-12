/**
 * Presence, in one place: how fresh a `last_seen_at` has to be before somebody
 * counts as online.
 *
 * Kora has no socket, so "online" is "their app talked to us recently" — the
 * conversations list bumps `last_seen_at` on every poll. Two minutes is the
 * window the chat header has always used for a direct chat's "online"; the
 * group header's online count and any future presence feature read the same
 * constant so the app never tells two people different things about the same
 * heartbeat.
 */
export const ONLINE_WINDOW_MS = 2 * 60 * 1000;

export function isOnlineAt(lastSeenAt: number | null | undefined, now: number = Date.now()): boolean {
  const ts = Number(lastSeenAt || 0);
  if (!ts) return false;
  return now - ts < ONLINE_WINDOW_MS;
}
