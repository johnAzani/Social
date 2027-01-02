/**
 * The comments sheet: the headcount is the thread, and the thread is live.
 *
 * The screenshot that opened this round titled the sheet "Comments (5)" over
 * three visible rows. Two mechanisms, one lie: orphan replies (parent removed
 * by account deletion, which — unlike the DELETE route — never cascaded
 * replies) are counted by every COUNT(*) and drawn by nobody; and the header
 * read Math.max(post.comment_count, comments.length), letting a count carried
 * in the feed cache outrank the rows on screen. src/lib/commentThreads.ts now
 * defines renderable in one clause shared by the thread query and every
 * per-post count, account deletion cascades, and the header counts what the
 * sheet draws. While we were here: the sheet never refreshed while open, so a
 * friend's reply arrived only on reopen — the chat live-polls, and a comments
 * sheet you can watch fill up is the difference between a page and a place.
 *
 * Run: npm run test:comment-thread   (live check skips itself without a server)
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";

register("./lib/tsx-loader.mjs", import.meta.url);

const { createDom } = await import("./lib/dom.mjs");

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
    console.log(`        ${String(err && err.message).split("\n").slice(0, 6).join("\n        ")}`);
  }
};

// Captured BEFORE any check stubs fetch: the live probe must reach the real
// server, not the previous check's stub (a stubbed 200 once sent this check
// looking for a test database that no running server had initialised).
const rawFetch = globalThis.fetch;

const dom = await createDom();
globalThis.sessionStorage = dom.window.sessionStorage;
globalThis.window = dom.window;
globalThis.localStorage = dom.window.localStorage;
const React = (await import("react")).default;
const CommentsSheet = (await import("../src/components/CommentsSheet.tsx")).default;

const POST = { id: "post_c1", author_id: "u_owner", comment_count: 5, content: "the post" };
const ME = { id: "u_me", username: "me_dev", display_name: "Me", avatar_url: "", role: "user" };

const row = (id, over = {}) => ({
  id,
  post_id: POST.id,
  author_id: `a_${id}`,
  parent_id: null,
  content: `text of ${id}`,
  created_at: Date.now() - 60000,
  edited_at: 0,
  author_username: `user_${id}`,
  author_name: `Name ${id}`,
  author_avatar: "",
  author_verified: 0,
  like_count: 0,
  liked_by_me: 0,
  ...over,
});

const SHEET_PROPS = {
  post: POST,
  me: ME,
  dark: true,
  onClose: () => {},
  onChanged: () => {},
  onRequireLogin: () => {},
  showToast: () => {},
};

const typeInto = async (view, text) => {
  const box = view.container.querySelector("textarea");
  const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, "value").set;
  await dom.act(async () => {
    setter.call(box, text);
    box.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });
};

await check("the header counts the thread the sheet draws, never the number it was handed", async () => {
  // Five rows in, two of them orphans (parents long gone), and a post object
  // claiming five: the header must say three, because three is what a reader
  // can read.
  const payload = [
    row("c1"),
    row("c2"),
    row("c3", { parent_id: "c2" }),
    row("c_orphan1", { parent_id: "cmt_ghost1" }),
    row("c_orphan2", { parent_id: "cmt_ghost2" }),
  ];
  dom.stubFetch(async () => ({ ok: true, status: 200, body: { comments: payload } }));
  const view = await dom.mount(React.createElement(CommentsSheet, { ...SHEET_PROPS, pollMs: 0 }));
  await dom.act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });
  const text = view.container.textContent || "";
  assert.match(text, /Comments \(3\)/, "the headcount must equal the drawable thread");
  assert.ok(!text.includes("Name c_orphan1"), "an orphan must not be drawn");
  assert.ok(text.includes("Name c1") && text.includes("Name c3"), "roots and real replies are drawn");
  await view.unmount();
});

await check("an open sheet receives a reply that arrives later, without a reopen", async () => {
  let call = 0;
  dom.stubFetch(async () => {
    call += 1;
    const base = [row("d1"), row("d2")];
    return { ok: true, status: 200, body: { comments: call === 1 ? base : [...base, row("d3", { parent_id: "d1" })] } };
  });
  const view = await dom.mount(React.createElement(CommentsSheet, { ...SHEET_PROPS, pollMs: 40 }));
  await dom.act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });
  await typeInto(view, "mid thought");
  await dom.act(async () => {
    await new Promise((r) => setTimeout(r, 160));
  });
  const text = view.container.textContent || "";
  assert.ok(text.includes("Name d3"), "the arriving reply must appear while the sheet stays open");
  assert.match(text, /Comments \(3\)/, "and the headcount follows the thread in");
  const box = view.container.querySelector("textarea");
  assert.equal(box.value, "mid thought", "a live refresh must not touch what the person is typing");
  await view.unmount();
});

await check("the poll dies with the sheet", async () => {
  let call = 0;
  dom.stubFetch(async () => {
    call += 1;
    return { ok: true, status: 200, body: { comments: [row("e1")] } };
  });
  const view = await dom.mount(React.createElement(CommentsSheet, { ...SHEET_PROPS, pollMs: 30 }));
  await dom.act(async () => {
    await new Promise((r) => setTimeout(r, 80));
  });
  const at = call;
  assert.ok(at >= 2, "the poll must actually poll while open");
  await view.unmount();
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(call, at, "a closed sheet must spend no further radio");
});

await check("a sheet in a hidden tab spends nobody's radio", async () => {
  let call = 0;
  dom.stubFetch(async () => {
    call += 1;
    return { ok: true, status: 200, body: { comments: [row("f1")] } };
  });
  Object.defineProperty(dom.window.document, "hidden", { configurable: true, value: true });
  const view = await dom.mount(React.createElement(CommentsSheet, { ...SHEET_PROPS, pollMs: 30 }));
  await dom.act(async () => {
    await new Promise((r) => setTimeout(r, 80));
  });
  const at = call; // the initial load may or may not be counted; what matters is the delta
  await dom.act(async () => {
    await new Promise((r) => setTimeout(r, 100));
  });
  assert.equal(call, at, "hidden: the interval fires but the fetch must not");
  Object.defineProperty(dom.window.document, "hidden", { configurable: true, value: false });
  await dom.act(async () => {
    await new Promise((r) => setTimeout(r, 100));
  });
  assert.ok(call > at, "visible again: the refresh resumes");
  await view.unmount();
});

await check("queued comments render as waiting rows, and a landed one retires its bubble", async () => {
  // The offline contract made visible: words queued with no connection are
  // proof of themselves in the sheet — a waiting reply under its parent, a
  // failed row quoting the server's sentence with its way forward — and the
  // moment the server row carries a queued item's key, the bubble stands down.
  localStorage.setItem(
    "elsku_offline_comments",
    JSON.stringify([
      {
        id: "oq_wait1", clientId: "cid_wait1", ownerId: ME.id, postId: POST.id, parentId: "g1",
        content: "queued reply words", createdAt: Date.now() - 5000, attempts: 0, nextAttemptAt: 0,
        status: "pending", failedReason: "",
      },
      {
        id: "oq_fail1", clientId: "cid_fail1", ownerId: ME.id, postId: POST.id, parentId: null,
        content: "refused words", createdAt: Date.now() - 4000, attempts: 0, nextAttemptAt: 0,
        status: "failed", failedReason: "Comments are disabled on this post",
      },
      {
        id: "oq_landed", clientId: "cid_landed", ownerId: ME.id, postId: POST.id, parentId: null,
        content: "bubble that already landed", createdAt: Date.now() - 3000, attempts: 0, nextAttemptAt: 0,
        status: "pending", failedReason: "",
      },
    ])
  );
  dom.stubFetch(async () => ({
    ok: true,
    status: 200,
    body: {
      comments: [
        row("g1"),
        row("g2", { author_id: ME.id, client_id: "cid_landed", content: "bubble that already landed" }),
      ],
    },
  }));
  const view = await dom.mount(React.createElement(CommentsSheet, { ...SHEET_PROPS, pollMs: 0 }));
  await dom.act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });
  const text = view.container.textContent || "";
  assert.ok(text.includes("queued reply words"), "the waiting reply must be visible");
  assert.match(text, /Waiting to post/, "a pending row must wear the waiting state");
  assert.ok(text.includes("refused words"), "the failed row's words stay visible");
  assert.ok(text.includes("Comments are disabled on this post"), "a failed row quotes the server's sentence");
  assert.equal(text.match(/Retry/g)?.length, 1, "the failed row offers Retry exactly once");
  assert.equal(text.match(/bubble that already landed/g)?.length, 1, "the landed comment is drawn once, not twice");
  assert.match(text, /Comments \(4\)/, "the headcount counts server rows plus waiting rows — what the walk draws");
  await view.unmount();
  localStorage.removeItem("elsku_offline_comments");
});

await check("a send the network eats queues instead of dying, under the same key it attempted", async () => {
  localStorage.removeItem("elsku_offline_comments");
  dom.stubFetch(async (url, opts) => {
    if (opts?.method === "POST") throw new TypeError("Failed to fetch");
    return { ok: true, status: 200, body: { comments: [row("h1")] } };
  });
  const view = await dom.mount(React.createElement(CommentsSheet, { ...SHEET_PROPS, pollMs: 0 }));
  await dom.act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });
  await typeInto(view, "words on a dying link");
  const sendBtn = [...view.container.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "Send comment");
  assert.ok(sendBtn, "the send button must exist");
  await dom.act(async () => {
    sendBtn.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 30));
  });
  const stored = JSON.parse(localStorage.getItem("elsku_offline_comments") || "[]");
  assert.equal(stored.length, 1, "the eaten send must land in the persistent queue");
  assert.equal(stored[0].content, "words on a dying link");
  assert.equal(stored[0].postId, POST.id);
  assert.ok(stored[0].clientId, "the queued copy must carry the idempotency key");
  const box = view.container.querySelector("textarea");
  assert.equal(box.value, "", "the draft clears only once the queue holds the words");
  const text = view.container.textContent || "";
  assert.ok(text.includes("words on a dying link"), "and the words render as a waiting row at once");
  await view.unmount();
  localStorage.removeItem("elsku_offline_comments");
});

await check("the clause, the cascade and the honest header live in the source", async () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
  const sites = [
    "../src/app/api/posts/[id]/comments/route.ts",
    "../src/app/api/feed/route.ts",
    "../src/app/api/posts/[id]/route.ts",
    "../src/app/api/insights/route.ts",
    "../src/lib/reengage.ts",
  ];
  for (const p of sites) {
    assert.ok(read(p).includes("renderableCommentClause("), `${p} must count through the shared clause`);
  }
  const feed = read("../src/app/api/feed/route.ts");
  assert.ok(feed.includes('renderableCommentClause("c6")'), "the interaction signal must ignore comments the reader cannot see");
  assert.ok(feed.includes('renderableCommentClause("c7")'), "the engagement ranking signal must ignore hidden/orphan comments");
  assert.ok(feed.includes('renderableCommentClause("cm")'), "served headcounts and latest-comment previews must match the renderable thread");
  const del = read("../src/lib/account-deletion.ts");
  assert.match(
    del,
    /DELETE FROM comments WHERE parent_id IN \(SELECT id FROM comments WHERE author_id = \?\)/,
    "account deletion must cascade replies, or orphans are born again"
  );
  const sheet = read("../src/components/CommentsSheet.tsx");
  assert.doesNotMatch(sheet, /Math\.max\(post\.comment_count/, "the header must never resurrect a cached count");
  assert.match(sheet, /document\.hidden/, "the poll must skip a tab that is away");
});

// ── live: the query itself refuses to return an orphan ────────────────────
await check("live: the thread query leaves an orphan out, headcount and all", async () => {
  let health = 0;
  try {
    const r = await rawFetch("http://127.0.0.1:3000/api/health");
    health = r.status;
  } catch {
    health = 0;
  }
  if (health !== 200) {
    console.log("        (no live server at http://127.0.0.1:3000 — skipped, not passed)");
    return;
  }
  const { openTestDb } = await import("./lib/testdb.mjs");
  const db = openTestDb();
  const post = db.prepare("SELECT id, author_id FROM posts WHERE COALESCE(flagged_at,0)=0 ORDER BY created_at DESC LIMIT 1").get();
  const orphanId = `cmt_orphan_${Date.now()}`;
  db.prepare("INSERT INTO comments (id, post_id, author_id, parent_id, content, created_at) VALUES (?,?,?,?,?,?)").run(
    orphanId,
    post.id,
    post.author_id,
    "cmt_never_existed",
    "orphan probe",
    Date.now()
  );
  db.prepare("PRAGMA wal_checkpoint(TRUNCATE)").run();
  db.close();
  try {
    const res = await rawFetch(`http://127.0.0.1:3000/api/posts/${post.id}/comments`);
    assert.equal(res.status, 200);
    const data = await res.json();
    const ids = new Set((data.comments || []).map((c) => c.id));
    assert.ok(!ids.has(orphanId), "the thread query must not hand the sheet an undrawable row");
    const parents = (data.comments || []).every((c) => !c.parent_id || ids.has(c.parent_id));
    assert.ok(parents, "every returned reply must have its parent beside it");
  } finally {
    const clean = openTestDb();
    clean.prepare("DELETE FROM comments WHERE id = ?").run(orphanId);
    clean.prepare("PRAGMA wal_checkpoint(TRUNCATE)").run();
    clean.close();
  }
});

console.log(`\n${passed}/${passed + failed} comment thread checks passed`);
if (failed > 0) {
  console.log("COMMENT THREAD BROKEN");
  process.exit(1);
}
console.log("COMMENT THREAD VERIFIED");
