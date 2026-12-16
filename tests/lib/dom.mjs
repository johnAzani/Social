// A real DOM for suites that have to prove BEHAVIOUR, not markup.
//
// Why this exists: a phone reported that tapping Save in the crop editor "just
// closed the editor" with no explanation. Source regexes proved the words were
// in the file; a server-render of the editor in isolation proved it draws a red
// alert. Both were true and both shipped the bug, because the failure was in how
// two real components compose — the editor sat inside the profile sheet's
// click-to-dismiss backdrop, so the Save tap bubbled up and unmounted the sheet
// along with the alert it had just set. Only a real DOM with real event bubbling
// can see that. See docs/ENGINEERING.md rule 9 and tests/crop-refusal-dom.mjs.
//
// jsdom does no layout and ships no canvas, no ResizeObserver, no object URLs
// and no image decoding. Those are platform gaps, not app behaviour, so they are
// stubbed here once. Every stub stays deliberately dumb: none of them may decide
// the outcome a suite is checking. If a suite needs a stub to make a decision,
// it is testing the stub.
//
// Usage:
//   const dom = await createDom();                 // globals installed
//   dom.stubFetch(async (url, init) => ({ ok: false, status: 403, body: { error: "…" } }));
//   const view = await dom.mount(React.createElement(Thing, props));
//   await dom.tap(view.container.querySelector("button"));
//   assert.ok(view.container.textContent.includes("…"));
//   await view.unmount();
import { JSDOM } from "jsdom";

const GLOBAL_KEYS = [
  "window", "document", "navigator", "HTMLElement", "HTMLInputElement", "HTMLCanvasElement",
  "Element", "Node", "Event", "MouseEvent", "TouchEvent", "File", "Blob", "FormData",
  "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame",
];

const define = (key, value) => {
  if (value === undefined) return;
  Object.defineProperty(globalThis, key, { value, writable: true, configurable: true });
};

/**
 * Install a jsdom window as the global environment and hand back the helpers a
 * suite needs. Call it BEFORE importing react-dom/client or any component: the
 * module graph expects `document` to exist by the time it renders.
 */
export async function createDom({
  url = "https://elsku.test/",
  // jsdom reports every element as 0×0. A phone-shaped rect keeps measuring
  // effects from concluding "the screen is not ready" and bailing out early.
  rect = { width: 390, height: 430 },
} = {}) {
  const dom = new JSDOM("<!doctype html><html><body></body></html>", { url, pretendToBeVisual: true });
  const { window } = dom;
  for (const key of GLOBAL_KEYS) define(key, window[key]);
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;

  const RECT = { x: 0, y: 0, top: 0, left: 0, right: rect.width, bottom: rect.height, ...rect, toJSON: () => ({}) };
  window.Element.prototype.getBoundingClientRect = () => ({ ...RECT });

  class StubResizeObserver { observe() {} unobserve() {} disconnect() {} }
  define("ResizeObserver", StubResizeObserver);
  window.ResizeObserver = StubResizeObserver;

  // Both URL objects: components reach for the global one, and node's
  // createObjectURL rejects a jsdom File where the browser would accept it.
  for (const target of [window.URL, globalThis.URL]) {
    target.createObjectURL = () => "blob:stub";
    target.revokeObjectURL = () => {};
  }

  // A 2D context that records nothing and refuses nothing: pixels are never
  // what a composition suite is checking.
  const STUB_CTX = new Proxy({}, {
    get: (_t, prop) => (prop === "fillStyle" ? "#000" : () => {}),
    set: () => true,
  });
  window.HTMLCanvasElement.prototype.getContext = () => STUB_CTX;
  window.HTMLCanvasElement.prototype.toBlob = function toBlob(cb) {
    cb(new window.Blob(["stub-bytes"], { type: "image/jpeg" }));
  };

  class StubImage {
    constructor() {
      this.width = 1200;
      this.height = 900;
      this.naturalWidth = 1200;
      this.naturalHeight = 900;
      this.onload = null;
      this._src = "";
    }
    get src() { return this._src; }
    set src(value) {
      this._src = value;
      setTimeout(() => this.onload && this.onload(), 0);
    }
  }
  define("Image", StubImage);
  window.Image = StubImage;

  const React = (await import("react")).default;
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");

  const calls = [];
  const respond = (body, ok = true, status = 200) => ({ ok, status, json: async () => body });

  /**
   * Install fetch. `handler(url, init)` returns either a Response-ish object or
   * `{ body, ok, status }`; every call is recorded on `dom.calls`.
   */
  const stubFetch = (handler) => {
    calls.length = 0;
    define("fetch", async (input, init) => {
      const url = String(input && input.url ? input.url : input);
      calls.push({ url, method: (init && init.method) || "GET", init });
      const out = await handler(url, init);
      if (out && typeof out.json === "function") return out;
      return respond(out?.body ?? {}, out?.ok ?? true, out?.status ?? 200);
    });
    return calls;
  };

  const flush = async (ms = 25) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };

  /** A real click: bubbles, cancelable, and dispatched on the node itself. */
  const tap = async (el, { bubbles = true } = {}) => {
    if (!el) throw new Error("tap() was handed nothing — the element is not in the DOM");
    await act(async () => {
      el.dispatchEvent(new window.MouseEvent("click", { bubbles, cancelable: true, view: window }));
    });
    await flush();
  };

  const mount = async (element) => {
    const container = window.document.createElement("div");
    window.document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => { root.render(element); });
    await flush();
    return {
      container,
      root,
      get text() { return container.textContent; },
      q: (sel) => container.querySelector(sel),
      qa: (sel) => [...container.querySelectorAll(sel)],
      /** The button whose visible label matches — labels are the contract a finger meets. */
      button: (labelRe) =>
        [...container.querySelectorAll("button")].find((b) => labelRe.test(b.textContent || "")) || null,
      render: async (next) => { await act(async () => { root.render(next); }); await flush(); },
      unmount: async () => { await act(async () => { root.unmount(); }); container.remove(); },
    };
  };

  return { window, document: window.document, React, act, createRoot, mount, tap, flush, stubFetch, calls, respond };
}
