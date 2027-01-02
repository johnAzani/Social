/**
 * Chat list row suite: the stamp, its unread colour, and the avatar.
 *
 * The row a reader scans is three glances wide — who, what, when — and the "when"
 * used to be a raw clock time on every row, in the same muted grey whether the
 * chat was waiting on a reply or not. The row now stamps today as a clock time,
 * yesterday as "Yesterday", the rest of the week as a weekday and anything older
 * as a date; an unread row stamps in the same green as its badge; and a peer with
 * a photo gets their photo instead of an initials disc.
 *
 * Rendered with react-dom/server against the real WhatsAppChat (only `fetch` and
 * `navigator` are stubbed elsewhere; this component needs neither), following
 * tests/load-states.mjs.
 *
 * Run: npm run test:chat-list
 */
import assert from "node:assert/strict";
import { register } from "node:module";

register("./lib/tsx-loader.mjs", import.meta.url);

const React = (await import("react")).default;
const { renderToStaticMarkup } = await import("react-dom/server");
const h = React.createElement;

const chatMod = await import("../src/components/WhatsAppChat.tsx");
const WhatsAppChat = chatMod.default;
const { fmtListStamp, fmtDuration, formatTyping } = chatMod;

let passed = 0;
let failed = 0;
function check(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  ok    ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`  FAIL  ${name}`);
    console.log(`        ${err.message}`);
  }
}
function say(title) {
  console.log(`\n${title}`);
}

const DAY = 86400000;
// A fixed "now" so the day boundaries below are statements, not weather.
const NOW = new Date(2026, 11, 12, 13, 50, 0).getTime();
const dayStart = (t) => {
  const d = new Date(t);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};

say("fmtListStamp: the row answers 'when?' the way a reader glances");

check("today stamps as a clock time", () => {
  const stamp = fmtListStamp(NOW - 2 * 3600000, NOW);
  assert.match(stamp, /\d{1,2}:\d{2}/, `not a clock time: ${stamp}`);
  assert.notEqual(stamp, "Yesterday");
});

check("yesterday stamps as 'Yesterday'", () => {
  assert.equal(fmtListStamp(NOW - DAY, NOW), "Yesterday");
});

check("the boundary is the calendar day, not a rolling 24 hours", () => {
  // 23:59 last night, read at 00:01: two minutes apart, different days.
  const start = dayStart(NOW);
  assert.equal(fmtListStamp(start - 60000, start + 60000), "Yesterday");
  // And 22 hours apart inside one calendar day is still a clock time: the stamp
  // measures days, not elapsed hours.
  const morning = start + 3600000;
  const late = start + 23 * 3600000;
  assert.match(fmtListStamp(morning, late), /\d{1,2}:\d{2}/);
});

check("earlier this week stamps as the weekday", () => {
  const ts = NOW - 3 * DAY;
  const stamp = fmtListStamp(ts, NOW);
  assert.equal(stamp, new Date(ts).toLocaleDateString([], { weekday: "long" }));
  assert.notEqual(stamp, "Yesterday");
  assert.match(stamp, /^[A-Za-z]/, "a weekday name starts with a letter");
});

check("older than this week stamps as a date", () => {
  const ts = NOW - 30 * DAY;
  const stamp = fmtListStamp(ts, NOW);
  assert.match(stamp, /^\d/, "a date stamp starts with a digit");
  assert.ok(stamp.includes(String(new Date(ts).getFullYear())), `missing year: ${stamp}`);
});

check("a skewed-future timestamp stamps as today, not as minus-one day", () => {
  const stamp = fmtListStamp(NOW + 2 * 3600000, NOW);
  assert.match(stamp, /\d{1,2}:\d{2}/, `clock skew must not produce '${stamp}'`);
});

say("the rendered row: one glance for who, what, when — and whether it is waiting");

const ME = { id: "u1", username: "amara_dev", display_name: "Amara", avatar_url: "", role: "user" };
const conv = (over = {}) => ({
  id: "c1",
  peer_name: "Sis Sarah",
  peer_username: "sis_sarah",
  peer_avatar: "",
  is_group: 0,
  last_message: "Remember the youth will be having their own say",
  last_message_at: NOW - DAY,
  unread_count: 4,
  title: "",
  participants: "",
  member_count: 2,
  message_count: 12,
  last_message_mime: "",
  ...over,
});
const MSG = {
  id: "m1",
  sender_id: "u2",
  content: "Hello from Tunde",
  created_at: NOW,
  media_url: "",
  media_mime: "",
  is_system: 0,
  is_deleted: 0,
  reactions: "",
  pinned_at: 0,
};
const BASE = {
  me: ME,
  dark: true,
  dataSaver: false,
  nowMs: NOW,
  activeConvId: "c1",
  setActiveConvId: () => {},
  messages: [MSG],
  messagesLoadedFor: "c1",
  onReloadConversations: () => {},
  onReloadMessages: () => {},
  onRequireLogin: () => {},
  showToast: () => {},
  conversationsFailure: null,
  messagesFailure: null,
  conversationsLoading: false,
  messagesLoading: false,
};
const paintRow = (convOver = {}) => renderToStaticMarkup(h(WhatsAppChat, { ...BASE, conversations: [conv(convOver)] }));

