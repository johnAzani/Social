/**
 * Nothing destructive happens by accident.
 *
 * The app had three different answers to "are you sure?", and two of them were
 * wrong on a phone:
 *
 *   - SIX sites called `window.confirm(...)` — the browser's own grey box. It
 *     blocks the main thread, cannot be styled, ignores dark mode, and on iOS
 *     Safari it is presented by the OS with a "Prevent this page from creating
 *     additional dialogs" checkbox the member can tick, after which every
 *     confirmation in the app silently answers FALSE forever. A delete-account
 *     guard that can be switched off by the browser is not a guard.
 *   - `window.prompt(...)` collected a report reason the same way.
 *   - and the actions that most needed a pause had NOTHING: deleting a post,
 *     blocking a person, pulling a product from a store, cancelling a poll or a
 *     quiz all fired on the first tap. "See less like this" fired and then wrote
 *     a permanent row into the ranking ledger with no way back.
 *
 * Two mechanisms replace all of it, and they are not interchangeable:
 *
 *   REVERSIBLE  — if the app can put things back, it must. The signal is cheap
 *                 to undo, so the honest UX is to act immediately and offer
 *                 Undo in the toast (see-less, block). No dialogue, because a
 *                 dialogue for something reversible is friction, not safety.
 *   IRREVERSIBLE— if it cannot be put back, it gets a real dialogue in the app's
 *                 own sheet idiom, with the safe answer focused first so a
 *                 thumb that was mid-scroll cannot confirm by landing.
 *
 * The contract these checks pin:
 *
 *   1  no native dialog anywhere in src/ — `window.confirm|alert|prompt` is 0;
 *   2  ConfirmSheet is a real dialog: role, aria-modal, title, body, scrim,
 *      safe-area, scroll lock given back afterwards;
 *   3  both answers are thumb targets (>=48px) and the confirm carries the tone
 *      that says what the action costs;
 *   4  focus starts on the SAFE answer, never on the destructive one;
 *   5  every way out answers false — Cancel, scrim, Escape — and only Confirm
 *      answers true;
 *   6  the highest-stakes confirmations can demand typed intent (requireText),
 *      and the button stays disabled until the word matches exactly;
 *   7  the toast can carry an action, the action fires once, and an undoable
 *      toast stays up long enough to be reached;
 *   8  "see less like this" is reversible end to end — a DELETE route clears the
 *      ledger row and the client wires Undo to it;
 *   9  every destructive site is actually routed through one of the two
 *      mechanisms — a new unguarded delete fails this suite;
 *  10  the provider's full-screen root contains its own clicks (overlay
 *      invariant A) so a confirm tap can never reach the sheet behind it.
 *
 * Run: npm run test:confirm-safety   (no server needed — pure DOM + source pins)
 */

import assert from "node:assert/strict";
import { readFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { register } from "node:module";

register("./lib/tsx-loader.mjs", import.meta.url);

const ROOT = new URL("..", import.meta.url).pathname;

const readIf = (rel) => {
  const u = new URL(rel, import.meta.url);
  return existsSync(u) ? readFileSync(u, "utf8") : "";
};

const appSrc = readIf("../src/components/ElskuApp.tsx");
const confirmSrc = readIf("../src/components/ConfirmSheet.tsx");
const toastSrc = readIf("../src/components/ToastLayer.tsx");
const chatSrc = readIf("../src/components/WhatsAppChat.tsx");
const storeSrc = readIf("../src/components/StoreModal.tsx");
const groupSrc = readIf("../src/components/GroupInfoSheet.tsx");
const eventSrc = readIf("../src/components/EventModal.tsx");
const groupEventSrc = readIf("../src/components/GroupEventManager.tsx");
const pollSrc = readIf("../src/components/GroupPollManager.tsx");
const quizSrc = readIf("../src/components/GroupQuizManager.tsx");
const feedbackRoute = readIf("../src/app/api/feed/feedback/route.ts");

let passed = 0;
let failed = 0;
const check = async (label, fn) => {
  try {
    await fn();
    passed++;
    console.log(`  ok  ${label}`);
  } catch (err) {
    failed++;
    console.log(`  FAIL  ${label}`);
    console.log(`        ${err.message.split("\n").slice(0, 8).join("\n        ")}`);
  }
};

/** Every source file under src/, so a new unguarded surface cannot hide. */
function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, out);
    else if (/\.(tsx?|jsx?)$/.test(entry)) out.push(full);
  }
  return out;
}

