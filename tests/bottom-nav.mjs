// The bottom bar: five destinations, on a phone, signed in or not.
//
// This suite exists because the bar grew a sixth item into a `grid grid-cols-5` —
// Settings ("You" when signed out) was added by #167 — so on a phone every tab was
// squeezed into a fifth of the width with a sixth squeezed in beside it. The visible
// symptom is the layout; the contract behind it is simpler:
//
//   * the bar is a **five**-slot grid and holds exactly five items, so nothing is
//     ever crushed against the edge;
//   * its destinations are Home, Search, create, Shorts, Chat — the set the app had
//     before, and none of them is Settings or Profile;
//   * both of those stay reachable elsewhere on a phone: Profile from the header
//     avatar, Settings from Profile → Settings (and from the desktop sidebar). The
//     removal must not strand them.
//
// Rendering is `react-dom/server` on the real `ElskuApp` (see tests/lib/tsx-loader.mjs),
// so this is the markup a phone receives, not the source. `fetch` is stubbed to answer
// the one request the shell makes before its first paint, and nothing about the
// component is mocked.
import assert from "node:assert/strict";
import { register } from "node:module";

register("./lib/tsx-loader.mjs", import.meta.url);

const React = (await import("react")).default;
const { renderToStaticMarkup } = await import("react-dom/server");

// ── the shell's one startup request ──────────────────────────────────────────
// `/api/auth/me` decides signed-in / signed-out. Everything else in the shell is
// fetched in effects, which never run during a server render — so one stub is enough
// and no component is replaced.
const ME = {
  id: "usr_nav",
  username: "navtester",
  display_name: "Nav Tester",
  avatar_url: "",
  role: "user",
  notify_enabled: 1,
  policy_accepted_version: "2026-01",
};

globalThis.fetch = async (url) => {
  const path = String(url);
  const body = path.includes("/api/auth/me")
    ? { user: ME, policy_version: "2026-01" }
    : path.includes("/api/notifications")
    ? { notifications: [], unread: 0 }
    : path.includes("/api/conversations")
    ? { conversations: [] }
    : { posts: [], users: [] };
  return { ok: true, status: 200, headers: new Map(), json: async () => body, text: async () => JSON.stringify(body) };
};

const ElskuApp = (await import("../src/components/ElskuApp.tsx")).default;
const { readFile } = await import("node:fs/promises");
const appSource = await readFile(new URL("../src/components/ElskuApp.tsx", import.meta.url), "utf8");

let checks = 0;
let failures = 0;
const check = (label, fn) => {
  checks += 1;
  try {
    fn();
    console.log(`  ok  ${label}`);
  } catch (err) {
    failures += 1;
    console.log(`  FAIL  ${label}\n        ${err.message}`);
  }
};

// `useState` only seeds from its initialiser during a render, but the shell reads some
// of them from `window` (the trend country). Server-side those reads are guarded; give
// it the few globals it touches so nothing throws for the wrong reason.
globalThis.window = globalThis.window || { localStorage: { getItem: () => null, setItem: () => {} }, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };

const html = renderToStaticMarkup(React.createElement(ElskuApp));

/** Everything inside the mobile bottom bar, and nothing else. */
function bottomBar(markup) {
  const start = markup.indexOf('fixed bottom-0 inset-x-0');
  assert.ok(start > -1, "no fixed bottom bar in the rendered markup");
  const navStart = markup.lastIndexOf("<nav", start);
  const navEnd = markup.indexOf("</nav>", start);
  assert.ok(navEnd > -1, "the bottom bar is not closed");
  const bar = markup.slice(navStart, navEnd);
  return {
    markup: bar,
    grid: (bar.match(/class="([^"]*\bgrid-cols-\d+\b[^"]*)"/) || [])[1] || "",
    items: [...bar.matchAll(/<(?:button|a)\b[^>]*?>([\s\S]*?)<\/(?:button|a)>/g)].map((m) =>
      // The label is the text of the item; icons are empty svgs.
      m[1].replace(/<[^>]+>/g, "").trim()
    ),
  };
}

