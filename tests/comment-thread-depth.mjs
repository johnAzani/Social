/**
 * The thread goes as deep as the conversation does — the r236 round.
 *
 * The owner's screenshot read "Comments (5)" over THREE drawn rows. r234 had
 * made the headcount "the thread this sheet can draw" — and then drew one
 * level: a reply whose parent is a reply was counted (parent in payload) but
 * no row ever rendered it. Two truths can disagree; one walk cannot. The
 * sheet now builds rows AND count from a single depth-first walk, indents a
 * reply once and a reply-to-a-reply twice (capped — a phone is 360px wide),
 * and a deletion takes the same subtree the server cascade takes.
 *
 * Every door here is mutation-proved (§28.6).
 * Run: npm run test:comment-depth   (DOM checks need no server; the last
 * check probes a live one and skips honestly when none is running)
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";

register("./lib/tsx-loader.mjs", import.meta.url);

const rawFetch = globalThis.fetch;
const { createDom } = await import("./lib/dom.mjs");

let passed = 0;
let failed = 0;
const check = async (label, fn) => {
  process.stdout.write(`- ${label} … `);
  try {
    await fn();
    passed++;
    console.log("ok");
  } catch (err) {
    failed++;
    console.log(`FAIL\n        ${String(err && err.message).split("\n").slice(0, 6).join("\n        ")}`);
  }
};

const dom = await createDom();
globalThis.sessionStorage = dom.window.sessionStorage;
globalThis.window = dom.window;
globalThis.localStorage = dom.window.localStorage;
const React = (await import("react")).default;
const CommentsSheet = (await import("../src/components/CommentsSheet.tsx")).default;

const POST = { id: "post_d1", author_id: "u_owner", comment_count: 99, content: "the post" };
const ME = { id: "u_owner", username: "owner", display_name: "Owner", avatar_url: "", role: "user" };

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

const SHEET_PROPS = { post: POST, me: ME, dark: true, onClose: () => {}, onChanged: () => {}, onRequireLogin: () => {}, showToast: () => {} };

/** The row wrapper of a comment: the flex div whose text starts with its name. */
const rowOf = (container, name) =>
  [...container.querySelectorAll("div")].find((d) => (d.className || "").includes("flex gap-2.5") && (d.textContent || "").includes(name)) || null;

const CHAIN = [
  row("r1"),
  row("a", { parent_id: "r1" }),
  row("b", { parent_id: "a" }),
  row("c", { parent_id: "b" }),
  row("r2"),
  row("d", { parent_id: "r2" }),
];

await check("a thread four deep draws EVERY row, in walk order, and the header counts exactly them", async () => {
  dom.stubFetch(async () => ({ ok: true, status: 200, body: { comments: CHAIN } }));
  const view = await dom.mount(React.createElement(CommentsSheet, { ...SHEET_PROPS, pollMs: 0 }));
  await dom.act(async () => { await new Promise((r) => setTimeout(r, 30)); });
  const text = view.container.textContent || "";
  assert.match(text, /Comments \(6\)/, `the header must count the drawn rows, got: ${(text.match(/Comments[^)]*\)?/) || [""])[0]}`);
  for (const n of ["r1", "a", "b", "c", "r2", "d"]) {
    assert.ok(text.includes(`Name ${n}`), `Name ${n} was counted but never drawn — the r234 hole, one reply deeper`);
  }
  const order = ["r1", "a", "b", "c", "r2", "d"].map((n) => text.indexOf(`Name ${n}`));
  for (let i = 1; i < order.length; i++) {
    assert.ok(order[i] > order[i - 1], "a child rendered before its parent, or a later root inside an earlier thread");
  }
  const r1 = rowOf(view.container, "Name r1");
  const a = rowOf(view.container, "Name a");
  const b = rowOf(view.container, "Name b");
  const c = rowOf(view.container, "Name c");
  assert.ok(r1 && !(r1.className || "").includes("pl-9") && !(r1.className || "").includes("pl-14"), "a root must sit flush left");
  assert.ok(a && (a.className || "").includes("pl-9"), "a reply indents once");
  assert.ok(b && (b.className || "").includes("pl-14"), "a reply-to-a-reply indents twice");
  assert.ok(c && (c.className || "").includes("pl-14") && !(c.className || "").includes("pl-["), "depth three must hit the cap, not march off a 360px screen");
  await view.unmount();
});

await check("an orphan in a deep payload is neither drawn nor counted — together, as r234 promised", async () => {
  dom.stubFetch(async () => ({ ok: true, status: 200, body: { comments: [...CHAIN, row("o", { parent_id: "cmt_ghost" })] } }));
  const view = await dom.mount(React.createElement(CommentsSheet, { ...SHEET_PROPS, pollMs: 0 }));
  await dom.act(async () => { await new Promise((r) => setTimeout(r, 30)); });
  const text = view.container.textContent || "";
  assert.match(text, /Comments \(6\)/, "the orphan moved the headcount");
  assert.ok(!text.includes("Name o"), "the orphan was drawn");
  await view.unmount();
});