/**
 * Just the list row's own markup. The pinned conversation's header renders the
 * peer's photo too, so an unscoped `html.includes(...)` would pass on a row that
 * ignores the photo entirely — which is exactly the bug being fixed.
 */
function rowSlice(html) {
  const start = html.indexOf("w-full flex items-center gap-3 p-3 text-left transition");
  assert.ok(start > -1, "the row button is missing from the list");
  const end = html.indexOf("</button>", start);
  assert.ok(end > start, "the row button never closes");
  return html.slice(start, end);
}

check("an unread row from yesterday stamps 'Yesterday' in the badge green", () => {
  const row = rowSlice(paintRow());
  assert.ok(row.includes(">Yesterday<"), "no day-aware stamp on the row");
  assert.ok(
    row.includes("text-emerald-500 font-bold\">Yesterday<"),
    "an unread row's stamp is not in the green that means 'waiting on you'"
  );
  assert.ok(row.includes(">4<"), "the unread badge is missing");
});

check("a read row keeps the muted stamp colour", () => {
  const row = rowSlice(paintRow({ unread_count: 0 }));
  assert.ok(row.includes(">Yesterday<"), "the stamp itself must survive being read");
  assert.ok(
    !row.includes("font-bold\">Yesterday<"),
    "a read row stamps in green, which would claim an unanswered chat"
  );
  assert.ok(!row.includes(">4<"), "a read row must not carry a badge");
});

check("a read row shows the latest sent text and its message time", () => {
  const sentAt = NOW - 15 * 60_000;
  const row = rowSlice(paintRow({
    last_message: "Yes it is up now",
    last_message_at: sentAt,
    unread_count: 0,
    last_message_mine: 1,
    last_message_read: 1,
  }));
  assert.ok(row.includes("Yes it is up now"), "the previous message is still shown as the preview");
  assert.ok(row.includes(fmtListStamp(sentAt, NOW)), "the row timestamp is not from the latest message");
  assert.ok(row.includes('data-receipt="read"'), "the latest outgoing message's read tick is missing");
});

check("a peer with a photo gets their photo; without one, the initials disc", () => {
  const withPhoto = rowSlice(paintRow({ peer_avatar: "https://example.invalid/sis.jpg" }));
  assert.ok(withPhoto.includes("https://example.invalid/sis.jpg"), "the peer's photo is not on the row");
  assert.ok(withPhoto.includes("object-cover"), "the photo is not fitted to the circle");
  const without = rowSlice(paintRow());
  assert.ok(!without.includes("<img"), "no photo, so the row must not render an img");
  assert.ok(without.includes(">SI<"), "the initials fallback is missing");
});

check("the preview stays one line, ellipsised, whatever its length", () => {
  const html = paintRow({ last_message: "Remember the youth will be having their own say at the summit next month" });
  const outer = html.match(/<span class="text-xs truncate flex items-center gap-1 min-w-0 [^"]*">/);
  assert.ok(outer, "the preview line lost its single-line flex row");
  const inner = html.match(/<span class="truncate">Remember the youth[^<]*<\/span>/);
  assert.ok(inner, "the preview text lost its own truncating span");
});

say("fmtDuration: the length beside the label");

check("no duration, no parentheses", () => {
  assert.equal(fmtDuration(null), "");
  assert.equal(fmtDuration(undefined), "");
  assert.equal(fmtDuration(0), "");
});

check("seconds, minutes and hours format the way the list shows them", () => {
  assert.equal(fmtDuration(1000), "0:01");
  assert.equal(fmtDuration(65000), "1:05");
  assert.equal(fmtDuration(600000), "10:00");
  assert.equal(fmtDuration(3661000), "1:01:01");
});

say("Receipts: two truths, never a third the server cannot keep");

check("my message, read by the other side: blue double tick", () => {
  const row = rowSlice(paintRow({ unread_count: 0, last_message_mine: 1, last_message_read: 1 }));
  assert.ok(row.includes('data-receipt="read"'), "no read receipt on a read message of mine");
  assert.ok(row.includes("text-sky-400"), "the read receipt is not the blue that means read");
});

