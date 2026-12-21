// Mount the actual new-status composer and verify the empty prompt and the
// text typed into it keep the requested centered starting position.
//
// Run: npm run test:story-text-layout-dom

import assert from "node:assert/strict";
import { register } from "node:module";
import { createDom } from "./lib/dom.mjs";

register("./lib/tsx-loader.mjs", import.meta.url);

const dom = await createDom({ rect: { width: 390, height: 430 } });
const { React, act, flush, mount, stubFetch, window } = dom;
const { ConfirmProvider } = await import("../src/components/ConfirmSheet.tsx");
const { StoryCreateModal } = await import("../src/components/ElskuApp.tsx");
stubFetch(async () => ({ body: {} }));

const view = await mount(
  React.createElement(
    ConfirmProvider,
    null,
    React.createElement(StoryCreateModal, {
      dark: false,
      story: null,
      me: { id: "owner", username: "owner", display_name: "Status Owner", avatar_url: "" },
      onClose: () => {},
      onCreated: () => {},
    })
  )
);

const check = async (label, fn) => {
  try {
    await fn();
    console.log(`  ok  ${label}`);
  } catch (err) {
    console.log(`  FAIL  ${label}\n        ${err.message}`);
    throw err;
  }
};

await check("the empty canvas is centered, keeps editing selection, and hides its formatting tools", async () => {
  const input = view.container.querySelector('textarea[placeholder="Type your status..."]');
  assert.ok(input, "empty status composer should show its prompt");
  assert.equal(input.style.left, "50%");
  assert.equal(input.style.top, "50%");
  assert.ok(input.classList.contains("select-text"), "the editable status field must keep native text selection");
  assert.ok(!input.classList.contains("select-none"), "the editing field must not inherit canvas selection suppression");
  assert.equal(input.getAttribute("rows"), "1", "the field starts as one line so a highlight has no empty rows to paint");
  assert.equal(view.container.querySelector('[role="toolbar"][aria-label="Text formatting"]'), null, "formatting controls start hidden");
  const textTools = view.container.querySelector('button[aria-label="Text tools"]');
  assert.equal(textTools.getAttribute("aria-expanded"), "false", "side access reports its collapsed state");
  const inputContextMenu = new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true });
  input.dispatchEvent(inputContextMenu);
  assert.equal(inputContextMenu.defaultPrevented, false, "editable text must retain Android's select/copy menu");
  const canvasContextMenu = new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true });
  view.container.querySelector("form").dispatchEvent(canvasContextMenu);
  assert.equal(canvasContextMenu.defaultPrevented, true, "non-editable canvas controls still suppress the long-press menu");
});

await check("typing and switching to arrange mode keeps the new status centered", async () => {
  const input = view.container.querySelector('textarea[placeholder="Type your status..."]');
  const setValue = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set;
  await act(async () => {
    setValue.call(input, "Happy birthday");
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  await flush();
  assert.equal(input.value, "Happy birthday");

  const textTools = view.container.querySelector('button[aria-label="Text tools"]');
  await dom.tap(textTools);
  assert.ok(view.container.querySelector('[role="radiogroup"][aria-label="Text styles"]'), "type presets appear only after opening the side tool");
  await dom.tap(view.container.querySelector('button[aria-label="Move text"]'));
  const preview = view.container.querySelector('[aria-label^="Status text. Drag"]');
  assert.ok(preview, "arranging mode should render the typed text");
  assert.equal(preview.style.left, "50%");
  assert.equal(preview.style.top, "50%");
  assert.ok(preview.classList.contains("select-none"), "arranged text should not be selectable as page content");
  const contextMenu = new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true });
  preview.dispatchEvent(contextMenu);
  assert.equal(contextMenu.defaultPrevented, true, "the arranged text must suppress Android's selection menu too");
});

await view.unmount();
console.log("\n2/2 story-text-layout DOM checks passed");
