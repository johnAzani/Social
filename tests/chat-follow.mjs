/**
 * Chat follow-scroll: where the reader is, and what an arrival may do about it.
 *
 * "Make sure this page is working as expected even better like big brands like
 * whatsapp."
 *
 * The thread polls every 3.5s. The follow scroll used to fire on "the message
 * count changed", so a reader who had scrolled up into last week's history was
 * dragged to the bottom by somebody else's message — mid-sentence, every few
 * seconds, with no way to hold your place. Two more sites did it unguarded: a
 * ResizeObserver that pinned on any reflow (an image decoding, a chip wrapping)
 * and the mobile keyboard lock.
 *
 * WhatsApp's rule is the one people expect: the thread follows you while you are
 * at the bottom, leaves you alone while you are reading, and turns what you
 * missed into a count on the pill — the pill being the only thing that moves you.
 *
 * The policy is pure (src/lib/chatScroll.ts) because react-dom/server cannot lay
 * out a scroller, so a rendered-component test could only ever prove JSX exists.
 * The second half of this suite pins the COMPONENT'S CALL SITES: a policy nobody
 * renders is not delivered (§29), and a pin on prose is not a pin (§28.6).
 *
 * Run: npm run test:chat-follow   (no server needed)
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";

register("./lib/tsx-loader.mjs", import.meta.url);

const { NEAR_BOTTOM_PX, bottomGap, decideFollow, isNearBottom, mayPinOnResize, messageLandingScrollTop } = await import("../src/lib/chatScroll.ts");

let passed = 0;
let failed = 0;
const check = (label, fn) => {
  try {
    fn();
    passed++;
    console.log(`  ok  ${label}`);
  } catch (err) {
    failed++;
    console.log(`  FAIL  ${label}`);
    console.log(`        ${String(err && err.message).split("\n").slice(0, 6).join("\n        ")}`);
  }
};

const theirs = (n = 1) => Array.from({ length: n }, () => ({ mine: false, system: false }));
const atBottom = { gapBefore: 0, landed: true, isLandingCommit: false };
const reading = { gapBefore: 4000, landed: true, isLandingCommit: false };

// ---------------------------------------------------------------- the policy

check("at the bottom, a peer's message is followed: a live conversation feels live", () => {
  const d = decideFollow({ ...atBottom, added: theirs() });
  assert.equal(d.follow, true, "no tap should be needed to see the message you are waiting for");
  assert.equal(d.badge, 0, "and nothing is badged, because nothing was missed");
});

check("scrolled up in history, a peer's message leaves the reader exactly where they are", () => {
  const d = decideFollow({ ...reading, added: theirs() });
  assert.equal(d.follow, false, "this is the yank: a reader mid-sentence in last week's history must not be dragged to the newest message by the 3.5s poll");
  assert.equal(d.badge, 1, "and what they missed becomes a count, not a surprise");
});

check("one poll landing three messages counts three, not one", () => {
  const d = decideFollow({ ...reading, added: theirs(3) });
  assert.deepEqual(d, { follow: false, badge: 3 }, "a poll is a batch: the pill owes the reader the real number, or 'tap to see 1' hides two more");
});

check("your own message takes you to the bottom even from scrolled-up history", () => {
  const d = decideFollow({ ...reading, added: [{ mine: true, system: false }] });
  assert.equal(d.follow, true, "watching your own send land off-screen is worse than losing your place — and you know exactly why you moved");
  assert.equal(d.badge, 0);
});

check("a batch that is yours and theirs still follows, and badges nothing", () => {
  const d = decideFollow({ ...reading, added: [{ mine: true, system: false }, ...theirs(2)] });
  assert.deepEqual(d, { follow: true, badge: 0 }, "one decision per batch: following already shows every message in it");
});

check("membership notices are not counted as messages nobody wrote", () => {
  const d = decideFollow({ ...reading, added: [{ mine: false, system: true }, { mine: false, system: true }] });
  assert.deepEqual(d, { follow: false, badge: 0 }, "'3 new' that turns out to be two joins is a lie; the reader is still not moved");
});

check("a mixed batch counts only what people wrote", () => {
  const d = decideFollow({ ...reading, added: [{ mine: false, system: true }, ...theirs(2)] });
  assert.equal(d.badge, 2);
  assert.equal(d.follow, false);
});

check("the landing commit moves nobody, even with messages in it", () => {
  const d = decideFollow({ gapBefore: 0, landed: true, isLandingCommit: true, added: theirs(2) });
  assert.deepEqual(d, { follow: false, badge: 0 }, "the landing placed the reader deliberately (first unread, else bottom); a follow on that same commit would smooth-scroll over it — the entry scroll people hate");
});

check("before the landing has happened, nothing is followed", () => {
  const d = decideFollow({ gapBefore: 0, landed: false, isLandingCommit: false, added: theirs(2) });
  assert.deepEqual(d, { follow: false, badge: 0 }, "a thread that has not been placed yet has no reader position to respect");
});

check("nothing added means nothing decided", () => {
  assert.deepEqual(decideFollow({ ...atBottom, added: [] }), { follow: false, badge: 0 });
  assert.deepEqual(decideFollow({ ...reading, added: [] }), { follow: false, badge: 0 }, "a poll that brings no message must not move a reading reader either");
});

check("the threshold is one number, and both sides of it are pinned", () => {
  assert.equal(NEAR_BOTTOM_PX, 240, "the pill used 240px before this existed; two thresholds would produce a reader who is simultaneously 'away' (pill showing) and 'near' (being followed) — the yank with extra steps");
  assert.equal(isNearBottom(NEAR_BOTTOM_PX), true, "at the threshold you are still there");
  assert.equal(isNearBottom(NEAR_BOTTOM_PX + 1), false, "one pixel past it you are reading");
  assert.deepEqual(decideFollow({ ...atBottom, gapBefore: NEAR_BOTTOM_PX, added: theirs() }), { follow: true, badge: 0 });
  assert.deepEqual(decideFollow({ ...atBottom, gapBefore: NEAR_BOTTOM_PX + 1, added: theirs() }), { follow: false, badge: 1 });
});

check("the gap is measured, and an over-scrolled thread reports zero rather than negative", () => {
  assert.equal(bottomGap({ scrollHeight: 2000, scrollTop: 1400, clientHeight: 600 }), 0);
  assert.equal(bottomGap({ scrollHeight: 2000, scrollTop: 400, clientHeight: 600 }), 1000, "scrollHeight - scrollTop - clientHeight: the distance to the newest message");
  assert.equal(bottomGap({ scrollHeight: 600, scrollTop: 0, clientHeight: 600 }), 0, "a thread shorter than the viewport is at the bottom, so it follows — badging a reader who can already see everything would be a pill that does nothing");
});

check("notification targets are fully visible in the scroll viewport above the composer", () => {
  const top = messageLandingScrollTop({
    currentScrollTop: 0,
    containerHeight: 600,
    messageTop: 800,
    messageHeight: 100,
    alignment: "center",
  });
  assert.equal(top, 550, "a short target is centered, leaving its whole 100px bubble inside the 600px viewport");
  assert.ok(800 - top >= 0 && 800 - top + 100 <= 600, "the composer cannot cover any part of a target that fits");
});

check("first-unread landings keep their top offset, and an oversized target starts at the top", () => {
  assert.equal(
    messageLandingScrollTop({ currentScrollTop: 0, containerHeight: 600, messageTop: 800, messageHeight: 100, alignment: "top" }),
    752,
    "ordinary unread opens keep the established 48px top offset"
  );
  assert.equal(
    messageLandingScrollTop({ currentScrollTop: 0, containerHeight: 600, messageTop: 800, messageHeight: 900, alignment: "center" }),
    752,
    "a bubble taller than the viewport cannot be fully shown, so it is top-aligned instead of centered into a clipped sliver"
  );
});

check("a reflow may pin only while the reader is at the bottom", () => {
  assert.equal(mayPinOnResize(0), true, "the case it was written for: the Android keyboard opening must keep the newest message in view");
  assert.equal(mayPinOnResize(NEAR_BOTTOM_PX), true);
  assert.equal(mayPinOnResize(4000), false, "an image decoding three screens above a reading reader resized the thread and used to drag them to the newest message");
});

// ------------------------------------------------- the component renders it

const chat = readFileSync("src/components/WhatsAppChat.tsx", "utf8");

check("the component applies the policy instead of re-deciding it inline", () => {
  assert.match(chat, /from "@\/lib\/chatScroll"/, "the policy is imported, not copied: two implementations drift, and the drift is always towards the yank");
  assert.match(chat, /const decision = decideFollow\(\{/, "and the follow effect asks the policy");
  assert.match(chat, /gapBefore: bottomGapRef\.current/, "with the reader's position measured BEFORE this commit appended to it — measuring after would count the new content and badge a reader who was parked at the bottom");
  assert.match(chat, /if \(decision\.follow\) \{\n\s*bottomRef\.current\?\.scrollIntoView\(\{ behavior: "smooth" \}\);/, "and only scrolls when the policy says so");
  assert.match(chat, /newArrivalsRef\.current \+= decision\.badge;/, "and counts what the policy counted");
});

check("no second threshold survives in the component", () => {
  assert.ok(!/scrollHeight - el\.scrollTop - el\.clientHeight > \d+/.test(chat), "the pill used to compute its own 240 inline; the threshold now lives in one file, so the pill and the follow decision cannot disagree");
  assert.match(chat, /const away = !isNearBottom\(gap\);/, "the pill asks the shared predicate");
  assert.match(chat, /const gap = bottomGap\(el\);\n\s*bottomGapRef\.current = gap;/, "and the one measurement is stored for the three consumers that cannot measure it themselves");
});

check("every pin-to-bottom site is guarded by the reader's position", () => {
  const ro = /const ro = new ResizeObserver\(\(\) => \{([\s\S]*?)\}\);/.exec(chat);
  assert.ok(ro, "the reflow observer is still there — it is what keeps the newest message in view when the keyboard opens");
  assert.match(ro[1], /if \(!mayPinOnResize\(bottomGapRef\.current\)\) return;/, "and it asks before moving anybody: unguarded, an image decoding above a reading reader dragged them to the bottom");
  const vv = /const onViewportChange = \(\) => \{([\s\S]*?)\n    \};/.exec(chat);
  assert.ok(vv, "the mobile keyboard lock is still there");
  assert.match(vv[1], /if \(!mayPinOnResize\(bottomGapRef\.current\)\) return;/, "and it asks too: a reader parked in history must survive the keyboard opening where they are");
  const unguarded = chat.split("\n").filter((l) => /el\.scrollTop = el\.scrollHeight/.test(l));
  assert.ok(unguarded.length >= 1, "scrollToBottom still pins — it is what the pill's tap and the landing use");
});

check("the first-unread landing records the reader's position synchronously", () => {
  const landing = /alignment: "top",\n\s*\}\);([\s\S]{0,500}?)return;/.exec(chat);
  assert.ok(landing, "the first-unread landing still uses its deliberate top alignment");
  assert.match(landing[1], /bottomGapRef\.current = bottomGap\(container\);/, "and says so at once: the scroll event lands a frame later, and a poll arriving in between would otherwise see a stale gap and move the reader");
});

check("a message notification centers its target, while ordinary chats keep first-unread or bottom landing", () => {
  assert.match(chat, /const target = messages\.find\(\(message\) => message\.id === activeNotificationTarget\.messageId\)/, "the tap target is not matched to the loaded message");
  assert.match(chat, /alignment: "center"/, "the exact bubble is not fitted in the viewport above the composer");
  assert.match(chat, /initialUnreadCount > 0/, "ordinary opens lost their first-unread landing");
  assert.match(chat, /if \(!isFreshNotificationOpen && initialScrollDoneFor\.current === activeConvId\) return;/, "ordinary polls can now re-land a reader unexpectedly");
  assert.match(chat, /notificationLandingDoneRef\.current = activeNotificationTarget\.requestId/, "repeated notification taps in the same chat cannot be handled separately");
});

check("the pill tells the reader what they missed, and the tap spends the count", () => {
  // The condition is pinned TO the element, not merely present somewhere in the
  // file: a badge guarded by `false` still contains every string a loose pin
  // looks for, and this check caught exactly that mutation escaping.
  assert.match(chat, /\{newArrivals > 0 && \(\s*<span\s*data-new-arrivals=\{newArrivals\}/,
    "the badge is rendered when — and only when — there is a count, and it carries that count in the DOM, so a test and a reader both see the number rather than an arrow that only says 'more down there'");
  assert.match(chat, /\{newArrivals > 99 \? "99\+" : newArrivals\}/, "and it is bounded: a weekend away must not stretch the pill across the thread");
  assert.match(chat, /Jump to \$\{newArrivals\} new \$\{newArrivals === 1 \? "message" : "messages"\}/, "named for a screen reader too, which gets the number the sighted reader gets");
  const tap = /onClick=\{\(\) => \{\n\s*scrollToBottom\(\);([\s\S]{0,900}?)\}\}\n\s*aria-label/.exec(chat);
  assert.ok(tap, "the pill's tap is still the reader's way back");
  assert.match(tap[1], /newArrivalsRef\.current = 0;/, "and the tap spends the count: the reader is now looking at those messages");
  assert.match(tap[1], /setShowJumpBottom\(false\);/, "and hides the pill it just used");
  const scrollHome = /if \(!away && newArrivalsRef\.current !== 0\) \{([\s\S]{0,200}?)\}/.exec(chat);
  assert.ok(scrollHome, "scrolling home by hand is the same statement");
  assert.match(scrollHome[1], /setNewArrivals\(0\)/, "so it clears the count too — silently keeping it would badge messages the reader has just read");
});

check("a badge forces the pill on screen, because arrivals are why it exists", () => {
  assert.match(chat, /if \(decision\.badge > 0\) \{[\s\S]{0,400}?if \(!jumpVisibleRef\.current\) \{\n\s*jumpVisibleRef\.current = true;\n\s*setShowJumpBottom\(true\);/, "a reader who scrolled up only a little is still 'near' for the pill but must be told what arrived: a count with no pill is a count nobody can spend");
});

check("opening a different conversation starts from a clean position", () => {
  // Anchored on the ref declared immediately above it: several effects in this
  // component are keyed to [activeConvId], and an unanchored search finds the
  // first one in the file, which is not this one.
  const reset = /const newArrivalsRef = useRef\(0\);\n\n  useEffect\(\(\) => \{([\s\S]{0,1400}?)\}, \[activeConvId\]\);/.exec(chat);
  assert.ok(reset, "the per-conversation reset is still keyed to the open conversation");
  assert.match(reset[1], /seenCountRef\.current = null;/, "the message diff is per conversation: a baseline carried over would read the new thread's whole history as arrivals");
  assert.match(reset[1], /bottomGapRef\.current = 0;/, "and so is the reader's position");
  assert.match(reset[1], /setNewArrivals\(0\);/, "the old thread's uncounted arrivals belong to somebody else's screen now");
});

check("the landing record is never cleared by an effect that runs after the landing", () => {
  // Found by the DOM half below, not by reading: on mount the landing (a layout
  // effect) placed the reader and recorded it, then this passive effect nullled
  // the record, so the FIRST POLL landed the chat a second time — scrolling the
  // reader to the bottom, or back to the first unread, 3.5s after they had
  // opened the chat and settled. The record already names the conversation it
  // landed, so clearing it never added anything and only ever cost a yank.
  assert.ok(!/initialScrollDoneFor\.current = null/.test(chat),
    "nothing nulls the landing record: it says WHICH conversation landed, which is already stale when another one is open");
  assert.match(chat, /if \(!isFreshNotificationOpen && initialScrollDoneFor\.current === activeConvId\) return;/,
    "ordinary entries remain keyed by conversation, while an explicit notification request can re-land its requested message");
});

check("the landing flag is consumed even when nothing arrived", () => {
  const effect = /useEffect\(\(\) => \{\n\s*\/\/ No open conversation([\s\S]{0,2500}?)const decision = decideFollow/.exec(chat);
  assert.ok(effect, "the follow effect is found");
  const consumeAt = effect[1].indexOf("if (isLandingCommit) skipFollowScrollRef.current = false;");
  const earlyReturnAt = effect[1].indexOf("if (addedCount <= 0) return;");
  assert.ok(consumeAt >= 0, "the flag is consumed in the effect");
  assert.ok(earlyReturnAt >= 0, "and the nothing-arrived early return is still there");
  assert.ok(consumeAt < earlyReturnAt, "consumed BEFORE the early return: the landing commit usually adds no messages, and a flag left set would swallow the first real arrival — no follow, no pill, a message nobody can see");
});

// =============================================================== the real DOM
// The policy is pure and pinned; this half proves the COMPONENT obeys it — that
// a reader parked in history is not moved by a poll, and that what they missed
// arrives as a number on the pill. jsdom does no layout, so the scroller's
// geometry is handed to it and every move the thread makes is recorded.
const { createDom } = await import("./lib/dom.mjs");
const dom = await createDom();
const React = dom.React;
const h = React.createElement;

// jsdom ships no scrollIntoView at all; recording it is what makes "the thread
// moved the reader" observable rather than assumed.
const intoViewCalls = [];
dom.window.Element.prototype.scrollIntoView = function stub() {
  intoViewCalls.push(this);
};

const { default: WhatsAppChat } = await import("../src/components/WhatsAppChat.tsx");

const NOW = Date.UTC(2026, 11, 8, 14, 0, 0);
const ME = { id: "u1", username: "amara_dev", display_name: "Amara", avatar_url: "", role: "user" };
const CONV = {
  id: "c1", peer_name: "Pastor BM", peer_username: "pastor_bm", peer_avatar: "", is_group: 0,
  last_message: "Remember the youth will be having their own say", last_message_at: NOW,
  unread_count: 0, title: "", participants: "", member_count: 2, message_count: 6, last_message_mime: "",
};
const msg = (id, sender_id, over = {}) => ({
  id, sender_id, content: `message ${id}`, created_at: NOW, media_url: "", media_mime: "",
  is_system: 0, is_deleted: 0, reactions: "", pinned_at: 0, ...over,
});
const THREAD = [msg("m1", "u2"), msg("m2", "u1"), msg("m3", "u2"), msg("m4", "u1"), msg("m5", "u2"), msg("m6", "u1")];

const chatProps = (messages, over = {}) => ({
  me: ME, dark: true, dataSaver: false, nowMs: NOW,
  conversations: [CONV], activeConvId: "c1", messages, messagesLoadedFor: "c1",
  notificationTarget: null,
  initialUnreadCount: 0, setActiveConvId: () => {}, setInitialUnreadCount: () => {},
  onReloadConversations: () => {}, onReloadMessages: () => {}, onRequireLogin: () => {},
  onTyping: () => {}, showToast: () => {},
  conversationsFailure: null, messagesFailure: null, conversationsLoading: false, messagesLoading: false,
  ...over,
});

let aPassed = 0;
let aFailed = 0;
const acheck = async (label, fn) => {
  try {
    await fn();
    aPassed++;
    console.log(`  ok  ${label}`);
  } catch (err) {
    aFailed++;
    console.log(`  FAIL  ${label}`);
    console.log(`        ${String(err && err.message).split("\n").slice(0, 8).join("\n        ")}`);
  }
};

dom.stubFetch(async () => ({ ok: true, body: {} }));

/**
 * Mount the thread and hand its scroller a phone-shaped geometry. `scrollTop` is
 * a stored value here because jsdom has no layout to keep it honest — which also
 * makes it a recorder: anything the component does to the reader's position is
 * visible as a change to this number or as a scrollIntoView call.
 */