check("my message, not yet read: a single muted tick, not a double", () => {
  const row = rowSlice(paintRow({ unread_count: 0, last_message_mine: 1, last_message_read: 0 }));
  assert.ok(row.includes('data-receipt="sent"'), "no sent tick on my unread message");
  assert.ok(!row.includes('data-receipt="read"'), "an unread message must not wear the read tick");
  assert.ok(!row.includes("text-sky-400"), "nothing on an unread row is blue");
});

check("their message: no tick at all — receipts describe my outgoing mail", () => {
  const row = rowSlice(paintRow());
  assert.ok(!row.includes("data-receipt"), "a message I did not send must not carry my receipts");
});

check("my message, their app seen since I sent: the pane's grey double, in the list too", () => {
  const row = rowSlice(paintRow({ unread_count: 0, last_message_mine: 1, last_message_read: 0, last_message_delivered: 1 }));
  assert.ok(row.includes('data-receipt="delivered"'), "no delivered tick where the pane shows one");
  assert.ok(!row.includes("text-sky-400"), "delivered is not read: no blue");
});

check("one message, one truth: the list and the pane order their ticks alike", () => {
  // read outranks delivered outranks sent, in both places, so a row and its bubble
  // can never show different histories of the same message.
  const read = rowSlice(paintRow({ last_message_mine: 1, last_message_read: 1, last_message_delivered: 1 }));
  assert.ok(read.includes('data-receipt="read"'), "read must win over delivered");
  assert.ok(!read.includes('data-receipt="delivered"'), "a read message is not also delivered");
});

say("Media rows: named and timed in the list");

check("a voice note says how long it is before the chat opens", () => {
  const row = rowSlice(paintRow({ last_message: "", last_message_mime: "audio/ogg", last_message_duration_ms: 1000 }));
  assert.ok(row.includes("Voice message (0:01)"), "no timed voice-message label");
  // The label alone is not the feature: without a receipt on the row, the only
  // sky-blue thing in it is the mic.
  assert.ok(row.includes("text-sky-400"), "the voice row carries no mic icon");
});

check("media without a duration is named, not parenthesised", () => {
  const video = rowSlice(paintRow({ last_message: "", last_message_mime: "video/mp4", last_message_duration_ms: null }));
  assert.ok(video.includes("Video"), "no video label");
  assert.ok(!video.includes("()"), "an empty duration must not leave empty parentheses");
  const photo = rowSlice(paintRow({ last_message: "", last_message_mime: "image/jpeg", last_message_duration_ms: null }));
  assert.ok(photo.includes("Photo"), "no photo label");
});

say("The status ring: something new to see");

check("an unviewed live status rings the peer's face; nothing else does", () => {
  const ringed = rowSlice(paintRow({ peer_status_unviewed: 1 }));
  assert.ok(ringed.includes('data-status-ring="unviewed"'), "no ring for an unviewed status");
  const plain = rowSlice(paintRow({ peer_status_unviewed: 0 }));
  assert.ok(!plain.includes("data-status-ring"), "a read or absent status must not ring the face");
});

say("Group header: how many of us are here");

const GROUP_CONV = {
  id: "g1",
  peer_name: "Legos life",
  peer_username: "",
  peer_avatar: "",
  is_group: 1,
  title: "Legos life",
  last_message: "Hi",
  last_message_at: NOW - DAY,
  unread_count: 0,
  member_count: 2,
  participants: "",
  message_count: 3,
  last_message_mime: "",
};
const paintGroup = (over = {}) =>
  renderToStaticMarkup(
    h(WhatsAppChat, { ...BASE, conversations: [GROUP_CONV], activeConvId: "g1", messagesLoadedFor: "g1", ...over })
  );

check("the header counts members and online in one breath", () => {
  const html = paintGroup({ membersOnline: 1 });
  assert.ok(
    html.includes("text-emerald-400 font-semibold\">2 members · 1 online<"),
    "the online count is missing, muted, or away from the member count"
  );
});

check("nobody else online says exactly that — 'only you online', in green", () => {
  const html = paintGroup({ membersOnline: 0 });
  assert.ok(
    html.includes("text-emerald-400 font-semibold\">2 members · only you online<"),
    "zero OTHERS online must read as 'only you online', never a phantom count"
  );
});

check("until the poll reports, the header invents no number", () => {
  const html = paintGroup({});
  assert.ok(html.includes(">2 members<"), "the member count must stand alone before the first poll");
  assert.ok(!html.includes("members ·"), "no half-written subtitle");
});

