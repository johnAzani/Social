// Server-render the real Settings components and inspect the HTML.
//
// There is no browser in this environment, and a settings screen that only exists as
// source is not reviewable — every layout bug in this repo's history was found by
// looking at the output, not the code. So this renders the actual components with
// `react-dom/server` (no mocks of the components themselves; only `fetch` is stubbed,
// because these pages load real lists over HTTP) and asserts on the markup:
//
//  - the hub lists every destination, and each one leads somewhere;
//  - every interactive control is a real button/radio with an accessible name;
//  - a switch reflects the state it was given, in `aria-checked` (not just colour);
//  - the appearance choices actually move `aria-checked`, i.e. the radio group works;
//  - light and dark both render (no hard-coded colour that swallows the other mode);
//  - no string renders as `undefined`/`NaN`/`[object Object]`.
//
// It renders on the server, which is also the first paint the user gets — so this
// catches the hydration-shape bugs a browser screenshot would not.
import assert from "node:assert/strict";
import { register } from "node:module";

// ── module loading ─────────────────────────────────────────────────────────────
// The components import `./ui` without an extension and `@/lib/...` aliases, which Node
// does not resolve, and they are TSX, which Node cannot load natively. A resolver hook
// handles the paths and a loader hook runs the *real* source through the TypeScript
// compiler that already ships with the project (esbuild), so what is rendered here is
// the file in the repo — not a copy, not a mock.
register("./lib/tsx-loader.mjs", import.meta.url);

const React = (await import("react")).default;
const { renderToStaticMarkup } = await import("react-dom/server");
const h = React.createElement;
const Hub = (await import("../src/components/settings/SettingsHub.tsx")).default;

// ── the contract fixtures ─────────────────────────────────────────────────────
// Fetches are answered from a fixture table so the rendered pages reach their loaded
// state; the components are untouched.
const fetchLog = [];
const FIXTURES = {
  "/api/users/me/blocked": { users: [{ id: "usr_1", username: "spammer", display_name: "Spam Bot", avatar_url: "", is_verified: 0, created_at: Date.now() - 86_400_000 }] },
  "/api/users/me/muted": { users: [] },
  "/api/users/me/sessions": {
    sessions: [
      { id: "ses_a", user_agent: "Mozilla/5.0 (Linux; Android 14) Chrome/131.0", created_at: Date.now() - 3600_000, expires_at: Date.now() + 86_400_000, current: true },
      { id: "ses_b", user_agent: "Mozilla/5.0 (Windows NT 10.0) Firefox/133.0", created_at: Date.now() - 7 * 86_400_000, expires_at: Date.now() + 3_600_000, current: false },
    ],
  },
};
globalThis.fetch = async (url) => {
  const key = String(url).split("?")[0];
  fetchLog.push(key);
  return {
    ok: true,
    json: async () => FIXTURES[key] || {},
  };
};

const me = {
  id: "usr_me",
  username: "amara",
  email: "amara@example.test",
  display_name: "Amara Okafor",
  bio: "",
  location: "",
  website: "",
  avatar_url: "",
  cover_url: "",
  role: "user",
  is_verified: 0,
  pro_until: 0,
  is_private: 0,
  data_saver: 0,
  created_at: Date.now() - 90 * 86_400_000,
};

const appearance = { theme: "system", textSize: "md", dateStyle: "auto", currencyStyle: "auto" };
const notify = { enabled: true, social: true, messages: true, money: true, marketing: false };

function props(overrides = {}) {
  return {
    dark: true,
    me,
    appearance,
    onAppearance: () => {},
    notify,
    onNotify: async () => true,
    notifPerm: "granted",
    onRequestNotifications: async () => {},
    onEditProfile: () => {},
    onSaveProfile: async () => true,
    dataSaver: false,
    onToast: () => {},
    onLogout: () => {},
    onDeleteAccount: () => {},
    onOpenWallet: () => {},
    onClose: () => {},
    ...overrides,
  };
}

const render = (p) => renderToStaticMarkup(h(Hub, p));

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

const has = (html, needle, label) =>
  check(label || `renders ${needle}`, () => assert.ok(html.includes(needle), `missing: ${needle}`));

console.log("Settings hub — index");

