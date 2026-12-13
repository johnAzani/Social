// Appearance and notification preferences — the contract, not the pixels.
//
// Two separate regressions this pins down, both of which shipped:
//
//  1. **A toggle with no memory.** The theme was `useState(true)`: it reset to dark on
//     every load, and the only control that could change it was the Settings toggle.
//     Choosing "Light" survived until the next refresh and no longer.
//  2. **Switches that gated nothing.** `muted_users` had a table and no reader, and
//     notification pushes were sent from three different call sites, two of which
//     never consulted a preference. A settings screen offering those switches would
//     have been decoration.
//
// The pure modules are imported directly (the same way the notification-prompt suite
// does) because they are the contract; the UI is a consumer of it. A minimal
// `window.localStorage` stub supplies the one browser API the storage path needs.
import assert from "node:assert/strict";
import {
  DEFAULT_APPEARANCE,
  readAppearance,
  saveAppearance,
  resolveDark,
  dateLocale,
  formatMoney,
  TEXT_SIZE_ROOT,
} from "../src/lib/settings-prefs.ts";
import {
  categoryForType,
  notifyPrefsFromRow,
  pushAllowedFor,
} from "../src/lib/notify-prefs.ts";
import { THEME_BOOT_SCRIPT } from "../src/lib/theme-boot.ts";

let checks = 0;
const expect = (label, actual, wanted) => {
  assert.deepEqual(actual, wanted, `${label}: expected ${JSON.stringify(wanted)}, got ${JSON.stringify(actual)}`);
  checks += 1;
  console.log(`  ok  ${label}`);
};

/** The bits of `window` these modules touch, and nothing else. */
function installStorage(seed = {}) {
  const map = new Map(Object.entries(seed));
  globalThis.window = {
    localStorage: {
      getItem: (k) => (map.has(k) ? map.get(k) : null),
      setItem: (k, v) => map.set(k, String(v)),
      removeItem: (k) => map.delete(k),
    },
  };
  return map;
}

console.log("Appearance — storage contract");

// 1. Nothing stored: documented defaults, and `system` is one of them. The old code
//    could not express "system" at all — it was hard-coded dark.
{
  const saved = globalThis.window;
  delete globalThis.window;
  expect("no window (server render) returns the documented default", readAppearance(), DEFAULT_APPEARANCE);
  globalThis.window = saved;
}

// 2. The bug itself: a saved choice must come back.
{
  installStorage({ elsku_theme: "light", elsku_text_size: "lg", elsku_date_style: "dmy", elsku_currency_style: "local" });
  expect("a saved theme is read back", readAppearance().theme, "light");
  expect("a saved text size is read back", readAppearance().textSize, "lg");
  expect("a saved date style is read back", readAppearance().dateStyle, "dmy");
  expect("a saved currency style is read back", readAppearance().currencyStyle, "local");
}

// 3. Garbage in storage (a renamed value, a hand-edited key, an older build) must not
//    produce an undefined theme — that renders with no colours at all.
{
  installStorage({ elsku_theme: "midnight", elsku_text_size: "huge" });
  expect("an unknown theme falls back to the default", readAppearance().theme, DEFAULT_APPEARANCE.theme);
  expect("an unknown text size falls back to the default", readAppearance().textSize, DEFAULT_APPEARANCE.textSize);
}

// 4. Saving a patch keeps the other keys and writes all four.
{
  const map = installStorage({ elsku_theme: "dark" });
  const next = saveAppearance({ textSize: "sm" });
  expect("saveAppearance returns the merged result", next, { ...DEFAULT_APPEARANCE, theme: "dark", textSize: "sm" });
  expect("the patched key is persisted", map.get("elsku_text_size"), "sm");
  expect("the untouched key is preserved", map.get("elsku_theme"), "dark");
}

// 5. `resolveDark` is the whole theme decision, so the three modes are the three cases.
expect("explicit dark wins over a light OS", resolveDark("dark", false), true);
expect("explicit light wins over a dark OS", resolveDark("light", true), false);
expect("system follows a dark OS", resolveDark("system", true), true);
expect("system follows a light OS", resolveDark("system", false), false);

console.log("Appearance — locale and money");