say("Typing: the other side, mid-sentence");

// peerTyping is a component prop, not a conversation field, so these paint with
// prop-level overrides — paintRow()/paintGroup() merge theirs into the row.
const paintTyped = (over = {}) =>
  renderToStaticMarkup(h(WhatsAppChat, { ...BASE, conversations: [conv()], ...over }));
const paintTypedGroup = (over = {}) =>
  renderToStaticMarkup(
    h(WhatsAppChat, { ...BASE, conversations: [GROUP_CONV], activeConvId: "g1", messagesLoadedFor: "g1", ...over })
  );

check("a direct chat header shows typing… in the online green", () => {
  const html = paintTyped({ peerTyping: [{ name: "Sis Sarah", mode: "text" }] });
  assert.ok(
    html.includes("text-emerald-400 font-semibold\">typing…<"),
    "the typing line is missing or not in the colour that means live"
  );
});

check("a group header says who, and recording says what", () => {
  const typing = paintTypedGroup({ peerTyping: [{ name: "Boss Ebux", mode: "text" }] });
  assert.ok(typing.includes(">Boss Ebux is typing…<"), "the group typing line is wrong");
  const rec = paintTypedGroup({ peerTyping: [{ name: "Boss Ebux", mode: "recording" }] });
  assert.ok(rec.includes(">Boss Ebux is recording audio…<"), "the recording line is wrong");
});

check("typing outranks the headcount, and silence leaves everything as it was", () => {
  const typing = paintTypedGroup({ membersOnline: 2, peerTyping: [{ name: "Boss Ebux", mode: "text" }] });
  assert.ok(!typing.includes("members ·"), "the headcount must yield to the typing line");
  const quiet = paintTypedGroup({ membersOnline: 2 });
  assert.ok(quiet.includes("2 members · 2 online"), "with no heartbeat the headcount stands");
});

say("Wiring: the list fields are computed where the data lives (source assertions)");

const { readFileSync: readRoute } = await import("node:fs");
const ROUTE = readRoute(new URL("../src/app/api/conversations/route.ts", import.meta.url), "utf8");
const MSGS_ROUTE = readRoute(new URL("../src/app/api/conversations/[id]/messages/route.ts", import.meta.url), "utf8");
const DB_SRC = readRoute(new URL("../src/lib/db.ts", import.meta.url), "utf8");
// The row enrichment (receipts, ring, presence, group branch) moved out of the
// list route into src/lib/conversationRows.ts so a counting querier could prove
// its round trips constant in N — the pins below moved with it, because a pin
// that keeps reading the old address proves nothing (§28.6).
const ROWS_LIB = readRoute(new URL("../src/lib/conversationRows.ts", import.meta.url), "utf8");
const WHATSAPP = readRoute(new URL("../src/components/WhatsAppChat.tsx", import.meta.url), "utf8");
const ELSKU = readRoute(new URL("../src/components/ElskuApp.tsx", import.meta.url), "utf8");
const PRESENCE = readRoute(new URL("../src/lib/presence.ts", import.meta.url), "utf8");
const TYPING_ROUTE = readRoute(new URL("../src/app/api/conversations/[id]/typing/route.ts", import.meta.url), "utf8");

check("the conversations query reports whose message heads the row", () => {
  assert.match(ROUTE, /as last_message_sender/, "the row's sender is not selected");
  assert.match(ROUTE, /COALESCE\(lm\.is_system, 0\) = 1 THEN NULL/, "system rows must not wear anybody's receipts");
  assert.match(
    ROUTE,
    /ORDER BY m2\.created_at DESC, m2\.rowid DESC LIMIT 1/,
    "same-millisecond sends need an insertion-order tie break or the wrong text and timestamp can head the row"
  );
});