const openThread = async (messages = THREAD) => {
  intoViewCalls.length = 0;
  const view = await dom.mount(h(WhatsAppChat, chatProps(messages)));
  const el = view.container.querySelector("[class*='overscroll-contain']");
  assert.ok(el, "the thread's scroller is in the DOM");
  let top = 0;
  Object.defineProperty(el, "scrollHeight", { value: 3000, configurable: true });
  Object.defineProperty(el, "clientHeight", { value: 600, configurable: true });
  Object.defineProperty(el, "scrollTop", {
    configurable: true,
    get: () => top,
    set: (v) => { top = v; },
  });
  const place = async (scrollTop) => {
    top = scrollTop;
    await dom.act(async () => {
      el.dispatchEvent(new dom.window.Event("scroll", { bubbles: true }));
    });
    await dom.flush();
  };
  return { view, el, place, gap: () => 3000 - top - 600, top: () => top };
};

await acheck("a warm notification tap waits for its around-load before falling back", async () => {
  const scrollHeightDescriptor = Object.getOwnPropertyDescriptor(dom.window.HTMLElement.prototype, "scrollHeight");
  Object.defineProperty(dom.window.HTMLElement.prototype, "scrollHeight", {
    configurable: true,
    get() {
      return this.classList?.contains("overscroll-contain")
        ? 3000
        : scrollHeightDescriptor?.get?.call(this) || 0;
    },
  });
  let view;
  try {
    const target = { conversationId: "c1", messageId: "older-than-window", requestId: 42, loadComplete: false };
    view = await dom.mount(h(WhatsAppChat, chatProps(THREAD, { notificationTarget: target })));
    const container = view.container.querySelector("[class*='overscroll-contain']");
    assert.ok(container, "the already-open chat retains its message viewport");
    assert.equal(container.scrollTop, 0, "the current cached window cannot trigger an early bottom landing");

    await view.render(h(WhatsAppChat, chatProps(THREAD, {
      notificationTarget: { ...target, loadComplete: true },
    })));
    assert.equal(container.scrollTop, 3000, "only after the around request completes may a missing/deleted target fall back to the latest landing");
  } finally {
    if (view) await view.unmount();
    if (scrollHeightDescriptor) Object.defineProperty(dom.window.HTMLElement.prototype, "scrollHeight", scrollHeightDescriptor);
    else delete dom.window.HTMLElement.prototype.scrollHeight;
  }
});

