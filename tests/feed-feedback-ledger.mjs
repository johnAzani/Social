/**
 * The "less like this" ledger: readable, and undoable after the toast is gone.
 *
 * r184 made "see less like this" reversible — but only for six seconds. The Undo
 * lived in the toast, so if you were driving, or the phone was in your pocket,
 * or you simply read the sentence too slowly, the mark was permanent again: one
 * row in `feed_feedback` costing that author -5.0 in your For You score (the
 * largest single term) plus a -2.0 penalty on every hashtag the post carried.
 *
 * There was also no read path at all. You could not answer "what have I told
 * the feed to hide?" — which is the question anyone asks the first time their
 * feed feels strangely thin. `blocked_users` had exactly this gap and the same
 * fix (see the doc comment on /api/users/me/blocked/route.ts): a surface that
 * can mark must be able to show its marks, or the marking is not honest.
 *
 * One thing the read path exposed, which nothing could see before: `feed_feedback`
 * has no foreign key, so a mark OUTLIVES the post it was made on. Both ranking
 * penalties `JOIN posts`, so an orphan row silently stops doing anything while
 * lingering in the table forever with no way to see or clear it. The list here
 * uses a LEFT JOIN and flags those rows, so the ledger says the truth: this mark
 * is on a post that no longer exists, and it is not shaping your feed.
 *
 * Three layers, because each one can be right while the others are wrong:
 *
 *   1  the live API — auth, shape, ordering, scoping to the caller's own rows,
 *      the delete round trip, and the orphan flag against a real deleted post;
 *   2  the real DOM — the Settings page renders the marks, "Show again" fires
 *      the DELETE and drops the row, and loading/empty/error all say something;
 *   3  source pins — the SQL is scoped by user_id, the index row leads to the
 *      page, and the page explains what a mark actually does.
 *
 * Run: npm run test:feed-ledger
 *      Layer 1 needs the app on :3000; it skips (and says so) without it.
 */

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import { register } from "node:module";

register("./lib/tsx-loader.mjs", import.meta.url);

const BASE = "http://127.0.0.1:3000";

const readIf = (rel) => {
  const u = new URL(rel, import.meta.url);
  return existsSync(u) ? readFileSync(u, "utf8") : "";
};

const routeSrc = readIf("../src/app/api/feed/feedback/route.ts");
const feedSrc = readIf("../src/app/api/feed/route.ts");
const hubSrc = readIf("../src/components/settings/SettingsHub.tsx");

let passed = 0;
let failed = 0;
let skipped = 0;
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
/**
 * One `export async function <name>` from the route, brace-matched. Slicing to
 * EOF instead would make "the read path must not write" depend on whether GET
 * happens to be declared before DELETE in the file — a pin that tests formatting
 * rather than behaviour.
 */
