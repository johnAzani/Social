/**
 * The explicit ceiling for one piece of written content — a chat message, a
 * caption, a post, an edit of any of them.
 *
 * These routes used to `.slice(0, 2000)` the body silently: write three
 * thousand characters and the last third vanished with no warning, mid-thought,
 * mid-sentence. A limit is fine — readers scroll, bubbles clamp at six lines
 * with "See more" — but a limit that eats content quietly is not. Now the
 * server refuses an over-long body with a message that says how long it was
 * and how long it may be, and the composer counts down as you approach it.
 *
 * 4,000 characters is roughly a page of text: plenty for the longest story
 * anybody tells in a chat bubble, short enough that a paste of a whole
 * document gets split into messages instead of one wall.
 */
export const MAX_CONTENT_CHARS = 4000;

/** The refusal, worded the same everywhere so the client can echo it verbatim. */
export function tooLongError(len: number): string {
  return `That's ${len.toLocaleString()} characters — the limit is ${MAX_CONTENT_CHARS.toLocaleString()}. Split it or trim it.`;
}