check("a successful send forces a fresh row, and an older poll cannot roll it back", () => {
  assert.match(
    WHATSAPP,
    /onReloadConversations\(\{\s*force:\s*true\s*\}\)/,
    "the send path must bypass the in-flight guard"
  );
  assert.match(ELSKU, /const reqId = \+\+convsReqIdRef\.current;/, "each list request needs an ordering token");
  assert.match(
    ELSKU,
    /if \(reqId === convsReqIdRef\.current\) \{\s*const fresh = data\.conversations/,
    "a stale loader response must not write the list or cache"
  );
  const backgroundPoll = ELSKU.slice(
    ELSKU.indexOf("// Gentle 30s poll for new Activity & Chat phone notifications"),
    ELSKU.indexOf("const loadSearch = useCallback")
  );
  assert.ok(backgroundPoll.length > 0, "the background conversation poll is found");
  assert.match(backgroundPoll, /const reqId = \+\+convsReqIdRef\.current;/, "the notification poll shares the list generation");
  assert.match(
    backgroundPoll,
    /if \(reqId === convsReqIdRef\.current\) \{\s*const convsJson =/,
    "a late notification poll must not repaint the row with an older preview"
  );
});

check("live conversation previews bypass framework and browser HTTP caches", () => {
  assert.match(ROUTE, /export const dynamic = "force-dynamic"/, "the route must not be statically generated");
  assert.match(ROUTE, /"Cache-Control": "private, no-store"/, "personalized rows must not be stored by HTTP caches");
  const elskuLines = ELSKU.split("\n");
  const listReadIdx = elskuLines.map((line, i) => (line.includes('fetchWithTimeout("/api/conversations"') ? i : -1)).filter((i) => i >= 0);
  assert.equal(listReadIdx.length, 2, "both the list loader and notification poll read the live endpoint");
  // The init object may span lines (the conditional-poll If-None-Match header
  // joined it), so the bypass is asserted within the call's opening lines.
  assert.ok(
    listReadIdx.every((i) => elskuLines.slice(i, i + 4).join("\n").includes('cache: "no-store"')),
    "each browser read must bypass its HTTP cache"
  );
});

check("per-user conversation settings are stored on membership rows, not shared chats", () => {
  for (const column of ["is_pinned", "is_muted", "is_archived", "is_favorite", "is_hidden"]) {
    assert.match(DB_SRC, new RegExp(`ALTER TABLE conversation_members ADD COLUMN ${column} INTEGER NOT NULL DEFAULT 0`), `${column} is not additive per-member state`);
    assert.match(ROUTE, new RegExp(`cm_me\\.${column}`), `${column} is not returned to the current list reader`);
  }
  assert.match(ROUTE, /export async function PATCH\(req: Request\)/, "the bulk action endpoint is missing");
  assert.match(ROUTE, /WHERE user_id = \? AND conversation_id IN/, "a control update could cross member boundaries");
  assert.match(ROUTE, /WHERE COALESCE\(cm_me\.is_hidden, 0\) = 0/, "delete-for-me does not hide just this member's row");
  assert.match(ROUTE, /ORDER BY COALESCE\(cm_me\.is_pinned, 0\) DESC, c\.updated_at DESC/, "pinned chats do not lead the list");
});

check("message notifications deep-link to their exact message and load an authorized context window", () => {
  assert.match(ELSKU, /params\.get\("message"\)/, "the route drops the notification's message id");
  assert.match(ELSKU, /activeNotificationMessageId \? \{ around: activeNotificationMessageId \} : undefined/, "the active chat never asks for a message-centered window");
  assert.match(ELSKU, /&message=\$\{encodeURIComponent\(m\.id\)\}/, "per-message tray alerts still open only the conversation");
  assert.match(MSGS_ROUTE, /searchParams\.get\("around"\)/, "the messages API cannot recover an older target outside the latest window");
  assert.match(MSGS_ROUTE, /olderNewestFirst\.reverse\(\), target, \.\.\.newerOldestFirst/, "the target must arrive with chronological context");
  assert.match(WHATSAPP, /alignment: "center"/, "the selected bubble is not positioned in the visible viewport above the composer");
  assert.match(WHATSAPP, /setHighlightMsgId\(activeNotificationTarget\.messageId\)/, "the reader gets no visible confirmation of the target");
});

check("mute suppresses server fanout and the separate client notification poll", () => {
  assert.match(MSGS_ROUTE, /user_id != \? AND COALESCE\(is_muted, 0\) = 0/, "muted members would still receive a stored message notification and push");
  const poll = ELSKU.slice(
    ELSKU.indexOf("// Gentle 30s poll for new Activity & Chat phone notifications"),
    ELSKU.indexOf("const loadSearch = useCallback")
  );
  assert.match(poll, /Number\(c\.is_muted \|\| 0\) !== 1/, "the client-side phone alert poll ignores chat mute");
});

check("multi-select controls expose long-press, count, bulk actions and safe delete-for-me", () => {
  assert.match(WHATSAPP, /setTimeout\(\(\) => \{[\s\S]{0,500}beginChatSelection\(c\.id\);\s*\}, 500\)/, "a touch long-press never enters selection mode");
  assert.match(WHATSAPP, /data-chat-selection-count/, "the selected count is not visible");
  assert.match(WHATSAPP, /aria-label=\{allSelectedPinned \? "Unpin selected chats" : "Pin selected chats"\}/, "the bulk toolbar has no pin action");
  assert.match(WHATSAPP, /aria-label="Delete selected chats for me"/, "the bulk toolbar has no personal delete action");
  assert.match(WHATSAPP, /aria-label=\{allSelectedMuted \? "Unmute selected chats" : "Mute selected chats"\}/, "the bulk toolbar has no mute action");
  assert.match(WHATSAPP, /chatFilter === "archived" \? "unarchive" : "archive"/, "the bulk toolbar has no archive action");
  assert.match(WHATSAPP, /title: count === 1 \? "Delete this chat for you\?"/, "delete-for-me lacks a confirmation that states its scope");
  assert.match(WHATSAPP, /Other participants keep their messages/, "the confirmation does not explain that other members keep history");
  assert.match(WHATSAPP, /Select all visible chats/, "the overflow does not offer bulk selection");
  assert.match(WHATSAPP, /filteredConvs\.slice\(0, MAX_CHAT_SELECTION\)/, "select-all can exceed the API's batch limit");
});

check("Favourites, Groups and Archived have a route back into the chat list", () => {
  const html = paintRow();
  for (const label of ["All", "Unread", "Favourites", "Groups"]) {
    assert.ok(html.includes(`>${label}<`), `missing ${label} chat filter`);
  }
  assert.match(html, /data-chat-row="c1"/, "a row does not expose its selection target");
  const archived = paintRow({ is_archived: 1 });
  assert.match(archived, /data-archived-chat-entry/, "archived chats have no entry point from the active list");
});

check("read means every other member's cursor has passed the message", () => {
  assert.match(ROUTE, /MIN\(cm2\.last_read_at\)/, "a group message is 'read' before the slowest member read it");
  assert.match(ROWS_LIB, /last_message_mine: mine \? 1 : 0/, "the mine/read pair is not computed for the row");
  assert.match(ROUTE, /enrichConversationRows\(db, convs, user\.id, now\)/, "and the list route delegates to the module that computes it, rather than keeping a second copy");
  assert.match(MSGS_ROUTE, /MIN\(cm\.last_read_at\) as others_read_at/, "the pane must use the same all-members rule");
});

check("delivered is the other side's heartbeat, in the list and the pane alike", () => {
  assert.match(ROUTE, /MAX\(u2\.last_seen_at\)/, "no heartbeat is selected for the list");
  assert.match(ROWS_LIB, /last_message_delivered: delivered \? 1 : 0/);
  assert.match(MSGS_ROUTE, /MAX\(u\.last_seen_at\) as max_seen_at/, "the pane's delivered proxy moved");
});

check("the previewed media carries its duration from the asset table", () => {
  // By primary-key seek on the id parsed out of the media URL. The old form
  // joined media_assets on a concatenated string — unservable by any index,
  // re-scanned per row — and the 2026-12 perf pass retired it; a regression
  // back to the concat join must fail here.
  assert.match(ROUTE, /ma\.id = substr\(lm\.media_url, 12\)/, "duration must seek the asset by parsed id");
  assert.ok(!/'\/api\/media\/' \|\| ma\.id/.test(ROUTE), "the unservable concat join is back");
  assert.match(ROUTE, /as last_message_duration_ms/);
});

check("presence has one window and one decider: the server", () => {
  // The header used to age the peer's heartbeat with the PHONE's clock, so a
  // drifting phone could disagree with the list's dot. Now the list route
  // stamps peer_online with the server clock — the same clock that ages the
  // heartbeat — and the client only renders what it was told.
  assert.match(ROWS_LIB, /import \{[^}]*isOnlineAt[^}]*\} from "@\/lib\/presence"/, "the row enrichment does not ask the shared presence module");
  assert.match(ROWS_LIB, /import \{[^}]*ONLINE_WINDOW_MS[^}]*\} from "@\/lib\/presence"/, "the list token's derived presence must use the same shared window, never a private copy");
  assert.match(ROWS_LIB, /peer_online: isOnlineAt\(/, "peer presence is not server-decided");
  assert.doesNotMatch(WHATSAPP, /diffMs < 2 \* 60 \* 1000/, "a second, private definition of online");
  assert.doesNotMatch(WHATSAPP, /isOnlineAt\(/, "the client still decides 'online' from its own clock");
  assert.match(MSGS_ROUTE, /Date\.now\(\) - ONLINE_WINDOW_MS/, "the count does not use the shared window");
});