await acheck("an ordinary chat open still lands at the first of its unread messages", async () => {
  let selectedConvId = null;
  const conversations = [{ ...CONV, unread_count: 2 }];
  const view = await dom.mount(h(WhatsAppChat, chatProps([], {
    activeConvId: null,
    messagesLoadedFor: null,
    conversations,
    setActiveConvId: (id) => { selectedConvId = id; },
  })));
  const row = view.container.querySelector('[data-chat-row="c1"]');
  assert.ok(row, "the unread chat row is available");
  await dom.tap(row);
  assert.equal(selectedConvId, "c1", "tapping the ordinary row chooses its conversation");
  await view.render(h(WhatsAppChat, chatProps(THREAD, {
    activeConvId: selectedConvId,
    messagesLoadedFor: selectedConvId,
    conversations,
  })));
  const unreadLabel = [...view.container.querySelectorAll("span")].find((el) => el.textContent?.includes("2 unread messages"));
  const firstUnread = view.container.querySelector("#msg-m3");
  assert.ok(unreadLabel && firstUnread, "the two-message unread divider and first unread bubble are rendered");
  assert.ok(unreadLabel.compareDocumentPosition(firstUnread) & 4, "the divider precedes m3, the second-newest incoming message, not the bottom of the thread");
  await view.unmount();
});

