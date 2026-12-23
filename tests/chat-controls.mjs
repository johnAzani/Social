/**
 * Chat-list controls: touch long-press, multi-selection, overflow, and safe
 * per-member bulk actions. This uses a real DOM because the contract is how a
 * thumb's pointer/click sequence changes the toolbar, not just whether labels
 * exist in server-rendered markup.
 *
 * Run: npm run test:chat-controls
 */
import assert from "node:assert/strict";
import { register } from "node:module";

register("./lib/tsx-loader.mjs", import.meta.url);

const { createDom } = await import("./lib/dom.mjs");
const dom = await createDom();
globalThis.localStorage = dom.window.localStorage;
const h = dom.React.createElement;
const { ConfirmProvider } = await import("../src/components/ConfirmSheet.tsx");
const { default: WhatsAppChat } = await import("../src/components/WhatsAppChat.tsx");

const NOW = Date.UTC(2026, 11, 8, 12, 0, 0);
const ME = { id: "u1", username: "amara", display_name: "Amara", avatar_url: "", role: "user" };
const conversations = [
  {
    id: "direct-1", peer_name: "Tunde", peer_username: "tunde", peer_avatar: "", is_group: 0,
    last_message: "Hello", last_message_at: NOW, unread_count: 0, title: "", member_count: 2,
    last_message_mime: "", is_pinned: 0, is_muted: 0, is_archived: 0, is_favorite: 0, is_hidden: 0,
  },
  {
    id: "group-1", peer_name: "Choir", peer_username: "", peer_avatar: "", is_group: 1,
    last_message: "Practice at six", last_message_at: NOW - 1000, unread_count: 2, title: "Choir",
    member_count: 8, last_message_mime: "", is_pinned: 0, is_muted: 0, is_archived: 0,
    is_favorite: 0, is_hidden: 0,
  },
];

const reloads = [];
const active = [];
const toasts = [];
const props = (over = {}) => ({
  me: ME,
  dark: true,
  dataSaver: false,
  nowMs: NOW,
  conversations,
  activeConvId: null,
  messages: [],
  messagesLoadedFor: null,
  initialUnreadCount: 0,
  setActiveConvId: (id) => active.push(id),
  setInitialUnreadCount: () => {},
  onReloadConversations: (opts) => reloads.push(opts),
  onReloadMessages: () => {},
  onRequireLogin: () => {},
  onTyping: () => {},
  showToast: (text) => toasts.push(text),
  conversationsFailure: null,
  messagesFailure: null,
  conversationsLoading: false,
  messagesLoading: false,
  ...over,
});

const requests = dom.stubFetch(async () => ({ ok: true, status: 200, body: { ok: true } }));
const view = await dom.mount(h(ConfirmProvider, null, h(WhatsAppChat, props())));
let passed = 0;
const check = async (label, fn) => {
  await fn();
  passed++;
  console.log(`  ok  ${label}`);
};
const pointer = (type, { x = 12, y = 12 } = {}) => {
  const ev = new dom.window.Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(ev, {
    pointerType: { value: "touch" },
    clientX: { value: x },
    clientY: { value: y },
  });
  return ev;
};
const holdRow = async (id) => {
  const row = view.q(`[data-chat-row="${id}"]`);
  assert.ok(row, `chat row ${id} is in the current filter`);
  await dom.act(async () => { row.dispatchEvent(pointer("pointerdown")); });
  await dom.flush(540);
  await dom.act(async () => { row.dispatchEvent(pointer("pointerup")); });
  // Browsers emit a click after a long touch; the component must consume it so
  // the row enters selection instead of opening the conversation underneath.
  await dom.tap(row);
  return row;
};
const patchCalls = () => requests.filter((call) => call.url === "/api/conversations" && call.method === "PATCH");

await check("a touch long-press enters selection without opening the chat", async () => {
  const row = await holdRow("direct-1");
  assert.equal(view.q("[data-chat-selection-count]")?.textContent, "1");
  assert.equal(row.getAttribute("data-chat-selected"), "true");
  assert.equal(active.length, 0, "the long-press click must not open the chat");
  assert.ok(view.q('[data-chat-selection-indicator="selected"]'), "the row gets a visible selection check");
  assert.ok(view.q('[aria-label="Pin selected chats"]'), "the bulk toolbar replaces the normal chat title");
  assert.ok(view.q('[aria-label="Delete selected chats for me"]'));
  assert.ok(view.q('[aria-label="Mute selected chats"]'));
  assert.ok(view.q('[aria-label="Archive selected chats"]'));
});