expect("automatic uses the caller's locale", dateLocale("auto", "en-NG"), "en-NG");
expect("day-first is en-GB", dateLocale("dmy", "en-US"), "en-GB");
expect("month-first is en-US", dateLocale("mdy", "en-GB"), "en-US");
expect("year-first is unambiguous", dateLocale("ymd", undefined), "sv-SE");

// Money: the USD figure is what is owed and must always be present. A local estimate is
// additive — never a replacement, and never invented when the rate is unknown.
expect("usd style shows dollars", formatMoney(1234, { style: "usd" }), "$12.34");
expect("local without a rate still shows dollars", formatMoney(1234, { style: "local", local: null }), "$12.34");
expect("local with a rate shows both", formatMoney(1234, { style: "local", local: { currency: "NGN", amount: 18510 } }), "18,510 NGN · $12.34");
expect("a nonsense local amount degrades to dollars", formatMoney(1234, { style: "local", local: { currency: "NGN", amount: 0 } }), "$12.34");
expect("the default style is dollars", formatMoney(0, { style: "auto" }), "$0.00");

// Text size reaches the whole app only because the app is written in rem units, so the
// mapping is the feature. 100% must stay exactly 100% or every existing layout shifts.
expect("default text size is a no-op", TEXT_SIZE_ROOT.md, "100%");
expect("large is larger and small is smaller", [TEXT_SIZE_ROOT.sm, TEXT_SIZE_ROOT.lg], ["87.5%", "112.5%"]);

console.log("Notifications — one definition of 'off'");

// Every event type the app actually emits must map to a category. An unmapped type
// falls to `social`, which is on by default — the failure mode is one extra alert,
// never a silently dropped notice.
expect("likes are social", categoryForType("like"), "social");
expect("replies are social", categoryForType("comment"), "social");
expect("follows are social", categoryForType("follow"), "social");
expect("chat is messages", categoryForType("message"), "messages");
expect("game invites are messages", categoryForType("group_game_start"), "messages");
expect("tips, sales and payouts are money", categoryForType("store_sale"), "money");
expect("withdrawal notices are money", categoryForType("system"), "money");
expect("runtime-built ad statuses are money", categoryForType("ad_rejected"), "money");
expect("an unknown type is not silently dropped", categoryForType("some_future_event"), "social");

// The defaults decide what happens to every existing account the moment this ships.
// Getting these backwards would either silence the app or opt people into marketing.
{
  const fresh = notifyPrefsFromRow(null);
  expect("push is on by default", fresh.enabled, true);
  expect("social/messages/money default on", [fresh.social, fresh.messages, fresh.money], [true, true, true]);
  expect("marketing defaults off (opt-in)", fresh.marketing, false);
}

// A row that predates the columns (undefined) must read as "on", not "off". This is the
// deploy-window case: reading absence as silence mutes everybody for one release.
{
  const legacy = notifyPrefsFromRow({ id: "u1" });
  expect("a row without the columns still gets push", legacy.enabled, true);
  expect("a missing category column reads as on", pushAllowedFor(legacy, "like"), true);
}

// The switches themselves.
{
  const prefs = { enabled: true, social: false, messages: true, money: true, marketing: false };
  expect("muting social stops a like", pushAllowedFor(prefs, "like"), false);
  expect("muting social does not stop a message", pushAllowedFor(prefs, "message"), true);
  expect("marketing stays off unless asked", pushAllowedFor(prefs, "marketing"), false);
  expect("the account-level pause beats an enabled category", pushAllowedFor({ ...prefs, enabled: false }, "message"), false);
  expect("the pause is absolute, even for money", pushAllowedFor({ ...prefs, enabled: false }, "system"), false);
}