await acheck("a reader parked in history is NOT moved by a poll that lands two messages", async () => {
  const t = await openThread();
  await t.place(400); // 3000 - 400 - 600 = 2000px above the newest message
  assert.equal(t.gap(), 2000);
  const next = [...THREAD, msg("m7", "u2"), msg("m8", "u2")];
  await t.view.render(h(WhatsAppChat, chatProps(next)));
  assert.equal(intoViewCalls.length, 0, "the thread followed the arrivals: this is the yank — every 3.5s poll dragging a reader out of the history they were reading");
  assert.equal(t.top(), 400, "and the reader's own position did not change either");
  await t.view.unmount();
});

await acheck("what that reader missed arrives as a number on the pill", async () => {
  const t = await openThread();
  await t.place(400);
  await t.view.render(h(WhatsAppChat, chatProps([...THREAD, msg("m7", "u2"), msg("m8", "u2")])));
  const badge = t.view.container.querySelector("[data-new-arrivals]");
  assert.ok(badge, "the pill carries a count, not just an arrow that says 'more down there'");
  assert.equal(badge.getAttribute("data-new-arrivals"), "2", "two messages arrived, so the reader is told two");
  assert.equal(badge.textContent.trim(), "2");
  const pill = t.view.container.querySelector("button[aria-label*='new messages']");
  assert.ok(pill, `and it is named for a screen reader too; got "${pill ? pill.getAttribute("aria-label") : t.view.container.querySelector("[class*='sticky bottom-24'] button")?.getAttribute("aria-label")}"`);
  await t.view.unmount();
});