try {
  console.log("The mobile bottom bar");

  const bar = bottomBar(html);

  check("the bar renders", () => assert.ok(bar.markup.length > 0));

  check("the grid has as many columns as it has items", () => {
    const cols = Number((bar.grid.match(/grid-cols-(\d+)/) || [])[1]);
    assert.ok(cols > 0, `no grid column count in ${JSON.stringify(bar.grid)}`);
    assert.equal(
      cols,
      bar.items.length,
      `grid-cols-${cols} with ${bar.items.length} items (${JSON.stringify(bar.items)}) — every item is squeezed narrower than its column`
    );
  });

  check("the bar holds exactly five items", () => {
    assert.equal(bar.items.length, 5, `found ${JSON.stringify(bar.items)}`);
  });

  check("there is no Settings item in the bottom bar", () => {
    assert.ok(!/Settings/.test(bar.markup), "the bottom bar still offers Settings");
  });

  check("there is no Profile / You item in the bottom bar", () => {
    assert.ok(!/>You</.test(bar.markup), "the bottom bar still offers a You/Profile entry");
    assert.ok(!/Profile/.test(bar.markup), "the bottom bar still offers a Profile entry");
  });

  check("the five destinations are Home, Search, create, Shorts, Chat", () => {
    const names = bar.items.map((t) => t.replace(/\s+/g, " ").trim());
    // The create button carries only an icon and `aria-label="Create post"`.
    assert.deepEqual(names, ["Home", "Search", "", "Shorts", "Chat"], `items are ${JSON.stringify(names)}`);
  });

  check("the Chat tab wears the unread count — but not on top of the list itself", () => {
    // Server render has no unread (effects never run), so the bar stays clean
    // here; the pins below are the contract for the client.
    assert.ok(!bar.markup.includes("data-nav-unread"), "an unread badge rendered with zero unread");
    assert.match(appSource, /data-nav-unread/, "the Chat tab never shows unread messages");
    assert.match(appSource, /navUnread > 9 \? "9\+" : navUnread/, "the count is unbounded inside a 15px pill");
    assert.match(
      appSource,
      /item\.id === "messages" && !\(view === "messages" && !activeConvId\)/,
      "the badge must hide exactly when the chat list is the screen showing"
    );
    assert.match(appSource, /totalUnreadMessages = conversations\.reduce/, "the count is invented, not summed");
  });

  check("the create button is still the middle slot, with its label", () => {
    const labels = [...bar.markup.matchAll(/aria-label="([^"]+)"/g)].map((m) => m[1]);
    assert.ok(labels.includes("Create post"), `aria-labels are ${JSON.stringify(labels)}`);
    const order = bar.items.map((t) => t.trim());
    assert.equal(order.indexOf(""), 2, "the icon-only item is no longer in the middle");
  });

  // ── the removal must not strand Settings or Profile on a phone ─────────────
  //
  // A server render is always the *signed-out* shell: `me` is fetched in an effect, and
  // effects do not run here. That is the state this suite can see, so the signed-out
  // contract is asserted on markup — and the signed-in paths are asserted on the source
  // that renders them, labelled as such rather than dressed up as a render test.
  check("signed out, the header still renders an identity slot", () => {
    // `meResolved` is false on the server, so the header shows its neutral placeholder
    // rather than "Sign in" — by design (a refresh must not flash "signed out" at a
    // signed-in user). What matters here is that removing the nav item did not also
    // remove the control; the avatar branch itself is asserted below.
    const header = html.slice(html.indexOf("<header"), html.indexOf("</header>"));
    assert.ok(header.length > 0, "no header in the shell");
    assert.match(header, /aria-hidden="true"/, "the header's identity slot is gone entirely");
  });

  check("a signed-in phone can still reach Profile from the header avatar", () => {
    // Source, not markup: this branch never renders in a server render (see above).
    assert.match(
      appSource,
      /onClick=\{\(\) => openProfile\(me\.username\)\}[\s\S]{0,400}<Avatar/,
      "the header no longer links the identity control to the signed-in user's profile"
    );
  });

  check("Settings is still reachable from the profile page", () => {
    // The owner-only block on a profile carries the Settings button; the two halves are
    // checked separately because the JSX between them is long.
    const owner = appSource.indexOf("me?.id === profileData.id");
    assert.ok(owner > -1, "the profile page lost its owner-only actions");
    const block = appSource.slice(owner, owner + 1200);
    assert.match(block, /setView\("settings"\)/, "the profile page no longer opens Settings");
    assert.match(block, /Settings/, "the profile page no longer labels a Settings button");
  });

  check("the desktop sidebar still offers Settings", () => {
    assert.ok(
      appSource.includes('...(me ? [{ id: "settings", label: "Settings", icon: Settings }] : [])'),
      "the desktop sidebar lost its Settings entry"
    );
  });
} finally {
  delete globalThis.fetch;
}

console.log(`\n${checks - failures}/${checks} bottom-nav checks passed`);
if (failures > 0) process.exit(1);