/**
 * The body of `const <name> = ...`, brace-matched. Sites are pinned by the code
 * that runs, not by a word appearing somewhere in a 12,000-line file.
 */
function fnBody(src, name) {
  const re = new RegExp(`(?:const|function|async function)\\s+${name}\\b`, "g");
  const m = re.exec(src);
  if (!m) return null;
  const open = src.indexOf("{", m.index);
  if (open === -1) return null;
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") {
      depth--;
      if (depth === 0) return src.slice(m.index, i + 1);
    }
  }
  return src.slice(m.index);
}

const has = (body, needle) => assert.ok(body && body.includes(needle), `expected to find ${JSON.stringify(needle)}`);

// ── The DOM layer ───────────────────────────────────────────────────────────
const { createDom } = await import("./lib/dom.mjs");
const dom = await createDom();
const React = dom.React;
const { useState } = React;

let ConfirmProvider = null;
let ConfirmSheet = null;
let useConfirm = null;
let usePrompt = null;
let ToastProvider = null;
let useToast = null;
let importError = null;
try {
  ({ ConfirmProvider, ConfirmSheet, useConfirm, usePrompt } = await import("../src/components/ConfirmSheet.tsx"));
  ({ ToastProvider, useToast } = await import("../src/components/ToastLayer.tsx"));
} catch (err) {
  importError = err;
}

const doc = () => dom.document;
const sheet = () => doc().querySelector("[data-confirm-sheet]");
const yes = () => doc().querySelector("[data-confirm-yes]");
const no = () => doc().querySelector("[data-confirm-no]");

/** Drives the promise API the way a call site does, and records the answer. */
const Harness = ({ opts, onAnswer }) => {
  const confirm = useConfirm();
  const [answer, setAnswer] = useState("pending");
  return React.createElement(
    "div",
    null,
    React.createElement(
      "button",
      {
        id: "go",
        type: "button",
        onClick: async () => {
          const ok = await confirm(opts);
          setAnswer(ok ? "yes" : "no");
          if (onAnswer) onAnswer(ok);
        },
      },
      "go"
    ),
    React.createElement("span", { id: "answer" }, answer)
  );
};

/**
 * Both sheets portal to document.body, so `view.container` never contains them
 * and a stale view from a previous check is still answerable by
 * `doc().querySelector("#go")`. Every mount therefore tears the last one down
 * first — otherwise a check taps the previous check's button and reads the
 * previous check's answer. (Same discipline as tests/action-sheet.mjs.)
 */
let currentView = null;
const closeView = async () => {
  if (!currentView) return;
  const view = currentView;
  currentView = null;
  await view.unmount();
};

/** Mount the provider + harness and raise the question. */
const mountConfirm = async (opts, onAnswer) => {
  await closeView();
  currentView = await dom.mount(
    React.createElement(ConfirmProvider || "div", null, React.createElement(Harness, { opts, onAnswer }))
  );
  await dom.tap(doc().querySelector("#go"));
  return currentView;
};