await acheck("a third arrival adds to the count rather than replacing it", async () => {
  const t = await openThread();
  await t.place(400);
  await t.view.render(h(WhatsAppChat, chatProps([...THREAD, msg("m7", "u2"), msg("m8", "u2")])));
  await t.view.render(h(WhatsAppChat, chatProps([...THREAD, msg("m7", "u2"), msg("m8", "u2"), msg("m9", "u2")])));
  assert.equal(intoViewCalls.length, 0, "still not moved");
  assert.equal(t.view.container.querySelector("[data-new-arrivals]").getAttribute("data-new-arrivals"), "3");
  await t.view.unmount();
});

await acheck("the reader's own message takes the thread to the bottom, even from history", async () => {
  const t = await openThread();
  await t.place(400);
  await t.view.render(h(WhatsAppChat, chatProps([...THREAD, msg("m7", "u1")])));
  assert.equal(intoViewCalls.length, 1, "you sent it: watching your own message land off-screen is worse than losing your place");
  await t.view.unmount();
});

await acheck("a reader at the bottom is followed, which is what makes the thread feel live", async () => {
  const t = await openThread();
  await t.place(2400); // 3000 - 2400 - 600 = 0: parked at the newest message
  assert.equal(t.gap(), 0);
  await t.view.render(h(WhatsAppChat, chatProps([...THREAD, msg("m7", "u2")])));
  assert.equal(intoViewCalls.length, 1, "no tap should be needed to see the message you are waiting for");
  assert.ok(!t.view.container.querySelector("[data-new-arrivals]"), "and nothing is badged, because nothing was missed");
  await t.view.unmount();
});

