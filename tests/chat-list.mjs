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
const { fmtListStamp } = chatMod;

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
  const m = html.match(/<span class="text-xs truncate[^"]*">Remember the youth[^<]*<\/span>/);
  assert.ok(m, "the preview span lost its single-line truncation");
});

check("today's row stamps a clock time, older rows a date — on the row itself", () => {
  const today = rowSlice(paintRow({ last_message_at: NOW - 3600000 }));
  assert.ok(!today.includes("Yesterday"), "a message from an hour ago is not yesterday");
  assert.match(today, /shrink-0 [^"]*">\d{1,2}:\d{2}/, "today's row does not stamp a clock time");
  const old = rowSlice(paintRow({ last_message_at: NOW - 30 * DAY }));
  assert.ok(old.includes(String(new Date(NOW - 30 * DAY).getFullYear())), "an old row does not stamp its date");
});

console.log(`\n${passed}/${passed + failed} chat-list checks passed`);
if (failed > 0) {
  console.log(`${failed} FAILED`);
  process.exit(1);
}
console.log("\nCHAT LIST VERIFIED");
