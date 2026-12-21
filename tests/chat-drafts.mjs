/**
 * Drafts belong to the chat they were written in.
 *
 * The composer held ONE piece of text for the whole app. Switch conversations
 * and whatever you were writing came with you — a half-written message to
 * Pastor BM sitting in Legos life's input box, one mis-tap from being sent to
 * forty people. The old code knew drafts were dangerous (a comment feared
 * exactly this leak) and its answer was to abandon edits; WhatsApp's answer is
 * better and is what this pins: keep every chat's draft, restore it on return,
 * and say "Draft:" on the row so the list tells you which chat still owes
 * somebody a reply.
 *
 * Real DOM, because the defect is a composition: two renders of one composer
 * across a prop change. react-dom/server cannot see a switch, and a source
 * regex cannot see a mis-send.
 *
 * Run: npm run test:chat-drafts   (no server needed)
 */
import assert from "node:assert/strict";
import { register } from "node:module";

register("./lib/tsx-loader.mjs", import.meta.url);

const { createDom } = await import("./lib/dom.mjs");
const dom = await createDom();
// The cache layer reads bare `localStorage`; jsdom has a real one, and a draft
// that survives a restart is half of what "kept" means.
globalThis.localStorage = dom.window.localStorage;

const h = dom.React.createElement;
const { default: WhatsAppChat } = await import("../src/components/WhatsAppChat.tsx");

const NOW = Date.UTC(2026, 11, 19, 20, 0, 0);
const ME = { id: "u1", username: "amara_dev", display_name: "Amara", avatar_url: "", role: "user" };
const conv = (id, name, over = {}) => ({
  id, peer_name: name, peer_username: name.toLowerCase().replace(/\s+/g, "_"), peer_avatar: "",
  is_group: 0, last_message: "last", last_message_at: NOW, unread_count: 0, title: "", participants: "",
  member_count: 2, message_count: 3, last_message_mime: "", ...over,
});
const CONVS = [conv("c1", "Pastor BM"), conv("c2", "Legos life", { is_group: 1, title: "Legos life" })];
const msg = (id, sender_id) => ({
  id, sender_id, content: `m ${id}`, created_at: NOW, media_url: "", media_mime: "", is_system: 0,
  is_deleted: 0, reactions: "", pinned_at: 0,
});

const props = (over = {}) => ({
  me: ME, dark: true, dataSaver: false, nowMs: NOW,
  conversations: CONVS, activeConvId: "c1", messages: [msg("m1", "u2")], messagesLoadedFor: "c1",
  initialUnreadCount: 0, setActiveConvId: () => {}, setInitialUnreadCount: () => {},
  onReloadConversations: () => {}, onReloadMessages: () => {}, onRequireLogin: () => {},
  onTyping: () => {}, showToast: () => {},
  conversationsFailure: null, messagesFailure: null, conversationsLoading: false, messagesLoading: false,
  ...over,
});

let passed = 0;
let failed = 0;
const acheck = async (label, fn) => {
  try {
    await fn();
    passed++;
    console.log(`  ok  ${label}`);
  } catch (err) {
    failed++;
    console.log(`  FAIL  ${label}`);
    console.log(`        ${String(err && err.message).split("\n").slice(0, 8).join("\n        ")}`);
  }
};

dom.stubFetch(async () => ({ ok: true, body: {} }));

/** Type into the composer the way a keyboard does: native setter, then input. */
const type = async (view, text) => {
  const box = view.container.querySelector("textarea");
  assert.ok(box, "the composer is on screen");
  const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, "value").set;
  await dom.act(async () => {
    setter.call(box, text);
    box.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });
  await dom.flush();
  return box;
};

const composerValue = (view) => view.container.querySelector("textarea")?.value ?? null;
const draftRows = (view) => [...view.container.querySelectorAll("[data-draft-row]")];
const rowFor = (view, name) =>
  [...view.container.querySelectorAll("button")].find((b) => (b.textContent || "").includes(name)) || null;

await acheck("what you were writing stays in the chat you wrote it in", async () => {
  const view = await dom.mount(h(WhatsAppChat, props()));
  await type(view, "Pastor, the update is");
  assert.equal(composerValue(view), "Pastor, the update is");
  await view.render(h(WhatsAppChat, props({ activeConvId: "c2" })));
  assert.equal(composerValue(view), "", "the other chat's composer opens empty: text that followed the reader here was one mis-tap from being sent to the wrong room");
  await view.render(h(WhatsAppChat, props({ activeConvId: "c1" })));
  assert.equal(composerValue(view), "Pastor, the update is", "and coming back finds the sentence where it was left");
  await view.unmount();
});