await acheck("tapping the pill takes the reader home and spends the count", async () => {
  const t = await openThread();
  await t.place(400);
  await t.view.render(h(WhatsAppChat, chatProps([...THREAD, msg("m7", "u2"), msg("m8", "u2")])));
  const pill = t.view.container.querySelector("button[aria-label*='Jump to']");
  assert.ok(pill, "the pill is on screen");
  await dom.tap(pill);
  assert.equal(t.top(), 3000, "the tap scrolled the thread to the newest message");
  assert.ok(!t.view.container.querySelector("[data-new-arrivals]"), "and the count is spent: those messages are now in front of the reader");
  await t.view.unmount();
});

await acheck("scrolling home by hand clears the count without the pill", async () => {
  const t = await openThread();
  await t.place(400);
  await t.view.render(h(WhatsAppChat, chatProps([...THREAD, msg("m7", "u2"), msg("m8", "u2")])));
  assert.ok(t.view.container.querySelector("[data-new-arrivals]"), "the count is showing while the reader is up in history");
  await t.place(2400);
  assert.ok(!t.view.container.querySelector("[data-new-arrivals]"), "scrolling home is the reader saying they have caught up, so a count left showing would badge messages they have just read");
  assert.equal(intoViewCalls.length, 0, "and the thread never moved them to get there");
  await t.view.unmount();
});