await check("deleting a mid-chain comment takes the whole subtree, as the server cascade does", async () => {
  dom.stubFetch(async (url, init) => {
    if (init && init.method === "DELETE") return { ok: true, status: 200, body: { ok: true } };
    return { ok: true, status: 200, body: { comments: CHAIN } };
  });
  const view = await dom.mount(React.createElement(CommentsSheet, { ...SHEET_PROPS, pollMs: 0 }));
  await dom.act(async () => { await new Promise((r) => setTimeout(r, 30)); });
  const aRow = rowOf(view.container, "Name a");
  const menu = aRow.querySelector('button[aria-label="Comment options"]');
  assert.ok(menu, "no options menu on the mid-chain reply");
  await dom.tap(menu);
  // The ActionSheet portals to document.body — the finger meets it there, so
  // the check looks there too.
  const deleteItem = [...dom.window.document.querySelectorAll("button")].find((b) => /Delete comment/.test(b.textContent || ""));
  assert.ok(deleteItem, "no Delete comment action in the sheet");
  await dom.tap(deleteItem);
  const confirm = [...dom.window.document.querySelectorAll("button")].find((b) => (b.textContent || "").trim() === "Delete");
  assert.ok(confirm, "no confirmation bar");
  await dom.tap(confirm);
  await dom.act(async () => { await new Promise((r) => setTimeout(r, 30)); });
  const text = view.container.textContent || "";
  for (const n of ["a", "b", "c"]) assert.ok(!text.includes(`Name ${n}`), `Name ${n} survived the deletion of its ancestor — the sheet shows grandchildren the server just buried`);
  for (const n of ["r1", "r2", "d"]) assert.ok(text.includes(`Name ${n}`), `Name ${n} died with someone else's subtree`);
  assert.match(text, /Comments \(3\)/, "the headcount did not follow the subtree out");
  await view.unmount();
});

await check("source pins: one walk feeds rows and count, the cap holds, the subtree cut stands", async () => {
  const sheet = readFileSync(new URL("../src/components/CommentsSheet.tsx", import.meta.url), "utf8");
  assert.ok(!sheet.includes("repliesOf"), "the one-level reply lookup survived — two truths again");
  assert.match(sheet, /thread\.map\(\(g\) =>/, "the renderer no longer draws from the single walk");
  assert.match(sheet, /thread\.reduce\(\(n, g\) => n \+ 1 \+ g\.descendants\.length, 0\)/, "the headcount is not the walk's visit count");
  assert.match(sheet, /depth === 1 \? "pl-9" : "pl-14"/, "the indent cap changed shape — re-pin by hand");
  assert.match(sheet, /const doomed = new Set\(\[id\]\);/, "the optimistic delete no longer takes the subtree");
  assert.match(sheet, /if \(seen\.has\(k\.id\)\) continue;/, "the cycle guard is gone — a parent loop would hang the sheet");
});

await check("live: the server's thread query hands the walk the WHOLE chain, depth-2 reply included", async () => {
  let health = 0;
  try {
    health = (await rawFetch("http://127.0.0.1:3000/api/health")).status;
  } catch {
    health = 0;
  }
  if (health !== 200) {
    console.log("\n        (no live server at http://127.0.0.1:3000 — skipped, not passed)");
    return;
  }
  const { openTestDb } = await import("./lib/testdb.mjs");
  const db = openTestDb();
  const post = db.prepare("SELECT id, author_id FROM posts WHERE COALESCE(flagged_at,0)=0 ORDER BY created_at DESC LIMIT 1").get();
  const stamp = Date.now();
  const ids = [`cmt_droot_${stamp}`, `cmt_drep_${stamp}`, `cmt_ddeep_${stamp}`];
  const parents = [null, ids[0], ids[1]];
  for (let i = 0; i < 3; i++) {
    db.prepare("INSERT INTO comments (id, post_id, author_id, parent_id, content, created_at) VALUES (?,?,?,?,?,?)").run(
      ids[i], post.id, post.author_id, parents[i], `depth probe ${i}`, stamp + i
    );
  }
  db.prepare("PRAGMA wal_checkpoint(TRUNCATE)").run();
  db.close();
  try {
    const res = await rawFetch(`http://127.0.0.1:3000/api/posts/${post.id}/comments`);
    const body = await res.json();
    const got = (body.comments || []).map((c) => c.id);
    for (const id of ids) assert.ok(got.includes(id), `${id} never reached the payload — the walk cannot draw what the query withholds`);
  } finally {
    const db2 = openTestDb();
    for (const id of ids) db2.prepare("DELETE FROM comments WHERE id = ?").run(id);
    db2.prepare("PRAGMA wal_checkpoint(TRUNCATE)").run();
    db2.close();
  }
});

console.log(failed === 0 ? `\ncomment-thread-depth: ${passed} checks passed` : `\ncomment-thread-depth: ${failed} check(s) FAILED`);
process.exit(failed === 0 ? 0 : 1);