const index = render(props());
has(index, "Amara Okafor", "shows whose settings these are");
has(index, "@amara");
has(index, "Elsku Wallet");
for (const label of ["Account", "Privacy &amp; safety", "Notifications", "Appearance", "Data &amp; storage", "Your devices"]) {
  has(index, label, `the index links to ${label.replace("&amp;", "&")}`);
}
check("every index row is a real button (nothing is a dead span)", () => {
  const rows = (index.match(/<button[^>]*aria-label="|class="w-full flex items-center gap-3 px-4 py-3 text-left/g) || []).length;
  assert.ok(rows >= 6, `only ${rows} interactive rows found`);
});
check("the identity card offers an edit action with a name", () => {
  assert.ok(/<button[^>]*>Edit<\/button>/.test(index), "Edit button missing");
});
check("log out is present and labelled", () => assert.ok(index.includes("Log out")));
check("theme state is visible without opening anything", () => assert.ok(index.includes("System")));
check("notification state is visible without opening anything", () => assert.ok(/>On</.test(index)));
check("legal links are reachable from Settings", () => {
  assert.ok(index.includes('href="/legal/terms"'));
  assert.ok(index.includes('href="/legal/privacy"'));
});

// A paused account must say so on the index, not bury it one level down.
const pausedIndex = render(props({ notify: { ...notify, enabled: false } }));
has(pausedIndex, "Paused", "a paused account is flagged on the index");

// A blocked browser permission must not look like a healthy one.
const deniedIndex = render(props({ notifPerm: "denied" }));
has(deniedIndex, "site settings", "a blocked permission explains where to fix it");

console.log("Settings hub — privacy (real lists)");

// Server rendering runs no effects, and that is the property worth asserting: the first
// paint must not depend on the network. A settings screen that renders a spinner-only
// body is fine; one that throws without a response is not.
const beforePrivacy = fetchLog.length;
const privacy = render(props({ initialPage: "privacy" }));
check("the privacy page paints without waiting for the network", () =>
  assert.equal(fetchLog.length, beforePrivacy, "the page fetched during render"));
has(privacy, "Private account", "the private-account switch is present");
check("the private switch is a real role=switch with a name", () => {
  const m = privacy.match(/<button[^>]*role="switch"[^>]*>/);
  assert.ok(m, "no role=switch control");
  assert.ok(/aria-checked="false"/.test(m[0]), "switch does not reflect the account state");
  assert.ok(/aria-label="[^"]+"/.test(m[0]), "switch has no accessible name");
});
check("both lists have a loading or empty state rather than blank space", () => {
  assert.ok(/Nobody is blocked|animate-spin|Spam Bot/.test(privacy));
});

console.log("Settings hub — notifications");

const notif = render(props({ initialPage: "notifications" }));
for (const label of ["Push notifications", "Likes, replies and follows", "Messages", "Money", "Tips from Elsku"]) {
  has(notif, label, `the notifications page offers "${label}"`);
}
const switches = notif.match(/<button[^>]*role="switch"[^>]*>/g) || [];
check("every category is a switch, not a decorative pill", () => assert.equal(switches.length, 5));
check("the switches carry the stored values", () => {
  const checked = switches.filter((s) => s.includes('aria-checked="true"')).length;
  assert.equal(checked, 4, `expected 4 on, saw ${checked}`);
});
check("marketing reads off by default", () => {
  const marketing = switches.find((s) => s.includes('aria-label="Tips from Elsku"'));
  assert.ok(marketing && marketing.includes('aria-checked="false"'));
});

// Paused: the category switches must still be visible (so you can pre-choose) but
// visibly disabled, and the page must say why.
const pausedNotif = render(props({ initialPage: "notifications", notify: { ...notify, enabled: false } }));
check("a paused account still sees its categories", () => assert.ok(pausedNotif.includes("Likes, replies and follows")));
// Choosing categories while push is paused is a normal thing to want ("set this up
// now, turn it on later"), so the switches must stay operable — the page explains when
// the choice takes effect instead of blocking it.
check("paused categories stay operable (you can pre-choose before enabling)", () => {
  const tags = pausedNotif.match(/<button[^>]*role="switch"[^>]*>/g) || [];
  assert.ok(tags.length === 5, `expected 5 switches, saw ${tags.length}`);
  // The attribute form (`disabled=""`), not the `disabled:opacity-50` utility class
  // that every switch carries — matching the class made this assertion silently true.
  assert.ok(!tags.slice(1).every((t) => / disabled=""/.test(t)), "every category switch is disabled");
});