check("the typing heartbeat is throttled, sent, and retired by ttl", () => {
  assert.match(WHATSAPP, /typingSentAtRef\.current\[mode\] \|\| 0\) < 2000/, "every keystroke would become a POST");
  assert.match(WHATSAPP, /if \(e\.target\.value\) signalTyping\("text"\)/, "the composer never signals");
  assert.match(WHATSAPP, /const t = setInterval\(\(\) => signalTyping\("recording"\), 2000\)/, "holding the mic must keep heartbeating");
  assert.match(PRESENCE, /TYPING_TTL_MS = 6 \* 1000/, "the ttl moved away from the shared presence module");
  assert.match(TYPING_ROUTE, /ON CONFLICT\(conversation_id, user_id\) DO UPDATE/, "a second heartbeat must not insert a second row");
  assert.match(TYPING_ROUTE, /Date\.now\(\) \+ TYPING_TTL_MS/, "the row must expire on its own");
  assert.match(MSGS_ROUTE, /ts\.expires_at > \?/, "expired heartbeats must not reach the header");
  assert.match(MSGS_ROUTE, /m\.created_at >= ts\.expires_at - \?/, "a sent message must retire the heartbeat beside it");
  assert.match(ELSKU, /setPeerTyping\(\[\]\);/, "a failed or dead poll must drop the indicator");
});