await acheck("a membership notice is not counted as a message nobody wrote", async () => {
  const t = await openThread();
  await t.place(400);
  await t.view.render(h(WhatsAppChat, chatProps([...THREAD, msg("m7", "u2", { is_system: 1, content: "Bose joined" })])));
  assert.equal(intoViewCalls.length, 0, "the reader is still not moved");
  assert.ok(!t.view.container.querySelector("[data-new-arrivals]"), "'1 new' that turns out to be a join is a lie");
  await t.view.unmount();
});

await acheck("a poll that brings nothing does not re-land the chat on top of the reader", async () => {
  // The regression this pins is real and was live: the landing is a layout effect
  // and the per-conversation reset is a passive one, so on mount the chat landed
  // and then the record of landing was nullled. The NEXT commit — the first 3.5s
  // poll, bringing nothing at all — landed the chat a second time and scrolled the
  // reader to the bottom, three and a half seconds after they had opened the chat
  // and settled wherever they were reading.
  const t = await openThread();
  await t.place(400);
  // A fresh array with the same messages, because that is what a poll hands back:
  // the response is parsed into a new array every 3.5s whether or not anything
  // changed, and it is that new identity which re-ran the landing. Passing the
  // same array here would test nothing — this check passed under the mutation
  // until it was made faithful.
  await t.view.render(h(WhatsAppChat, chatProps([...THREAD])));
  assert.equal(intoViewCalls.length, 0, "nothing arrived, so nothing may move");
  assert.equal(t.top(), 400, "and the reader is still where they settled: a second landing is a yank with a respectable excuse");
  await t.view.unmount();
});