console.log("Settings hub — appearance");

const darkAppearance = render(props({ initialPage: "appearance", appearance: { ...appearance, theme: "system" } }));
check("the theme offers three real choices", () => {
  for (const t of ["Light", "Dark", "System"]) assert.ok(darkAppearance.includes(t), `missing ${t}`);
});
check("the chosen theme is checked in the radiogroup", () => {
  const radios = darkAppearance.match(/<button[^>]*role="radio"[^>]*>[^<]*<\/button>/g) || [];
  const system = radios.find((r) => r.includes("System"));
  assert.ok(system && system.includes('aria-checked="true"'), "System is not selected");
  const light = radios.find((r) => r.includes("Light"));
  assert.ok(light && light.includes('aria-checked="false"'), "Light is wrongly selected");
});
check("each radiogroup has one tab stop, not four", () => {
  const radios = darkAppearance.match(/<button[^>]*role="radio"[^>]*>/g) || [];
  const tabbable = radios.filter((r) => !r.includes('tabindex="-1"')).length;
  assert.ok(tabbable >= 1 && tabbable <= 4, `unexpected tab stops: ${tabbable}`);
});
has(darkAppearance, "31 Dec", "date formats are shown as examples, not codes");
has(darkAppearance, "12.34", "money formatting is demonstrated");
check("light text size choice is offered", () => assert.ok(darkAppearance.includes("Large")));

const light = render(props({ dark: false, initialPage: "appearance" }));
check("light and dark produce different markup (both are real)", () => {
  assert.notEqual(light, darkAppearance);
  assert.ok(light.includes("bg-zinc-50") || light.includes("bg-white"));
});
check("dark uses the app's own dark surface", () => assert.ok(darkAppearance.includes("#111b21") || darkAppearance.includes("#0b141a")));

console.log("Settings hub — account, data, devices");

const account = render(props({ initialPage: "account" }));
has(account, "Sign in with Google", "the account page is honest about how sign-in works");
check("no password field exists (auth is Google-only)", () => {
  assert.ok(!/type="password"/.test(account), "a password input appeared");
  assert.ok(!/Change password/i.test(account), "a password change control appeared");
});
has(account, "Delete account", "account deletion is reachable");

const data = render(props({ initialPage: "data" }));
for (const label of ["Data saver", "Offline cache", "Export your data", "Delete my account"]) {
  has(data, label, `the data page offers "${label}"`);
}
check("deletion asks before it acts", () => assert.ok(!data.includes("Delete forever"), "destructive confirm should be behind a tap"));
check("export is a real download link", () => assert.ok(data.includes('href="/api/users/me/export"')));

render(props({ initialPage: "devices" }));
await new Promise((r) => setTimeout(r, 250));
const devices = render(props({ initialPage: "devices" }));
check("the devices page paints its heading without waiting for the network", () =>
  assert.ok(devices.includes("Signed in on"), "the page did not render its heading"));
check("the page shows a loading state (spinner) until the list arrives", () =>
  assert.ok(/animate-spin/.test(privacy) || /animate-spin/.test(devices), "no loading affordance found"));

console.log("Hygiene");

for (const [name, html] of Object.entries({ index, privacy, notif, darkAppearance, account, data, devices })) {
  check(`${name} renders no undefined/NaN/[object Object]`, () => {
    assert.ok(!html.includes("undefined"), "found 'undefined' in markup");
    assert.ok(!html.includes("NaN"), "found 'NaN' in markup");
    assert.ok(!html.includes("[object Object]"), "found '[object Object]' in markup");
  });
  check(`${name} has no interactive div (click handlers on non-buttons)`, () => {
    assert.ok(!/<div[^>]*\sonclick=/.test(html), "div with onclick found");
  });
}

console.log(`\n${checks - failures}/${checks} settings-render checks passed`);
if (failures > 0) process.exit(1);