check("the poll carries the headcount and the switch clears it", () => {
  assert.match(ELSKU, /if \(typeof data\.others_online === "number"\) setMembersOnline\(data\.others_online\)/);
  assert.match(ELSKU, /if \(switching\) setMembersOnline\(null\)/, "a stale count could label the next group");
  assert.match(ELSKU, /membersOnline=\{membersOnline\}/, "the count never reaches the header");
});

check("an entering reader never WATCHES the thread scroll: landing happens before paint", () => {
  // Reported from a phone: first entry showed the top of the thread for one
  // frame and then scrolled to the last message, while re-entries (cached
  // messages, same commit as the pane) were already at the bottom. The
  // difference was paint order, so the fix is paint order: the one-time
  // landing runs as a layout effect — between the DOM commit and the paint —
  // and the smooth follow-scroll must not fire on that same commit, or it
  // would animate over the landing it just watched happen.
  assert.match(
    WHATSAPP,
    /const useBeforePaint = typeof window === "undefined" \? useEffect : useLayoutEffect;/,
    "the landing must use a pre-paint effect on a browser"
  );
  assert.match(
    WHATSAPP,
    /useBeforePaint\(\(\) => \{\s*if \(!activeConvId\) return;/,
    "the one-time landing is no longer pre-paint"
  );
  assert.match(WHATSAPP, /skipFollowScrollRef\.current = true;/, "the landing commit must arm the follow-skip");
  // The skip used to be an inline `if (flag) { flag = false; return; }` in the
  // follow effect. The decision it served now lives in src/lib/chatScroll.ts,
  // where a test can drive it, so the pin follows it to the call site: the flag
  // is read, and handed to the policy that decides whether anybody moves. That
  // the policy then moves nobody on a landing commit is proven behaviourally in
  // tests/chat-follow.mjs ("the landing commit moves nobody, even with messages
  // in it"), which is a stronger claim than this shape check ever made.
  assert.match(WHATSAPP, /const isLandingCommit = skipFollowScrollRef\.current;/, "the follow-scroll must read the landing flag");
  assert.match(WHATSAPP, /isLandingCommit,\n\s*\}\);/, "and hand it to the policy, which must not animate over the landing it just watched happen");
});