await acheck("messages landing in the SAME commit as the landing do not animate over it", async () => {
  // The entry scroll a phone reported: first paint showed the top of the thread
  // and then it scrolled. The landing moved before paint to fix that, and the
  // follow scroll must not fire on that same commit — but when the thread arrives
  // in one piece (a cache miss, a slow first load) the landing commit IS the
  // commit that adds every message, so "the count grew" and "we just landed" are
  // the same event. All of these are the peer's, so nothing else would follow.
  const PEER_THREAD = ["p1", "p2", "p3", "p4", "p5", "p6"].map((id) => msg(id, "u2"));
  const t = await openThread([]); // opens empty: nothing to land on yet
  await t.view.render(h(WhatsAppChat, chatProps(PEER_THREAD)));
  assert.equal(t.top(), 3000, "the thread still landed at the newest message, before paint");
  assert.equal(intoViewCalls.length, 0, "and nothing animated over that landing: a smooth scroll the reader watches is the complaint this whole mechanism exists to prevent");
  assert.ok(!t.view.container.querySelector("[data-new-arrivals]"), "nor badged six messages the reader was just shown");
  await t.view.unmount();
});

await acheck("a notification tap puts its exact message entirely inside the viewport", async () => {
  const targetId = "m3";
  const rectMethod = dom.window.Element.prototype.getBoundingClientRect;
  const clientHeightDescriptor = Object.getOwnPropertyDescriptor(dom.window.HTMLElement.prototype, "clientHeight");
  const scrollHeightDescriptor = Object.getOwnPropertyDescriptor(dom.window.HTMLElement.prototype, "scrollHeight");
  Object.defineProperty(dom.window.HTMLElement.prototype, "clientHeight", {
    configurable: true,
    get() {
      return this.classList?.contains("overscroll-contain")
        ? 600
        : clientHeightDescriptor?.get?.call(this) || 0;
    },
  });
  Object.defineProperty(dom.window.HTMLElement.prototype, "scrollHeight", {
    configurable: true,
    get() {
      return this.classList?.contains("overscroll-contain")
        ? 3000
        : scrollHeightDescriptor?.get?.call(this) || 0;
    },
  });
  dom.window.Element.prototype.getBoundingClientRect = function () {
    if (this.classList?.contains("overscroll-contain")) {
      return { x: 0, y: 100, top: 100, left: 0, right: 390, bottom: 700, width: 390, height: 600, toJSON: () => ({}) };
    }
    if (this.id === `msg-${targetId}`) {
      return { x: 0, y: 900, top: 900, left: 0, right: 390, bottom: 1000, width: 390, height: 100, toJSON: () => ({}) };
    }
    return rectMethod.call(this);
  };

  let view;
  try {
    view = await dom.mount(h(WhatsAppChat, chatProps(THREAD, {
      notificationTarget: { conversationId: "c1", messageId: targetId, requestId: 41 },
    })));
    const container = view.container.querySelector("[class*='overscroll-contain']");
    assert.ok(container, "the chat's independent message viewport is mounted");
    const topInViewport = 800 - container.scrollTop;
    assert.ok(topInViewport >= 0, "the target begins inside the scroll viewport");
    assert.ok(topInViewport + 100 <= container.clientHeight, "the entire target ends above the composer, not behind it");
    assert.equal(container.scrollTop, 550, "the target is centered within the available 600px viewport");
    assert.ok(view.container.querySelector(`#msg-${targetId} [class*='ring-2']`), "the focused notification message is briefly highlighted");
  } finally {
    if (view) await view.unmount();
    dom.window.Element.prototype.getBoundingClientRect = rectMethod;
    if (clientHeightDescriptor) Object.defineProperty(dom.window.HTMLElement.prototype, "clientHeight", clientHeightDescriptor);
    else delete dom.window.HTMLElement.prototype.clientHeight;
    if (scrollHeightDescriptor) Object.defineProperty(dom.window.HTMLElement.prototype, "scrollHeight", scrollHeightDescriptor);
    else delete dom.window.HTMLElement.prototype.scrollHeight;
  }
});

await acheck("opening the thread at all does not scroll a reader who has no unread", async () => {
  const t = await openThread();
  assert.equal(intoViewCalls.length, 0, "the landing placed the thread by scrollTop before paint — the smooth-scroll entry people hate is not what happens on open");
  await t.view.unmount();
});

passed += aPassed;
failed += aFailed;

console.log(
  failed
    ? `\n${passed}/${passed + failed} chat-follow checks passed\nCHAT FOLLOW BROKEN`
    : `\n${passed}/${passed + failed} chat-follow checks passed\nCHAT FOLLOW VERIFIED`
);
process.exit(failed ? 1 : 0);