// ── the pre-paint script and `resolveDark` must agree ────────────────────────
//
// Two implementations of "which theme is this?" now exist: `resolveDark()` (the
// runtime, and the contract above) and the inline script in `THEME_BOOT_SCRIPT` that
// decides the *first* frame. If they ever disagree, a phone set to light starts dark
// and then corrects itself — the same class of bug, mirrored. So the shipped script is
// actually *executed* here, against a fake document, and its answer is compared with
// `resolveDark()` across every combination. Grepping the script for the three words
// would pass on a script that reads them and then ignores them.
function runBootScript({ stored, systemDark }) {
  const attrs = new Map();
  const style = {};
  const doc = { documentElement: { setAttribute: (k, v) => attrs.set(k, v), style } };
  const win = {
    document: doc,
    localStorage: { getItem: () => stored },
    matchMedia: (q) => ({ matches: systemDark && String(q).includes("dark") }),
  };
  // Timers are recorded with their delay and their id, and `clearTimeout` is recorded
  // too: the contract is not just "a timer exists" but "the app's reveal pre-empts it".
  const timers = [];
  const cleared = [];
  let next = 0;
  const setTimeoutStub = (fn, delay) => {
    timers.push({ fn, delay, id: ++next });
    return next;
  };
  const clearTimeoutStub = (id) => cleared.push(id);
  // The script is an IIFE that expects to be a `<script>` in a browser; give it those
  // globals and nothing else, so any other global it secretly needs throws here rather
  // than in a user's browser.
  new Function("window", "document", "localStorage", "setTimeout", "clearTimeout", THEME_BOOT_SCRIPT)(
    win,
    doc,
    win.localStorage,
    setTimeoutStub,
    clearTimeoutStub
  );
  return { attrs, style, timers, cleared, reveal: win.__elskuReveal };
}

console.log("Appearance — the pre-paint script agrees with the runtime");

for (const stored of ["light", "dark", "system", null, "midnight"]) {
  for (const systemDark of [true, false]) {
    const { attrs, style } = runBootScript({ stored, systemDark });
    const expectedTheme = stored === "light" || stored === "dark" ? stored : "system";
    const expected = resolveDark(expectedTheme, systemDark) ? "dark" : "light";
    expect(
      `first paint is ${expected} for stored=${String(stored)} os=${systemDark ? "dark" : "light"}`,
      attrs.get("data-elsku-theme"),
      expected
    );
    expect(
      `…and color-scheme follows it (stored=${String(stored)} os=${systemDark ? "dark" : "light"})`,
      style.colorScheme,
      expected
    );
  }
}

{
  // A browser where storage throws (private mode) must not throw the whole page away.
  const attrs = new Map();
  const doc = { documentElement: { setAttribute: (k, v) => attrs.set(k, v), style: {} } };
  let threw = null;
  try {
    new Function("window", "document", "localStorage", "setTimeout", "clearTimeout", THEME_BOOT_SCRIPT)(
      { matchMedia: null },
      doc,
      { getItem: () => { throw new Error("SecurityError"); } },
      () => {},
      () => {}
    );
  } catch (err) {
    threw = err;
  }
  expect("a throwing localStorage does not break the first paint", threw, null);
  expect("…and the page still gets a theme attribute", attrs.get("data-elsku-theme"), "light");
}

{
  // The reveal: a named function the app calls when it is ready, plus one last-resort
  // timer. The bug this pins down is *ordering* — the first version used a 1.5s timer
  // with no name, so on a slow load it beat the app and revealed the light-styled shell
  // on a dark device. A fallback that can win the race is not a fallback.
  const boot = runBootScript({ stored: "dark", systemDark: true });
  expect("the script exposes a reveal the app can call", typeof boot.reveal, "function");
  expect("…and arms exactly one last-resort timer", boot.timers.length, 1);
  expect("…which does not reveal anything on its own", boot.attrs.get("data-elsku-ready"), undefined);
  expect("…and is long enough that reaching it means hydration never happened", boot.timers[0].delay >= 3000, true);

  boot.reveal();
  expect("calling the reveal marks the document hydrated", boot.attrs.get("data-elsku-ready"), "");
  expect("…and cancels the timer, so the two can never both act", boot.cleared.length, 1);
  expect("…clearing the timer it actually set", boot.cleared[0], 1);

  // And the fallback still works if the app never runs at all.
  const orphan = runBootScript({ stored: "dark", systemDark: true });
  orphan.timers[0].fn();
  expect("if the app never runs, the timer still reveals the shell", orphan.attrs.get("data-elsku-ready"), "");
}


console.log(`\n${checks}/${checks} settings-prefs checks passed`);