await check("a second tap selects another chat and More applies a per-user favourite", async () => {
  await dom.tap(view.q('[data-chat-row="group-1"]'));
  assert.equal(view.q("[data-chat-selection-count]")?.textContent, "2");
  await dom.tap(view.q('[aria-label="More actions for selected chats"]'));
  assert.ok(view.q('[role="menu"]'), "the overflow menu opens");
  const favourite = [...view.qa('[role="menuitem"]')].find((el) => el.textContent.includes("Add to Favourites"));
  assert.ok(favourite, "Favourites can be assigned from the overflow");
  await dom.tap(favourite);
  const call = patchCalls().at(-1);
  assert.ok(call, "the action reached the server");
  assert.deepEqual(JSON.parse(call.init.body), { action: "favorite", conversation_ids: ["direct-1", "group-1"] });
  assert.equal(view.q("[data-chat-selection-count]"), null, "a successful bulk action clears selection");
  assert.deepEqual(reloads.at(-1), { force: true }, "the list reloads so the persisted flags repaint");
});

await check("Favourites and Groups filters keep their own list membership", async () => {
  await view.render(h(ConfirmProvider, null, h(WhatsAppChat, props({
    conversations: [
      { ...conversations[0], is_favorite: 1 },
      conversations[1],
    ],
  }))));
  // Use the actual labels rather than depending on tab order after a render.
  const favouriteTab = [...view.qa('[role="tab"]')].find((el) => el.textContent.includes("Favourites"));
  await dom.tap(favouriteTab);
  assert.ok(view.q('[data-chat-row="direct-1"]'), "favourite filter includes a marked direct chat");
  assert.equal(view.q('[data-chat-row="group-1"]'), null, "favourite filter excludes an unmarked group");
  const groupsTab = [...view.qa('[role="tab"]')].find((el) => el.textContent.includes("Groups"));
  await dom.tap(groupsTab);
  assert.ok(view.q('[data-chat-row="group-1"]'), "Groups filter includes group conversations");
  assert.equal(view.q('[data-chat-row="direct-1"]'), null, "Groups filter excludes direct chats");

  await view.render(h(ConfirmProvider, null, h(WhatsAppChat, props({
    conversations: [
      { ...conversations[0], is_archived: 1 },
      conversations[1],
    ],
  }))));
  await dom.tap([...view.qa('[role="tab"]')].find((el) => el.textContent.includes("All")));
  assert.ok(view.q("[data-archived-chat-entry]"), "the active list links to archived chats");
  assert.equal(view.q('[data-chat-row="direct-1"]'), null, "an archived chat stays out of All");
  await dom.tap(view.q("[data-archived-chat-entry]"));
  assert.ok(view.q('[data-chat-row="direct-1"]'), "the Archived view makes it available to unarchive");
});

await check("delete opens an explicit for-me confirmation and never posts before approval", async () => {
  await view.render(h(ConfirmProvider, null, h(WhatsAppChat, props())));
  await dom.tap([...view.qa('[role="tab"]')].find((el) => el.textContent.includes("All")));
  await holdRow("direct-1");
  const before = patchCalls().length;
  await dom.tap(view.q('[aria-label="Delete selected chats for me"]'));
  const dialog = dom.document.querySelector("[data-delete-chats-confirm]");
  assert.ok(dialog, "the destructive action is guarded by the app confirmation sheet");
  assert.match(dialog.textContent, /only from your account/i);
  assert.match(dialog.textContent, /Other participants keep their messages/i);
  assert.equal(patchCalls().length, before, "nothing is deleted until the user confirms");
  await dom.tap(dom.document.querySelector("[data-confirm-yes]"));
  assert.equal(JSON.parse(patchCalls().at(-1).init.body).action, "delete_for_me");
  assert.ok(toasts.some((text) => /Deleted 1 chat for you/.test(text)));
});

await view.unmount();
console.log(`\n${passed}/4 chat-controls checks passed\nCHAT CONTROLS VERIFIED`);
