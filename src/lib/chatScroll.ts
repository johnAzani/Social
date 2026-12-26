/**
 * Where a chat reader is, and what an arriving message is allowed to do about it.
 *
 * THE DEFECT THIS EXISTS TO PREVENT. The thread polls every 3.5 s. The follow
 * scroll used to fire on "the message count changed", so a reader who had
 * scrolled up into last Tuesday's history was dragged back to the bottom by
 * somebody else's message — mid-sentence, every few seconds, with no way to hold
 * your place. Two more places did the same thing unguarded: a ResizeObserver that
 * pinned to the bottom on any reflow (an image decoding, a chip wrapping) and the
 * mobile keyboard lock, which pinned on every viewport resize.
 *
 * WhatsApp's rule, which is the rule people actually expect: the thread follows
 * you while you are at the bottom, and leaves you alone while you are reading.
 * Arrivals you did not cause become a count on the jump pill, and the pill is the
 * only thing that moves you.
 *
 * ONE MEASUREMENT, FOUR CONSUMERS. `bottomGap` is measured in one place and the
 * follow decision, the reflow pin, the keyboard pin and the pill's visibility all
 * read the same threshold through `isNearBottom`, so they cannot disagree — a pill
 * that is showing is exactly a reader who will not be yanked.
 *
 * Pure on purpose: `react-dom/server` cannot lay anything out, so a component
 * test could only ever assert that the JSX exists. The policy lives here, where a
 * test can drive it, and `tests/chat-follow.mjs` pins the component's call site so
 * the policy cannot be quietly bypassed (§29: a decision nobody renders is not
 * delivered).
 */

/**
 * How far from the bottom still counts as "at the bottom". The pill used 240px
 * before this existed and the follow decision now shares it: two thresholds here
 * would eventually produce a reader who is simultaneously "away" (pill showing)
 * and "near" (being followed), which is the yank with extra steps.
 */
export const NEAR_BOTTOM_PX = 240;

/** Pixels between the reader's position and the newest message. */
export function bottomGap(el: { scrollHeight: number; scrollTop: number; clientHeight: number }): number {
  return Math.max(0, el.scrollHeight - el.scrollTop - el.clientHeight);
}

/**
 * Scroll position for a deliberate message landing inside the chat's own
 * viewport (the composer is a sibling below it, not part of this scroller).
 * Notification targets are centered when they fit, so the whole message stays
 * visible above the composer. First-unread landings retain their familiar top
 * offset; an unusually tall message is top-aligned because no scroll position
 * can fit it completely in the viewport.
 */
export function messageLandingScrollTop(input: {
  currentScrollTop: number;
  containerHeight: number;
  messageTop: number;
  messageHeight: number;
  alignment: "top" | "center";
}): number {
  const contentTop = Math.max(0, input.currentScrollTop + input.messageTop);
  const containerHeight = Math.max(0, input.containerHeight);
  const messageHeight = Math.max(0, input.messageHeight);
  if (input.alignment === "center" && messageHeight <= containerHeight) {
    return Math.max(0, contentTop - (containerHeight - messageHeight) / 2);
  }
  return Math.max(0, contentTop - 48);
}

export function isNearBottom(gap: number): boolean {
  return gap <= NEAR_BOTTOM_PX;
}

/** What an arriving message is allowed to do to a reader's position. */
export type FollowDecision = {
  /** Move the thread to the newest message. */
  follow: boolean;
  /** Arrivals to add to the jump pill's count (0 when the thread follows). */
  badge: number;
};

export type AddedMessage = {
  /** The reader sent it. */
  mine: boolean;
  /** A membership notice ("Ada joined"), not something anybody wrote. */
  system: boolean;
};

export type FollowInput = {
  /**
   * The reader's distance from the bottom, measured BEFORE these messages were
   * appended. This is the whole trick: measuring after the commit would include
   * the new content, so a reader who was parked at the bottom would look 300px
   * away and get badged for a message they were already waiting for.
   */
  gapBefore: number;
  added: AddedMessage[];
  /** The one-time landing for this conversation has already placed the reader. */
  landed: boolean;
  /**
   * This commit IS the landing. Following it would smooth-scroll over the
   * first-unread placement the landing just made — the entry scroll people hate.
   */
  isLandingCommit: boolean;
};

/**
 * Decide once, for one batch of arrivals. The order of the rules is the order of
 * their authority: a landing outranks everything, your own message outranks your
 * position, and your position outranks somebody else's message.
 */
export function decideFollow(input: FollowInput): FollowDecision {
  const nothing = { follow: false, badge: 0 };

  // The landing commit placed the reader deliberately (first unread, else the
  // bottom). Nothing arriving in that same commit may move them.
  if (!input.landed || input.isLandingCommit) return nothing;
  if (input.added.length === 0) return nothing;

  // You sent it: the thread goes to the bottom even from scrolled-up history,
  // because watching your own message land somewhere off-screen is worse than
  // losing your place — and you know exactly why you moved.
  if (input.added.some((m) => m.mine)) return { follow: true, badge: 0 };

  // You were already there: follow, which is what makes a live conversation feel
  // live instead of requiring a tap every few seconds.
  if (isNearBottom(input.gapBefore)) return { follow: true, badge: 0 };

  // You were reading. Stay exactly where you are and count what arrived, so the
  // pill can tell you what you missed. System notices are not counted: nobody
  // wrote them, and "3 new messages" that turns out to be two joins is a lie.
  const badge = input.added.filter((m) => !m.mine && !m.system).length;
  return { follow: false, badge };
}

/**
 * Whether a reflow may pin the thread to the bottom. Content growing while you
 * read used to pin unconditionally, which was the same yank from a different
 * direction — an image decoding three screens up dragged the reader down.
 *
 * Near the bottom it still pins: that is the case it was written for, the Android
 * keyboard opening and closing, where the newest message must stay in view.
 * Scrolled up it does nothing, and the browser's own scroll anchoring holds the
 * reader's place when content above them changes size.
 */
export function mayPinOnResize(gapBefore: number): boolean {
  return isNearBottom(gapBefore);
}