const keyEscape = async () => {
  await dom.act(async () => {
    doc().dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  await dom.flush();
};

const answerOf = () => doc().querySelector("#answer")?.textContent;

/**
 * Type into a React-controlled input the way a finger does.
 *
 * Assigning `input.value` directly also updates the value tracker React installs
 * on the node, so React compares old and new, sees no change, and ignores the
 * `input` event entirely — the state never moves and the button stays disabled.
 * Going through the prototype's own setter is what a real keystroke looks like.
 */
const nativeValue = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value").set;
const type = async (input, value) => {
  nativeValue.call(input, value);
  await dom.act(async () => {
    input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });
  await dom.flush();
};

console.log("\nConfirm & undo safety — nothing destructive happens by accident\n");

// ── 1. No native dialogs ────────────────────────────────────────────────────
await check("1  no window.confirm / window.alert / window.prompt anywhere in src/", async () => {
  assert.ok(!importError, `ConfirmSheet/ToastLayer failed to import: ${importError && importError.message}`);
  const offenders = [];
  for (const file of walk(join(ROOT, "src"))) {
    const src = readFileSync(file, "utf8");
    const lines = src.split("\n");
    lines.forEach((line, i) => {
      // Comments may mention them; only a real call is an offender.
      const code = line.replace(/^\s*(\/\/|\*|\/\*).*$/, "");
      if (/window\s*\.\s*(confirm|alert|prompt)\s*\(/.test(code)) {
        offenders.push(`${file.replace(ROOT, "")}:${i + 1}: ${line.trim().slice(0, 90)}`);
      }
    });
  }
  assert.deepEqual(offenders, [], `native dialogs block the thread and iOS can mute them:\n    ${offenders.join("\n    ")}`);
});

// ── 2. It is a real dialog ──────────────────────────────────────────────────
await check("2  ConfirmSheet is a dialog: role, aria-modal, title, body, scrim", async () => {
  await mountConfirm({
    title: "Delete this post?",
    body: "It disappears for everyone. This cannot be undone.",
    confirmLabel: "Delete",
    cancelLabel: "Keep it",
  });
  const el = sheet();
  assert.ok(el, "no [data-confirm-sheet] rendered");
  assert.equal(el.getAttribute("role"), "dialog");
  assert.equal(el.getAttribute("aria-modal"), "true");
  assert.ok(doc().querySelector("[data-confirm-scrim]"), "no scrim — no thumb-sized way out");
  const title = doc().querySelector("[data-confirm-title]");
  assert.ok(title && /Delete this post/.test(title.textContent), "the question itself must be on screen");
  const body = doc().querySelector("[data-confirm-body]");
  assert.ok(body && /cannot be undone/.test(body.textContent), "the consequence must be on screen");
  assert.ok(el.className.includes("safe-area-inset-bottom"), "must clear the home-indicator area");
  // Scroll lock, given back afterwards — checked here because the sheet owns it.
  assert.equal(doc().body.style.overflow, "hidden", "body scroll must lock while the question is up");
});

await check("2b scroll is given back when the sheet closes", async () => {
  await dom.tap(no());
  await dom.flush();
  assert.equal(sheet(), null, "the sheet must be gone after an answer");
  assert.notEqual(doc().body.style.overflow, "hidden", "body scroll must be restored");
});

// ── 3. Both answers are thumb targets, and the tone says what it costs ───────
await check("3  both answers are >=48px tap targets and confirm carries the tone", async () => {
  await mountConfirm({ title: "Block @ada?", tone: "danger", confirmLabel: "Block" });
  for (const [label, el] of [["confirm", yes()], ["cancel", no()]]) {
    assert.ok(el, `no ${label} button`);
    const m = /min-h-\[(\d+)px\]/.exec(el.className);
    assert.ok(m, `${label} button has no explicit min-h-[Npx]: ${el.className}`);
    assert.ok(Number(m[1]) >= 48, `${label} button is ${m[1]}px — below the 48px floor`);
  }
  assert.ok(/rose/.test(yes().className), "a danger confirm must read as danger (rose), not as a primary button");
  assert.ok(!/rose/.test(no().className), "the safe answer must not be dressed as the dangerous one");
});

await check("3b tone warn and tone accent are distinguishable from danger", async () => {
  await mountConfirm({ title: "Cancel this event?", tone: "warn", confirmLabel: "Cancel event" });
  assert.ok(/amber/.test(yes().className), "warn tone must be amber");
  await closeView();
  await mountConfirm({ title: "Restore post?", tone: "accent", confirmLabel: "Restore" });
  assert.ok(/emerald/.test(yes().className), "accent tone must be emerald");
});

// ── 4. Focus starts on the safe answer ──────────────────────────────────────
await check("4  focus starts on the SAFE answer, never on the destructive one", async () => {
  await mountConfirm({ title: "Delete this post?", confirmLabel: "Delete" });
  const active = doc().activeElement;
  assert.ok(active, "nothing received focus");
  assert.ok(
    active.hasAttribute("data-confirm-no"),
    `a thumb that was mid-scroll must land on Cancel, not on Delete (focus went to ${active.outerHTML.slice(0, 80)})`
  );
});

// ── 5. Every way out answers false; only Confirm answers true ────────────────
await check("5  Confirm answers true and runs the action", async () => {
  await mountConfirm({ title: "Delete this post?", confirmLabel: "Delete" });
  await dom.tap(yes());
  await dom.flush();
  assert.equal(answerOf(), "yes", "confirm must resolve true");
  assert.equal(sheet(), null, "the sheet must close once answered");
});

await check("5b Cancel answers false", async () => {
  await mountConfirm({ title: "Delete this post?" });
  await dom.tap(no());
  await dom.flush();
  assert.equal(answerOf(), "no");
});

await check("5c the scrim answers false", async () => {
  await mountConfirm({ title: "Delete this post?" });
  await dom.tap(doc().querySelector("[data-confirm-scrim]"));
  await dom.flush();
  assert.equal(answerOf(), "no");
});

await check("5d Escape answers false", async () => {
  await mountConfirm({ title: "Delete this post?" });
  await keyEscape();
  assert.equal(answerOf(), "no");
});

await check("5e a tap inside the sheet does NOT dismiss it (only the scrim does)", async () => {
  await mountConfirm({ title: "Delete this post?", body: "Read this first." });
  await dom.tap(doc().querySelector("[data-confirm-body]"));
  assert.ok(sheet(), "tapping the sheet's own text must not close the question");
  assert.equal(answerOf(), "pending");
  await dom.tap(no());
});

await check("5f walking away mid-question resolves false — the caller never hangs", async () => {
  let answer = "pending";
  await mountConfirm({ title: "Delete this post?" }, (ok) => {
    answer = ok ? "yes" : "no";
  });
  await closeView(); // walks away mid-question
  await dom.flush();
  assert.equal(answer, "no", "unmounting with a question outstanding must settle the promise, not leave it open");
});

// ── 6. Typed intent for the point of no return ──────────────────────────────
await check("6  requireText keeps Confirm disabled until the word matches exactly", async () => {
  await mountConfirm({
    title: "Delete your account?",
    body: "Everything is removed and any balance is forfeited.",
    confirmLabel: "Delete forever",
    requireText: "DELETE",
  });
  const input = doc().querySelector("[data-confirm-input]");
  assert.ok(input, "no [data-confirm-input] — typed intent is not being asked for");
  assert.equal(yes().disabled, true, "confirm must start disabled when typed intent is required");

  await type(input, "delete");
  assert.equal(yes().disabled, true, "lowercase must not satisfy DELETE — exact match only");
  await type(input, "DELET");
  assert.equal(yes().disabled, true, "a prefix must not satisfy the word");
  await type(input, "DELETE");
  assert.equal(yes().disabled, false, "the exact word unlocks the button");
  await dom.tap(yes());
  assert.equal(answerOf(), "yes");
  await closeView();
});

await check("6b without requireText the confirm is enabled immediately", async () => {
  await mountConfirm({ title: "Remove this product?" });
  assert.equal(yes().disabled, false);
  await closeView();
});

// ── 6b. Typed input for a reason (reports, ad rejections) ────────────────────
await check("6c usePrompt collects free text in the same sheet, null on cancel", async () => {
  const PromptHarness = () => {
    const promptText = usePrompt();
    const [out, setOut] = useState("pending");
    return React.createElement(
      "div",
      null,
      React.createElement(
        "button",
        {
          id: "ask",
          type: "button",
          onClick: async () => {
            const reason = await promptText({
              title: "Why are you reporting this?",
              field: { label: "Reason", placeholder: "spam, harassment, scam, harmful", minLength: 3 },
            });
            setOut(reason === null ? "cancelled" : reason);
          },
        },
        "ask"
      ),
      React.createElement("span", { id: "out" }, out)
    );
  };
  await closeView();
  currentView = await dom.mount(React.createElement(ConfirmProvider, null, React.createElement(PromptHarness)));
  await dom.tap(doc().querySelector("#ask"));
  const input = doc().querySelector("[data-confirm-input]");
  assert.ok(input, "no [data-confirm-input] for the reason");
  assert.ok(input.getAttribute("placeholder") || "", "the field should show what a good answer looks like");
  assert.equal(yes().disabled, true, "minLength must gate an empty reason");
  await type(input, "sc");
  assert.equal(yes().disabled, true, "a 2-char reason must not pass a minLength of 3");
  await type(input, "scam offer");
  assert.equal(yes().disabled, false);
  await dom.tap(yes());
  await dom.flush();
  assert.equal(doc().querySelector("#out").textContent, "scam offer");

  await dom.tap(doc().querySelector("#ask"));
  await keyEscape();
  await dom.flush();
  assert.equal(doc().querySelector("#out").textContent, "cancelled", "Escape must answer null, not an empty string");
  await closeView();
});

const ToastHarness = ({ calls }) => {
  const showToast = useToast();
  return React.createElement(
    "div",
    null,
    React.createElement(
      "button",
      {
        id: "plain",
        type: "button",
        onClick: () => showToast("Post deleted"),
      },
      "plain"
    ),
    React.createElement(
      "button",
      {
        id: "undoable",
        type: "button",
        onClick: () =>
          showToast("Showing you less like this from Ada", {
            action: { label: "Undo", onClick: () => calls.push("undo") },
          }),
      },
      "undoable"
    )
  );
};

const mountToast = async (calls) => {
  await closeView();
  currentView = await dom.mount(
    React.createElement(ToastProvider || "div", null, React.createElement(ToastHarness, { calls }))
  );
  return currentView;
};

await check("7  a plain toast renders its message", async () => {
  await mountToast([]);
  await dom.tap(doc().querySelector("#plain"));
  const t = doc().querySelector("[data-toast]");
  assert.ok(t, "no [data-toast] rendered");
  assert.ok(/Post deleted/.test(t.textContent), `toast text missing: ${t.textContent}`);
  assert.equal(doc().querySelector("[data-toast-action]"), null, "a toast with no action shows no action button");
});

await check("7b an undoable toast shows the action and fires it exactly once", async () => {
  const calls = [];
  await mountToast(calls);
  await dom.tap(doc().querySelector("#undoable"));
  const action = doc().querySelector("[data-toast-action]");
  assert.ok(action, "no [data-toast-action] — Undo is not reachable");
  assert.ok(/Undo/.test(action.textContent), `action label missing: ${action.textContent}`);
  const m = /min-h-\[(\d+)px\]/.exec(action.className);
  assert.ok(m, `the Undo target needs an explicit min-h-[Npx]: ${action.className}`);
  assert.ok(Number(m[1]) >= 36, `Undo is ${m[1]}px tall — too small to hit on a handset`);
  await dom.tap(action);
  assert.deepEqual(calls, ["undo"], "Undo must fire once");
  assert.equal(doc().querySelector("[data-toast]"), null, "the toast must clear once its action is taken");
});

await check("7c an undoable toast outlives a plain one (time to reach Undo)", async () => {
  assert.ok(/durationMs/.test(toastSrc), "ToastLayer must expose a per-toast duration");
  const plain = /DEFAULT_MS\s*=\s*(\d+)/.exec(toastSrc);
  const undo = /ACTION_MS\s*=\s*(\d+)/.exec(toastSrc);
  assert.ok(plain && undo, "ToastLayer must name its two durations (DEFAULT_MS, ACTION_MS)");
  assert.ok(Number(undo[1]) > Number(plain[1]), `undo window ${undo[1]}ms must exceed the plain ${plain[1]}ms`);
  assert.ok(Number(undo[1]) >= 5000, `an Undo window under 5s is not reachable on a handset (got ${undo[1]}ms)`);
});

// ── 8. "See less like this" is reversible end to end ─────────────────────────
await check("8  DELETE /api/feed/feedback exists and clears the ledger row", async () => {
  assert.ok(/export async function DELETE/.test(feedbackRoute), "the feedback route has no DELETE handler");
  const del = fnBody(feedbackRoute, "DELETE") || "";
  has(del, "DELETE FROM feed_feedback");
  assert.ok(/getCurrentUser/.test(del), "the DELETE must authenticate");
  assert.ok(/post_id/.test(del), "the DELETE must take the post it is undoing");
  assert.ok(/user_id/.test(del), "it must only ever clear the caller's own row");
});

await check("8b the client wires Undo to that DELETE and puts the post back", async () => {
  const body = fnBody(appSrc, "seeLessLikeThis");
  assert.ok(body, "seeLessLikeThis not found");
  has(body, "action:");
  has(body, "Undo");
  has(body, "method: \"DELETE\"");
  // The post has to come back, not just the ledger row.
  assert.ok(
    /setPosts\(/.test(body) && /prev/.test(body),
    "Undo must restore the post into the feed state it was filtered out of"
  );
});

// ── 9. Every destructive site is guarded ────────────────────────────────────
const GUARDED = [
  ["ElskuApp.tsx", appSrc, "handleDeletePost", "delete a post"],
  ["ElskuApp.tsx", appSrc, "endMyAd", "end an ad campaign"],
  ["ElskuApp.tsx", appSrc, "confirmDeleteAccount", "delete the account"],
  ["WhatsAppChat.tsx", chatSrc, "blockPeer", "block a person"],
  ["StoreModal.tsx", storeSrc, "removeProduct", "pull a product from a store"],
  ["GroupInfoSheet.tsx", groupSrc, "deleteGroup", "delete a group for everyone"],
  ["EventModal.tsx", eventSrc, "refundMine", "refund a ticket"],
  ["EventModal.tsx", eventSrc, "adminAct", "cancel an event"],
  ["GroupEventManager.tsx", groupEventSrc, "act", "cancel a group event"],
  ["GroupPollManager.tsx", pollSrc, "act", "cancel a poll"],
  ["GroupQuizManager.tsx", quizSrc, "act", "cancel a quiz"],
];

for (const [file, src, name, what] of GUARDED) {
  await check(`9  ${what} asks first (${file} → ${name})`, async () => {
    const body = fnBody(src, name);
    assert.ok(body, `${name} not found in ${file}`);
    assert.ok(
      /(?:await\s+)?confirm\s*\(\s*\{/.test(body),
      `${file}:${name} does not route through the app's own confirm sheet — ${what} can still fire on one tap`
    );
    assert.ok(!/window\s*\.\s*confirm/.test(body), `${file}:${name} still uses the native window.confirm`);
  });
}

await check("9b account deletion demands typed intent (the point of no return)", async () => {
  const body = fnBody(appSrc, "confirmDeleteAccount");
  assert.ok(body, "confirmDeleteAccount not found");
  has(body, "requireText");
});

await check("9c report reason is collected in the app, not by window.prompt", async () => {
  const body = fnBody(appSrc, "handleReport");
  assert.ok(body, "handleReport not found");
  assert.ok(!/window\s*\.\s*prompt/.test(body), "the report reason must not use window.prompt");
});

// ── 10. Composition: the provider contains its own clicks ────────────────────
await check("10  the provider's full-screen root contains its own clicks (overlay invariant A)", async () => {
  const m = /className="fixed inset-0[^"]*"[\s\S]{0,200}?onClick=\{\(e\)\s*=>\s*e\.stopPropagation\(\)\}/.exec(
    confirmSrc
  );
  assert.ok(
    m,
    "ConfirmSheet's fixed inset-0 root must stopPropagation — a confirm tap must never reach the sheet behind it"
  );
});

await check("10b the provider is mounted at the app root, so every surface can reach it", async () => {
  assert.ok(/<ConfirmProvider>/.test(appSrc), "ElskuApp must wrap the tree in <ConfirmProvider>");
  assert.ok(/<ToastProvider>/.test(appSrc), "ElskuApp must wrap the tree in <ToastProvider>");
  assert.ok(/useConfirm\(\)/.test(appSrc), "the shell must consume useConfirm, not reimplement it");
  assert.ok(/useConfirm\(\)/.test(chatSrc), "the chat pane must consume useConfirm");
  assert.ok(/useConfirm\(\)/.test(storeSrc), "the store must consume useConfirm");
});

await check("10c the toast keeps the position and z-index the app had", async () => {
  assert.ok(/fixed/.test(toastSrc) && /bottom-20/.test(toastSrc), "toast must stay above the bottom nav on a phone");
  assert.ok(/z-\[?(\d+)/.test(toastSrc), "toast must stay layered");
});

// ── 11. Motion is honest about motion ────────────────────────────────────────
await check("11  the sheet rises, and reduced-motion gets no ride", async () => {
  assert.ok(/animate-sheet-up|animate-confirm/.test(confirmSrc), "the sheet should rise like the action sheet does");
  const css = readIf("../src/app/globals.css");
  assert.ok(/prefers-reduced-motion/.test(css), "globals.css must still carry the reduced-motion kill switch");
});

// ── 12. Moderation lives in the admin panel, not in the member's menu ────────
//
// The fence added the last time this was touched was the wrong answer to a real
// complaint. "Why am I seeing delete post for a post that is not my own?" was
// not asking for the row to be labelled better — it was saying a moderation
// power does not belong in the surface a person uses as an ordinary member.
// Fencing it under a "Moderation" header still left an act of staff power one
// tap away from the thumb that opens a post menu while scrolling the feed.
// The instruction that settles it: **all admin activity happens in the admin
// panel, not when I am using it as a normal user.**
//
// So the member menu loses the row entirely. And the admin panel — which could
// resolve a report but had NO way to remove the reported content, despite
// reports.act promising exactly that in its own capability hint — gains the
// removal where moderation belongs: on the report, in the queue, behind its own
// confirmation. Removing the menu row without building that first would have
// left moderators able to close reports while the offending post stayed up.
const postMenuRegion = () => {
  const at = appSrc.indexOf('title="Post options"');
  assert.ok(at >= 0, "the post options sheet is gone — this pin is blind");
  const end = appSrc.indexOf("data-post-why", at);
  assert.ok(end > at, "could not find the end of the post menu region");
  // Whole-line comments go: the block explaining *why* a staff row is not here
  // has to be able to name the capability without tripping the pin. What is
  // left is code, which is what the pin is about.
  return appSrc
    .slice(at, end)
    .split("\n")
    .filter((line) => !/^\s*\/\//.test(line))
    .join("\n");
};

await check("12  the member post menu carries no staff power at all", async () => {
  const menu = postMenuRegion();
  assert.ok(menu.length > 300, "the post menu region looks empty — the pin is blind");
  assert.ok(
    !/canDo\(/.test(menu),
    "no staff capability may gate a row in the menu a member uses as a member"
  );
  assert.ok(!/reports\.act/.test(menu), "reports.act must not reach the member post menu");
  assert.match(
    menu,
    /me\?\.id === post\.author_id/,
    "the delete row must be gated to your own post, full stop"
  );
  assert.ok(!/\|\|\s*canDo/.test(menu), "and not widened by any grant");
});

await check("12b the member UI offers no content removal anywhere", async () => {
  assert.ok(!/Remove post as moderator/i.test(appSrc), "the fenced moderation row must be gone");
  assert.ok(!/group: "Moderation"/.test(appSrc), "and the fence it needed with it");
});

await check("12c your own delete keeps its plain label and still asks first", async () => {
  const menu = postMenuRegion();
  assert.match(menu, /label: "Delete post"/, "the author's own row keeps the plain label");
  const body = fnBody(appSrc, "handleDeletePost");
  assert.ok(body, "handleDeletePost not found");
  assert.match(body, /confirm\(\s*\{/, "it must still ask before deleting");
  assert.match(body, /Delete this post\?/, "with the author's own question");
  assert.ok(
    !/moderat/i.test(body),
    "handleDeletePost is the author's housekeeping now — no moderation branch, no moderation words"
  );
});

await check("12d the admin panel owns removal: the queue can remove the reported content", async () => {
  // The console, not the feed. Everything from the admin view marker down is
  // the panel; the removal must live in there and nowhere above it.
  const adminAt = appSrc.indexOf('view === "admin"');
  assert.ok(adminAt >= 0, "could not find the admin console region");
  const adminRegion = appSrc.slice(adminAt);
  const at = adminRegion.indexOf('data-admin-remove');
  assert.ok(at >= 0, "the admin queue has no way to remove reported content");
  const button = adminRegion.slice(Math.max(0, at - 420), at + 300);
  assert.match(
    button,
    /canDo\("reports\.act"\)/,
    "the removal button must be gated to the capability that owns it"
  );
  assert.match(button, /handleRemoveReported/, "and must go through the console's own removal handler");

  const handler = fnBody(appSrc, "handleRemoveReported");
  assert.ok(handler, "handleRemoveReported not found");
  assert.match(handler, /confirm\(\s*\{/, "removal is irreversible, so the console must ask first");
  assert.match(handler, /action: "remove_content"/, "and call the admin lever, not a member endpoint");
  assert.match(handler, /audit log/i, "the dialogue must say the act is attributed");
  // The one call site is the queue's button. If a member surface ever grows
  // another, this is the tripwire.
  const calls = adminRegion.split("handleRemoveReported(").length - 1;
  const callsBefore = appSrc.slice(0, adminAt).split("handleRemoveReported(").length - 1;
  assert.equal(calls, 1, "the console should have exactly one removal call site");
  assert.equal(callsBefore, 0, "no member surface may call the removal handler");

  const route = readIf("../src/app/api/admin/route.ts");
  assert.match(
    route,
    /remove_content:\s*"reports\.act"/,
    "the route must gate the action in its one permission table, not per-branch"
  );
  // The lever maps a report's kind onto a table and deletes the row, letting
  // foreign keys take the children (a post's comments and likes, a
  // conversation's members and messages).
  assert.match(route, /DELETE FROM \$\{table\}/, "it must delete the row it identified");
  for (const kind of ["posts", "comments", "messages", "conversations", "media_assets"]) {
    assert.match(route, new RegExp(`"${kind}"`), `a reported ${kind} row must be reachable by the lever`);
  }
  // The existence check selects what each table actually has — media_assets has
  // a storage_path and no media_url, the others the reverse — so the pin names
  // both branches rather than one literal.
  assert.match(
    route,
    /NULL as media_url, storage_path FROM media_assets WHERE id = \?/,
    "and it must check the row exists first, media branch"
  );
  assert.match(
    route,
    /media_url, NULL as storage_path FROM \$\{table\} WHERE id = \?/,
    "and it must check the row exists first, the other four tables"
  );
  assert.match(route, /status: 404/, "claiming success for content that was already gone would be a lie");
  assert.match(route, /logAudit\(user\.id, "admin\.remove_content"/, "every removal attributed in the audit log");
});

await check("12e the fence is gone with the row that needed it — no dead API", async () => {
  const sheetSrc2 = readIf("../src/components/ActionSheet.tsx");
  assert.ok(
    !/group\?:/.test(sheetSrc2),
    "ActionSheet's group field existed for exactly one row; with the row gone the API must go too"
  );
  assert.ok(!/data-sheet-group/.test(sheetSrc2), "and its markup with it");
});

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