await acheck("the row says Draft: in WhatsApp's red, on the row that owes the reply", async () => {
  const view = await dom.mount(h(WhatsAppChat, props()));
  await type(view, "Pastor, the update is");
  await view.render(h(WhatsAppChat, props({ activeConvId: "c2" })));
  const rows = draftRows(view);
  assert.equal(rows.length, 1, "exactly one chat owes a reply");
  const c1 = rowFor(view, "Pastor BM");
  assert.ok(c1 && c1.textContent.includes("Draft:"), "the row names it");
  assert.ok(rows[0].className.includes("text-rose-500"), "in the red WhatsApp uses, so the eye catches it in a list of grey");
  const c2 = rowFor(view, "Legos life");
  assert.ok(c2 && !c2.textContent.includes("Draft:"), "and the chat with nothing unwritten says nothing");
  await view.unmount();
});

await acheck("a live typer outranks your own unsent text on the row", async () => {
  const view = await dom.mount(h(WhatsAppChat, props()));
  await type(view, "half a sentence");
  await view.render(
    h(WhatsAppChat, props({ activeConvId: "c2", conversations: [conv("c1", "Pastor BM", { typing_names: "Pastor BM:text" }), CONVS[1]] }))
  );
  const c1 = rowFor(view, "Pastor BM");
  assert.ok(c1 && c1.textContent.includes("typing…"), "somebody is writing right now");
  assert.ok(!c1.textContent.includes("Draft:"), "and that news outranks your own unwritten reply — two red claims on one row would be noise");
  await view.unmount();
});

await acheck("a successful send forces the row refresh even if a list poll is in flight", async () => {
  const reloads = [];
  const view = await dom.mount(
    h(WhatsAppChat, props({ onReloadConversations: (opts) => reloads.push(opts) }))
  );
  await type(view, "Pastor, the update is attached");
  const send = [...view.container.querySelectorAll("button")].find((b) => /send/i.test(b.getAttribute("aria-label") || ""));
  assert.ok(send, "the send button is findable by its label");
  await dom.tap(send);
  assert.equal(composerValue(view), "", "the box is empty after a successful send");
  assert.deepEqual(
    reloads,
    [{ force: true }],
    "the post-send refresh must bypass the in-flight poll guard or the old row preview can win"
  );
  await view.render(h(WhatsAppChat, props({ activeConvId: "c2" })));
  assert.equal(draftRows(view).length, 0, "and the row stops claiming a draft that was sent");
  await view.render(h(WhatsAppChat, props({ activeConvId: "c1" })));
  assert.equal(composerValue(view), "", "coming back finds an empty composer, not a ghost of the sent message");
  await view.unmount();
});

await acheck("a draft survives the app being killed, scoped to the reader who wrote it", async () => {
  dom.window.localStorage.clear();
  const view = await dom.mount(h(WhatsAppChat, props()));
  await type(view, "restart me");
  await dom.flush(900); // the cache trails the composer by a beat
  const stored = dom.window.localStorage.getItem("elsku_cache_chatdraft_u1_c1");
  assert.equal(stored, JSON.stringify("restart me"), "the draft is in the cache under a key that names its writer and its chat — a shared phone must never show one member's unwritten words to another");
  await view.unmount();
  const fresh = await dom.mount(h(WhatsAppChat, props({ activeConvId: "c2" })));
  const c1 = rowFor(fresh, "Pastor BM");
  assert.ok(c1 && c1.textContent.includes("Draft:"), "a brand-new mount still sees the debt on the row");
  await fresh.render(h(WhatsAppChat, props({ activeConvId: "c1" })));
  assert.equal(composerValue(fresh), "restart me", "and the sentence is where it was left, after everything was torn down");
  await fresh.unmount();
});

await acheck("emptying the box empties the draft: no red word for nothing", async () => {
  dom.window.localStorage.clear();
  const view = await dom.mount(h(WhatsAppChat, props()));
  await type(view, "changed my mind");
  await type(view, "");
  await view.render(h(WhatsAppChat, props({ activeConvId: "c2" })));
  assert.equal(draftRows(view).length, 0, "whitespace is not a draft");
  await view.render(h(WhatsAppChat, props({ activeConvId: "c1" })));
  assert.equal(composerValue(view), "", "and nothing is restored");
  await view.unmount();
});

console.log(
  failed
    ? `\n${passed}/${passed + failed} chat-drafts checks passed\nCHAT DRAFTS BROKEN`
    : `\n${passed}/${passed + failed} chat-drafts checks passed\nCHAT DRAFTS VERIFIED`
);
process.exit(failed ? 1 : 0);