function routeFn(src, name) {
  const m = new RegExp(`export async function ${name}\\b`).exec(src);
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

const skip = (label, why) => {
  skipped++;
  console.log(`  --   ${label}\n        skipped: ${why}`);
};

// ── fixtures: a real member with a real session, written where the app reads ──
const { openTestDb } = await import("./lib/testdb.mjs");
const db = () => openTestDb();

function makeUser(prefix) {
  const handle = db();
  try {
    // Fixture usernames follow the documented "<prefix>_<6 digits>" shape that
    // scripts/reset-test-data.mjs looks for. A random alphanumeric suffix drifts
    // out of that pattern (its GLOB requires a trailing digit) and quietly
    // becomes permanent litter in the dev database — which is how the local
    // fixture DB reached 309 posts and started outranking these suites' own
    // assertions.
    const id = `usr_${prefix}_${Math.random().toString(36).slice(2, 8)}`;
    const username = `${prefix}_${String(Math.floor(Math.random() * 1e6)).padStart(6, "0")}`;
    handle.exec(
      `INSERT INTO users (id, username, display_name, email, password_hash, role, created_at, updated_at)
       VALUES ('${id}', '${username}', '${prefix} Tester', '${username}@example.com', 'x', 'user', ${Date.now()}, ${Date.now()})`
    );
    const raw = `tok_${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
    const hash = createHash("sha256").update(raw).digest("hex");
    handle.exec(
      `INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at)
       VALUES ('ses_${prefix}_${Math.random().toString(36).slice(2, 8)}', '${id}', '${hash}', ${Date.now()}, ${Date.now() + 86400000})`
    );
    return { id, username, cookie: `kora_session=${raw}` };
  } finally {
    handle.close();
  }
}

const api = async (path, opts = {}, cookie) => {
  const res = await fetch(`${BASE}${path}`, {
    ...opts,
    headers: {
      ...(opts.body ? { "Content-Type": "application/json" } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...(opts.headers || {}),
    },
  });
  return { status: res.status, data: await res.json().catch(() => null) };
};

console.log("\nThe 'less like this' ledger — see it, undo it after the toast is gone\n");

// ── Layer 1: the live API ───────────────────────────────────────────────────
const live = await fetch(`${BASE}/api/health`)
  .then((r) => r.ok)
  .catch(() => false);

if (!live) {
  skip("layer 1 (live API)", "no app on :3000 — start the server to exercise it");
} else {
  await check("1  the ledger refuses an anonymous reader (401, not an empty list)", async () => {
    const res = await api("/api/feed/feedback");
    assert.equal(res.status, 401, `GET /api/feed/feedback said ${res.status}`);
  });

  // One author, two posts, and a second member to prove scoping.
  const reader = makeUser("ledr");
  const author = makeUser("leda");
  const other = makeUser("ledo");

  const post = async (authorUser, content) => {
    const created = await api("/api/posts", { method: "POST", body: JSON.stringify({ content }) }, authorUser.cookie);
    assert.equal(created.status, 201, `POST /api/posts said ${created.status}`);
    return created.data.id;
  };

  const postA = await post(author, "Ledger check alpha #jujufeed");
  const postB = await post(author, "Ledger check beta #jujufeed");
  const doomed = await post(author, "Ledger check gamma — about to be deleted");

  await check("1b marking a post makes it appear in the ledger, with enough to recognise it", async () => {
    const marked = await api(
      "/api/feed/feedback",
      { method: "POST", body: JSON.stringify({ post_id: postA }) },
      reader.cookie
    );
    assert.equal(marked.status, 201);

    const list = await api("/api/feed/feedback", {}, reader.cookie);
    assert.equal(list.status, 200, `GET said ${list.status}`);
    assert.ok(Array.isArray(list.data?.marks), `expected { marks: [...] }, got ${JSON.stringify(list.data)?.slice(0, 160)}`);

    const row = list.data.marks.find((m) => m.post_id === postA);
    assert.ok(row, "the mark just made is not in the ledger");
    // A list of opaque ids is not a list you can undo from: you have to be able
    // to see WHOSE post it was and WHAT it said.
    assert.equal(row.author_username, author.username, "the row must carry the author's handle");
    assert.match(String(row.content || ""), /Ledger check alpha/, "the row must carry enough of the post to recognise it");
    assert.ok(Number(row.created_at) > 0, "the row must carry when it was marked");
    assert.equal(Number(row.post_gone || 0), 0, "a live post must not be flagged as gone");
  });

  await check("1c the ledger is scoped to the caller — nobody else's marks leak", async () => {
    const theirs = await api("/api/feed/feedback", {}, other.cookie);
    assert.equal(theirs.status, 200);
    const ids = (theirs.data?.marks || []).map((m) => m.post_id);
    assert.ok(!ids.includes(postA), "another member's ledger must not carry this member's mark");
  });

  await check("1d newest first, so the mark you just made is the one you see", async () => {
    await api("/api/feed/feedback", { method: "POST", body: JSON.stringify({ post_id: postB }) }, reader.cookie);
    const list = await api("/api/feed/feedback", {}, reader.cookie);
    const stamps = (list.data?.marks || []).map((m) => Number(m.created_at));
    assert.ok(stamps.length >= 2, "both marks should be listed");
    const sorted = [...stamps].sort((a, b) => b - a);
    assert.deepEqual(stamps, sorted, "the ledger must be newest first");
    assert.equal(list.data.marks[0].post_id, postB, "the most recent mark leads");
  });

  await check("1e a mark outlives its post, and the ledger SAYS so instead of hiding it", async () => {
    await api("/api/feed/feedback", { method: "POST", body: JSON.stringify({ post_id: doomed }) }, reader.cookie);
    const gone = await api(`/api/posts/${doomed}`, { method: "DELETE" }, author.cookie);
    assert.equal(gone.status, 200, `deleting the post said ${gone.status}`);

    const list = await api("/api/feed/feedback", {}, reader.cookie);
    const row = list.data.marks.find((m) => m.post_id === doomed);
    assert.ok(row, "a mark whose post was deleted must still be listed — it is still in the ledger");
    assert.equal(Number(row.post_gone), 1, "and it must be flagged, because it no longer shapes the feed");
  });

  await check("1f Undo clears the row, and the ledger agrees", async () => {
    const del = await api(
      "/api/feed/feedback",
      { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ post_id: postB }) },
      reader.cookie
    );
    assert.equal(del.status, 200, `DELETE said ${del.status}`);
    const list = await api("/api/feed/feedback", {}, reader.cookie);
    const ids = (list.data?.marks || []).map((m) => m.post_id);
    assert.ok(!ids.includes(postB), "the undone mark must be gone from the ledger");
    assert.ok(ids.includes(postA), "and only that one — the rest of the ledger is untouched");
  });

  await check("1g Undo refuses to touch another member's ledger", async () => {
    // `other` never marked postA; asking them to undo it must change nothing.
    const del = await api(
      "/api/feed/feedback",
      { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ post_id: postA }) },
      other.cookie
    );
    assert.equal(del.status, 200, "idempotent: undoing a mark you never made is a no-op, not an error");
    assert.equal(Number(del.data?.removed ?? -1), 0, "and it must report that it removed nothing");
    const list = await api("/api/feed/feedback", {}, reader.cookie);
    assert.ok(
      (list.data?.marks || []).some((m) => m.post_id === postA),
      "somebody else's Undo must not clear this member's mark"
    );
  });

  await check("1h DELETE still requires a post to undo (400, not a silent clear-all)", async () => {
    const res = await api("/api/feed/feedback", { method: "DELETE" }, reader.cookie);
    assert.equal(res.status, 400, `an unscoped DELETE said ${res.status} — it must never wipe the ledger`);
  });
}

// ── Layer 2: the real DOM ───────────────────────────────────────────────────
const { createDom } = await import("./lib/dom.mjs");
const dom = await createDom();
const React = dom.React;

let Hub = null;
let importError = null;
try {
  Hub = (await import("../src/components/settings/SettingsHub.tsx")).default;
} catch (err) {
  importError = err;
}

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
  require_group_approval: 1,
  tips_enabled: 0,
  created_at: Date.now() - 90 * 86_400_000,
};

const hubProps = (overrides = {}) => ({
  dark: true,
  me,
  appearance: { theme: "system", textSize: "md", dateStyle: "auto", currencyStyle: "auto" },
  onAppearance: () => {},
  notify: { enabled: true, social: true, messages: true, money: true, marketing: false },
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
});

const MARKS = [
  {
    post_id: "pst_live",
    created_at: Date.now() - 3_600_000,
    content: "Buy my course, link in bio, no refunds",
    author_username: "spammer",
    author_name: "Spam Bot",
    author_avatar: "",
    author_verified: 0,
    post_gone: 0,
  },
  {
    post_id: "pst_gone",
    created_at: Date.now() - 86_400_000,
    content: "",
    author_username: "",
    author_name: "",
    author_avatar: "",
    author_verified: 0,
    post_gone: 1,
  },
];

/** Answer the ledger fetch from a fixture; record every other call. */
const stubLedger = (marks, { deleteOk = true } = {}) => {
  const calls = [];
  dom.stubFetch(async (url, init) => {
    calls.push({ url, method: (init && init.method) || "GET", body: init && init.body });
    if (String(url).includes("/api/feed/feedback") && ((init && init.method) || "GET") === "GET") {
      return { body: { marks }, ok: true, status: 200 };
    }
    if (String(url).includes("/api/feed/feedback") && init && init.method === "DELETE") {
      return { body: { ok: deleteOk, removed: deleteOk ? 1 : 0 }, ok: deleteOk, status: deleteOk ? 200 : 500 };
    }
    return { body: {}, ok: true, status: 200 };
  });
  return calls;
};

const mountFeedPage = async (overrides = {}) => {
  const view = await dom.mount(React.createElement(Hub, hubProps({ initialPage: "feed", ...overrides })));
  await dom.flush(40);
  return view;
};

await check("2  the Settings hub has a feed page, and mounting it reads the ledger", async () => {
  assert.ok(!importError, `SettingsHub failed to import: ${importError && importError.message}`);
  const calls = stubLedger(MARKS);
  await mountFeedPage();
  const read = calls.find((c) => c.url.includes("/api/feed/feedback") && c.method === "GET");
  assert.ok(read, "opening the page must GET /api/feed/feedback — a list that is never fetched is decoration");
});

await check("2b every mark renders as a row you can recognise", async () => {
  stubLedger(MARKS);
  const view = await mountFeedPage();
  const rows = [...view.container.querySelectorAll("[data-less-row]")];
  assert.equal(rows.length, 2, `both marks should list — the live one and the orphan; got ${rows.length}`);
  const text = view.container.textContent || "";
  assert.match(text, /spammer|Spam Bot/, "the row must say whose post it was");
  assert.match(text, /Buy my course/, "and enough of the post to recognise it");
});

await check("2c a mark on a deleted post is distinguished, not shown as a live penalty", async () => {
  stubLedger(MARKS);
  const view = await mountFeedPage();
  const gone = view.container.querySelector('[data-less-row][data-gone="1"]');
  assert.ok(gone, "no row flagged data-gone=1 for the orphaned mark");
  assert.match(gone.textContent || /no longer exists|deleted|gone/i, /no longer exists|deleted|gone/i,
    "an orphan row must say the post is gone — otherwise it looks like an active penalty");
});

await check("2d \"Show again\" fires the DELETE for that post and drops the row", async () => {
  const calls = stubLedger(MARKS);
  const view = await mountFeedPage();
  const undo = view.container.querySelector("[data-less-row] [data-less-undo]");
  assert.ok(undo, "no [data-less-undo] — the row offers no way back");
  assert.match(undo.textContent || "", /Show again|Undo|Remove/i, `the button must say what it does: "${undo.textContent}"`);

  await dom.tap(undo);
  await dom.flush(40);

  const del = calls.find((c) => c.method === "DELETE" && c.url.includes("/api/feed/feedback"));
  assert.ok(del, "Show again must DELETE /api/feed/feedback — repainting the list without clearing the row is a lie");
  assert.match(String(del.body || ""), /pst_live/, "the DELETE must name the post being undone");
  assert.equal(
    view.container.querySelectorAll("[data-less-row]").length,
    1,
    "only the undone row leaves — the rest of the ledger is not the button's business"
  );
});

await check("2e a failed Undo puts the row back rather than pretending", async () => {
  stubLedger(MARKS, { deleteOk: false });
  const toasts = [];
  const view = await mountFeedPage({ onToast: (m) => toasts.push(m) });
  const undo = view.container.querySelector("[data-less-row] [data-less-undo]");
  assert.ok(undo, "no undo control");
  await dom.tap(undo);
  await dom.flush(40);
  assert.equal(
    view.container.querySelectorAll("[data-less-row]").length,
    2,
    "when the server refuses, the mark is still on the ledger — both rows must stay"
  );
  assert.ok(toasts.length > 0, "and the member must be told, not left looking at an unchanged list");
});

await check("2f an empty ledger explains how marks are made and that they can be undone", async () => {
  stubLedger([]);
  const view = await mountFeedPage();
  const text = view.container.textContent || "";
  assert.match(text, /See less like this/i, "the empty state must name the action that creates a mark");
  assert.ok(view.container.querySelectorAll("[data-less-row]").length === 0, "no rows to show");
});

await check("2g loading is a spinner, not a flash of \"nothing marked\"", async () => {
  // Never resolves: the page must sit in its loading state rather than claim empty.
  dom.stubFetch(() => new Promise(() => {}));
  const view = await dom.mount(React.createElement(Hub, hubProps({ initialPage: "feed" })));
  await dom.flush(20);
  const text = view.container.textContent || "";
  assert.match(text, /Your feed/i, "the feed page must have rendered — otherwise this passes vacuously");
  assert.ok(
    !/Nothing marked|no posts|You haven't/i.test(text),
    "an unresolved fetch must not render the empty state — that is a lie about the ledger"
  );
  await view.unmount();
});

await check("2h the page explains what a mark actually costs, in plain language", async () => {
  stubLedger(MARKS);
  const view = await mountFeedPage();
  const text = view.container.textContent || "";
  // The whole point of the list: undoing is only a decision if you know what the
  // mark was doing. Two effects, both stated.
  assert.match(text, /less|fewer/i, "it must say the effect is seeing less");
  assert.match(text, /author|from them|their posts|people/i, "and that it thins out the AUTHOR, not just the one post");
  assert.match(text, /topic|hashtag|tag/i, "and that it also thins out the TOPIC the post carried");
});

await check("2i the index row leads to the page (no orphan destination)", async () => {
  stubLedger(MARKS);
  const view = await dom.mount(React.createElement(Hub, hubProps()));
  await dom.flush(20);
  const row = [...view.container.querySelectorAll("button")].find((b) => /Your feed/i.test(b.textContent || ""));
  assert.ok(row, "the settings index has no 'Your feed' row");
  await dom.tap(row);
  await dom.flush(40);
  assert.ok(
    view.container.querySelector("[data-less-list]") || /Less like this/i.test(view.container.textContent || ""),
    "tapping the row must open the ledger"
  );
  await view.unmount();
});

// ── Layer 3: source pins ────────────────────────────────────────────────────
await check("3  the ledger read is scoped to the caller and never to a global list", async () => {
  const get = routeFn(routeSrc, "GET");
  assert.ok(get, "the feedback route has no GET handler");
  assert.match(get, /getCurrentUser/, "it must authenticate");
  assert.match(get, /401/, "and refuse anonymously");
  assert.match(get, /FROM feed_feedback/, "it must read the real ledger table");
  assert.match(get, /ff\.user_id = \?|user_id = \?/, "scoped to the caller's own rows");
  assert.ok(!/DROP|DELETE FROM feed_feedback/.test(get), "a read path must not write");
});

await check("3b marks on deleted posts are kept visible (LEFT JOIN), not silently dropped", async () => {
  const get = routeFn(routeSrc, "GET");
  assert.ok(get, "no GET handler");
  assert.match(get, /LEFT JOIN posts/, "an INNER JOIN would hide orphaned marks forever");
  assert.match(get, /post_gone/, "and the response must flag them");
  assert.match(get, /ORDER BY[\s\S]{0,60}DESC/, "newest first");
  assert.match(get, /LIMIT/, "bounded — the ledger must not be unbounded work");
});

await check("3c the ranking penalties really do lapse with the post (why the flag is honest)", async () => {
  // Both penalties JOIN posts, so an orphan row contributes nothing. If that ever
  // changes, the "no longer shaping your feed" copy becomes a lie and this fails.
  assert.match(feedSrc, /feed_feedback ff JOIN posts pf/, "the author penalty must still resolve through posts");
  assert.match(feedSrc, /feed_feedback ff2 JOIN post_hashtags ph6/, "and the hashtag penalty too");
});

await check("3d the feed page is a real destination in the hub", async () => {
  assert.match(hubSrc, /\|\s*"feed"/, '"feed" must be a member of SettingsPage');
  assert.match(hubSrc, /page === "feed"/, "the hub must render the feed page");
  assert.match(hubSrc, /onNavigate\("feed"\)/, "and the index must link to it");
  assert.match(hubSrc, /\/api\/feed\/feedback/, "the page must read the ledger endpoint");
  assert.match(hubSrc, /method: "DELETE"/, "and undo through the same endpoint r184 added");
});

console.log(
  `\n  ${passed} passed, ${failed} failed${skipped ? `, ${skipped} skipped` : ""}` +
    (live ? "" : "  (start the app on :3000 to exercise layer 1)") +
    "\n"
);
process.exit(failed === 0 ? 0 : 1);