check("typing arrives on the poll and leaves on the switch", () => {
  // typing arrives on the poll — through the steady-state skip, so an
  // unchanged typist list commits nothing and re-renders nothing.
  assert.match(ELSKU, /if \(Array\.isArray\(data\.typing\)\) \{/);
  assert.match(ELSKU, /if \(tj !== typingJsonRef\.current\) \{/, "an unchanged typing list must not re-render");
  assert.match(ELSKU, /setPeerTyping\(data\.typing\)/);
  assert.match(ELSKU, /if \(switching\) setPeerTyping\(\[\]\)/, "the next chat would inherit this chat's typist");
  assert.match(ELSKU, /api\/conversations\/\$\{activeConvId\}\/typing/, "the heartbeat has nowhere to go");
});

check("the ring is an unviewed live status, asked per peer", () => {
  assert.match(ROWS_LIB, /NOT EXISTS \(SELECT 1 FROM story_views sv WHERE sv\.story_id = s\.id AND sv\.viewer_id = \?\)/);
  assert.match(ROWS_LIB, /peer_status_unviewed: \(rings\.get\(peer\?\.id \|\| ""\) \|\| 0\) > 0 \? 1 : 0/, "the ring is a grouped count read from memory, not a second query per face");
});

check("today's row stamps a clock time, older rows a date — on the row itself", () => {
  const today = rowSlice(paintRow({ last_message_at: NOW - 3600000 }));
  assert.ok(!today.includes("Yesterday"), "a message from an hour ago is not yesterday");
  assert.match(today, /shrink-0 [^"]*">\d{1,2}:\d{2}/, "today's row does not stamp a clock time");
  const old = rowSlice(paintRow({ last_message_at: NOW - 30 * DAY }));
  assert.ok(old.includes(String(new Date(NOW - 30 * DAY).getFullYear())), "an old row does not stamp its date");
});

say("presence: the list shows who is here right now");

check("the list asks the server, not the phone's clock, who is online", () => {
  assert.match(ROUTE, /as others_online/, "the group headcount never reaches the list");
  assert.match(ROUTE, /cm4\.user_id != \?/, "the headcount must not count the reader");
  assert.match(ROWS_LIB, /peer_online: isOnlineAt\(/, "the peer's presence is not server-decided");
  assert.match(ROUTE, /now - ONLINE_WINDOW_MS/, "the headcount must age on the same window as the header");
});

check("an online peer gets the green dot on their face", () => {
  const html = rowSlice(paintRow({ peer_online: 1 }));
  assert.ok(html.includes('data-presence="online"'), "no dot for an online peer");
});

check("an offline peer gets no dot — absence is information too", () => {
  const html = rowSlice(paintRow({ peer_online: 0 }));
  assert.ok(!html.includes("data-presence="), "a dot rendered for an offline peer");
});

check("the dot sits on the photo as well as the initials disc", () => {
  const html = rowSlice(paintRow({ peer_online: 1, peer_avatar: "/api/media/av1" }));
  assert.ok(html.includes('data-presence="online"'), "the dot only rides one avatar variant");
  assert.ok(html.includes("/api/media/av1"), "the photo row lost its photo");
});

check("a group row counts the OTHER members beside the name — and wears no dot", () => {
  const html = rowSlice(paintGroup({ conversations: [{ ...GROUP_CONV, others_online: 3 }] }));
  assert.ok(!html.includes('data-presence="online"'), "a group row must not wear the direct-chat dot");
  assert.ok(html.includes(">3 online<"), `the count is missing: ${html.slice(0, 200)}`);
});

check("a group with nobody else in it says who IS in it: you", () => {
  const html = rowSlice(paintGroup({ conversations: [{ ...GROUP_CONV, others_online: 0 }] }));
  assert.ok(html.includes(">Only you online<"), "a lone reader is told '1 online' — a phantom companion");
  assert.ok(!html.includes('data-presence="online"'), "no dot on a group row");
});

check("the list shows a typing peer live, in the preview line", () => {
  const html = rowSlice(paintRow({ typing_names: "Tunde:text" }));
  assert.ok(html.includes("typing…"), "a typing peer's row says nothing");
  assert.ok(html.includes('data-typing-row="1"'), "the typing preview is not marked for tests");
});

check("a group row names its typist, and a mic says recording", () => {
  const html = rowSlice(paintGroup({ conversations: [{ ...GROUP_CONV, typing_names: "Bose:recording" }] }));
  assert.ok(html.includes("Bose is recording audio…"), `the group typing label is wrong: ${html.slice(0, 240)}`);
});

check("the composer states the ceiling before the server can refuse", () => {
  assert.match(WHATSAPP, /data-char-counter/, "no countdown as the limit approaches");
  assert.match(WHATSAPP, /if \(text\.length > MAX_CONTENT_CHARS\)/, "the send guard is missing");
  assert.doesNotMatch(
    WHATSAPP,
    /void sendMessage\(\{ content: msgText \}\);\s*setMsgText\(""\);/,
    "the draft is wiped even when the server refuses"
  );
  assert.match(MSGS_ROUTE, /tooLongError\(content\.length\)/, "the route still truncates in silence");
  assert.doesNotMatch(MSGS_ROUTE, /slice\(0, 2000\)/, "the silent 2,000-character slice is back");
});

check("a sent message retires the list indicator at the source", () => {
  assert.match(ROUTE, /m\.created_at >= ts5\.expires_at - \?/, "the list would keep claiming typing after the message landed");
  assert.match(ROUTE, /as typing_names/, "the list has no typing feed at all");
});

console.log(`\n${passed}/${passed + failed} chat-list checks passed`);
if (failed > 0) {
  console.log(`${failed} FAILED`);
  process.exit(1);
}
console.log("\nCHAT LIST VERIFIED");
