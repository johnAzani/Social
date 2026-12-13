/**
 * Presence, in one place: how fresh a `last_seen_at` has to be before somebody
 * counts as online.
 *
 * Elsku has no socket, so "online" is "their app talked to us recently" — the
 * conversations list bumps `last_seen_at` on every poll. Two minutes is the
 * window the chat header has always used for a direct chat's "online"; the
 * group header's online count and any future presence feature read the same
 * constant so the app never tells two people different things about the same
 * heartbeat.
 */
export const ONLINE_WINDOW_MS = 2 * 60 * 1000;

/**
 * How long a typing heartbeat keeps the indicator alive. Elsku has no socket: the
 * reader's open chat polls every 3.5s, so the ttl has to outlive one poll plus
 * jitter — and it is also the most the indicator can overstay after the last
 * keystroke. Six seconds clears both bars; the sender re-heartbeats every 2s
 * while the keystrokes (or the recording) keep coming.
 */
export const TYPING_TTL_MS = 6 * 1000;

export function isOnlineAt(lastSeenAt: number | null | undefined, now: number = Date.now()): boolean {
  const ts = Number(lastSeenAt || 0);
  if (!ts) return false;
  return now - ts < ONLINE_WINDOW_MS;
}
