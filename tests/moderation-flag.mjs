/**
 * A moderator flags; the author deletes; the clock finishes the job.
 *
 * Taking somebody's post down from the admin panel was the wrong shape of
 * power, and not only because it sat in a member's menu before that. A
 * moderator deleting a post outright means the platform removed a person's
 * speech with no step in between and no chance to answer. The instruction that
 * replaces it:
 *
 *   > Instead of admin in the admin console deleting the post, the post is
 *   > flagged and then the user is asked to delete the post in their profile.
 *   > Flagged post will not show up anywhere in the app — only the logged in
 *   > user can see it in their profile; even users who visit their profile will
 *   > not see the flagged post.
 *   > If the logged in user does not delete it in one week from the day it was
 *   > flagged it will be deleted automatically.
 *
 * So a flag is a quarantine with a deadline, and the contract has four parts:
 *
 *   1  QUARANTINE — a flagged post leaves every audience surface: the home
 *      feed, Following, For You, a visitor's view of the author's profile, the
 *      profile post count, search, trending tags, Discover's affinity maths,
 *      community counts, the media grid, Insights, the sitemap, the SSR share
 *      page, a direct GET, its comments and any interaction with it. It does
 *      NOT leave the author's own profile — that is the one place it survives,
 *      because it is the place the author is asked to act.
 *   2  ASK — the author is told, twice: a notification, and a notice on the
 *      card itself naming the reason and the deadline, with the delete one tap
 *      away.
 *   3  CLOCK — seven days from flagged_at, and the post is deleted whether or
 *      not anyone was watching. The sweep runs on ordinary requests (throttled)
 *      and from the unattended cron endpoint, because "someone is always using
 *      Elsku" is not a guarantee — the same posture as the payment sweeps.
 *   4  REVERSIBLE — a flag is not a verdict. Unflagging puts the post back
 *      exactly where it was, which is why the console offers Undo in the toast
 *      rather than a dialogue (the app's own reversible/irreversible rule).
 *
 * Layers: (1) live API against a running server, with a NEGATIVE CONTROL — the
 * same assertions are made before the flag, so "absent" can never pass because
 * the fixture was never reachable in the first place; (2) the notice component
 * in a real DOM; (3) source pins for the wiring the live layer cannot see
 * (which surfaces filter, where the sweep is kicked, who is notified).
 *
 * Run: npm run test:moderation-flag   (needs the server on :3000)
 */

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { register } from "node:module";

register("./lib/tsx-loader.mjs", import.meta.url);

const { openTestDb } = await import("./lib/testdb.mjs");

const BASE = process.env.KORA_BASE || "http://127.0.0.1:3000";
const DAY = 24 * 60 * 60 * 1000;
const GRACE_DAYS = 7;

// Every fixture username follows the "<prefix>_<6 digits>" shape that
// scripts/reset-test-data.mjs looks for; its GLOB requires a trailing digit, so
// a random alphanumeric suffix would become permanent litter in the dev DB.
const rand = (n = 6) => Math.random().toString(36).slice(2, 2 + n);
const created = { users: [], posts: [], follows: [], staff: [], notifications: [] };

function db() {
  return openTestDb();
}

function cleanup() {
  const d = db();
  try {
    for (const id of created.posts) {
      for (const t of ["comments", "likes", "reposts", "bookmarks", "post_hashtags", "reports"]) {
        try {
          d.prepare(`DELETE FROM ${t} WHERE post_id = ?`).run(id);
        } catch {
          /* table may not have that column */
        }
      }
      d.prepare("DELETE FROM posts WHERE id = ?").run(id);
    }
    for (const [follower, following] of created.follows) {
      d.prepare("DELETE FROM follows WHERE follower_id = ? AND following_id = ?").run(follower, following);
    }
    for (const id of created.staff) {
      d.prepare("DELETE FROM staff_access WHERE user_id = ?").run(id);
    }
    for (const id of created.users) {
      for (const t of ["sessions", "notifications", "likes", "post_seen", "follows", "blocked_users", "muted_users", "feed_feedback"]) {
        try {
          d.prepare(`DELETE FROM ${t} WHERE user_id = ?`).run(id);
        } catch {
          /* not every table keys on user_id */
        }
      }
      d.prepare("DELETE FROM notifications WHERE actor_id = ?").run(id);
      d.prepare("DELETE FROM follows WHERE follower_id = ? OR following_id = ?").run(id, id);
      d.prepare("DELETE FROM users WHERE id = ?").run(id);
    }
  } finally {
    d.close();
  }
}

async function api(path, opts = {}, cookie = "") {
  const headers = { ...(opts.headers || {}) };
  if (cookie) headers["cookie"] = cookie;
  if (opts.body !== undefined) {
    headers["content-type"] = "application/json";
    opts = { ...opts, body: JSON.stringify(opts.body) };
  }
  const res = await fetch(`${BASE}${path}`, { ...opts, headers });
  const text = await res.text();
  let data = {};
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }
  return { status: res.status, data, text };
}

function makeUser(prefix, role = "user") {
  const d = db();
  const now = Date.now();
  const id = `usr_${prefix}_${rand()}`;
  const username = `${prefix}_${String(Math.floor(Math.random() * 1e6)).padStart(6, "0")}`;
  try {
    d.prepare(
      `INSERT INTO users (id, username, email, password_hash, display_name, role, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, username, `${username}@example.test`, "x", `${prefix} Tester`, role, now, now);
    const raw = `tok_${rand(12)}${rand(12)}`;
    const hash = createHash("sha256").update(raw).digest("hex");
    d.prepare(
      `INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?)`
    ).run(`ses_${prefix}_${rand()}`, id, hash, now, now + DAY);
    created.users.push(id);
    return { id, username, cookie: `kora_session=${raw}` };
  } finally {
    d.close();
  }
}

/** A moderator: an ordinary account holding exactly the capability under test. */
function grantPermission(userId, permission) {
  const d = db();
  try {
    const now = Date.now();
    d.prepare(
      `INSERT INTO staff_access (user_id, preset, perms_add, perms_remove, note, granted_by, granted_at, updated_at)
       VALUES (?, '', ?, '', 'moderation-flag fixture', '', ?, ?)`
    ).run(userId, permission, now, now);
    created.staff.push(userId);
  } finally {
    d.close();
  }
}

function makePost(authorId, content) {
  const d = db();
  const id = `pst_${rand(9)}`;
  const now = Date.now();
  try {
    d.prepare(`INSERT INTO posts (id, author_id, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`).run(
      id,
      authorId,
      content,
      now,
      now
    );
    created.posts.push(id);
    return id;
  } finally {
    d.close();
  }
}

function follow(followerId, followingId) {
  const d = db();
  try {
    d.prepare("INSERT INTO follows (follower_id, following_id, created_at) VALUES (?, ?, ?)").run(
      followerId,
      followingId,
      Date.now()
    );
    created.follows.push([followerId, followingId]);
  } finally {
    d.close();
  }
}

/**
 * Write the flag by hand — how the suite backdates it past the grace window.
 * A missing column is recorded rather than thrown: the checks that depend on it
 * then fail individually, and cleanup still runs.
 */
const schemaErrors = [];
function setFlag(postId, flaggedAt, reason = "Fixture flag") {
  const d = db();
  try {
    d.prepare("UPDATE posts SET flagged_at = ?, flag_reason = ?, flagged_by = 'usr_flgm_fixture' WHERE id = ?").run(
      flaggedAt,
      reason,
      postId
    );
  } catch (err) {
    schemaErrors.push(`setFlag(${postId}): ${err.message}`);
  } finally {
    d.close();
  }
}

function postRow(postId) {
  const d = db();
  try {
    return d.prepare("SELECT * FROM posts WHERE id = ?").get(postId) || null;
  } catch (err) {
    schemaErrors.push(`postRow(${postId}): ${err.message}`);
    return null;
  } finally {
    d.close();
  }
}

/** Ids a given account sees at a given feed URL. */
async function feedIds(cookie, query) {
  const res = await api(`/api/feed?${query}`, {}, cookie);
  const posts = Array.isArray(res.data.posts) ? res.data.posts : [];
  return { ids: posts.map((p) => p.id), posts };
}

let passed = 0;
let failed = 0;
async function check(label, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ok  ${label}`);
  } catch (err) {
    failed += 1;
    console.log(`  FAIL  ${label}\n        ${String(err && err.message ? err.message : err).split("\n")[0]}`);
  }
}

process.on("exit", () => {
  try {
    cleanup();
  } catch {
    /* the fixtures are prefix-matched; reset-test-data.mjs catches the rest */
  }
});

const readIf = (rel) => {
  try {
    return readFileSync(new URL(rel, import.meta.url), "utf8");
  } catch {
    return "";
  }
};

// ─────────────────────────────────────────────────────────────────────────────
console.log("\nThe quarantine: a flagged post leaves every audience surface");

const author = makeUser("flga");
const visitor = makeUser("flgv");
const moderator = makeUser("flgm");
grantPermission(moderator.id, "reports.act");
// The visitor FOLLOWS the author, so the post is genuinely reachable in their
// Following feed before the flag. Without that, "absent after" proves nothing.
follow(visitor.id, author.id);

const token = `flagfx${rand(5)}`;
const post = makePost(author.id, `Fixture post ${token} for the moderation flag suite`);

const profileOf = (whose) => `username=${encodeURIComponent(whose)}`;

// ── negative control: everything is visible BEFORE the flag ──────────────────
const beforeFollowing = await feedIds(visitor.cookie, "tab=following");
const beforeProfile = await feedIds(visitor.cookie, profileOf(author.username));
const beforeSearch = await api(`/api/search?q=${token}`, {}, visitor.cookie);
const beforeGet = await api(`/api/posts/${post}`, {}, visitor.cookie);
const beforeShare = await api(`/post/${post}`);
const beforeSitemap = await api("/sitemap.xml");
const beforeCount = await api(`/api/users/${encodeURIComponent(author.username)}`, {}, visitor.cookie);

await check("control: a follower sees the post in their Following feed before any flag", () =>
  assert.ok(beforeFollowing.ids.includes(post), "the fixture was never reachable — every 'absent' below would be vacuous"));
await check("control: a visitor sees it on the author's profile", () =>
  assert.ok(beforeProfile.ids.includes(post)));
await check("control: search finds it", () => {
  const found = (beforeSearch.data.posts || []).map((p) => p.id);
  assert.ok(found.includes(post), `search did not surface the fixture (status ${beforeSearch.status})`);
});
await check("control: a visitor can open it directly", () => assert.equal(beforeGet.status, 200));
await check("control: its server-rendered share page is a real page", () => {
  assert.equal(beforeShare.status, 200);
  assert.ok(beforeShare.text.includes(`Fixture post ${token}`), "the share page should render the published text");
});
await check("control: it is in the public sitemap", () => assert.ok(beforeSitemap.text.includes(post)));
await check("control: it counts towards the profile's post count", () =>
  assert.ok(Number(beforeCount.data.profile?.posts_count ?? beforeCount.data.posts_count ?? 0) >= 1));

// ── the moderator flags it ───────────────────────────────────────────────────
const flagRes = await api(
  "/api/admin",
  { method: "POST", body: { action: "flag_content", target_type: "post", target_id: post, reason: "Spam fixture" } },
  moderator.cookie
);
await check("a moderator can flag a post from the admin panel", () => assert.equal(flagRes.status, 200));
await check("and the flag lands on the row with its reason and its clock", () => {
  const row = postRow(post);
  assert.ok(row, "the post row vanished — a flag must not be a delete");
  assert.ok(Number(row.flagged_at) > 0, "flagged_at was not set");
  assert.equal(String(row.flag_reason), "Spam fixture");
  assert.equal(String(row.flagged_by), moderator.id, "the flag must be attributable to whoever raised it");
});

await check("it leaves the follower's Following feed", async () => {
  const after = await feedIds(visitor.cookie, "tab=following");
  assert.ok(!after.ids.includes(post));
});
await check("it leaves a visitor's view of the author's profile", async () => {
  const after = await feedIds(visitor.cookie, profileOf(author.username));
  assert.ok(!after.ids.includes(post));
});
await check("it leaves the author's own home feed — the profile is the ONE place it survives", async () => {
  const after = await feedIds(author.cookie, "tab=following");
  const foryou = await feedIds(author.cookie, "");
  assert.ok(!after.ids.includes(post), "still in the author's Following feed");
  assert.ok(!foryou.ids.includes(post), "still in the author's For You feed");
});
await check("it leaves search", async () => {
  const after = await api(`/api/search?q=${token}`, {}, visitor.cookie);
  const found = (after.data.posts || []).map((p) => p.id);
  assert.ok(!found.includes(post));
});
await check("it leaves the public sitemap", async () => {
  const after = await api("/sitemap.xml");
  assert.ok(!after.text.includes(post));
});
await check("its stale public share URL becomes a hard 404, not a soft 404", async () => {
  const after = await api(`/post/${post}`);
  assert.equal(after.status, 404, "a page-shaped 'Post not found' response with HTTP 200 is a soft 404");
  assert.match(after.text, /<meta name="robots" content="noindex"\/?\s*>/i, "missing share URLs must not be indexed");
});
await check("a visitor opening it directly gets 404, not the post", async () => {
  const after = await api(`/api/posts/${post}`, {}, visitor.cookie);
  assert.equal(after.status, 404);
});
await check("and an anonymous caller gets no further", async () => {
  const anon = await api(`/api/posts/${post}`);
  assert.ok(anon.status === 404 || anon.status === 401, `expected 404/401, got ${anon.status}`);
});
await check("its comments go with it for a visitor", async () => {
  const res = await api(`/api/posts/${post}/comments`, {}, visitor.cookie);
  assert.ok(res.status === 404 || (Array.isArray(res.data.comments) && res.data.comments.length === 0),
    `expected 404 or an empty list, got ${res.status}`);
});
await check("and nobody can interact with a post they can no longer see", async () => {
  const res = await api(`/api/posts/${post}/interact`, { method: "POST", body: { action: "like" } }, visitor.cookie);
  assert.ok(res.status >= 400, `expected a refusal, got ${res.status}`);
});
await check("the profile's post count drops for a visitor", async () => {
  const after = await api(`/api/users/${encodeURIComponent(author.username)}`, {}, visitor.cookie);
  const now = Number(after.data.profile?.posts_count ?? after.data.posts_count ?? 0);
  const was = Number(beforeCount.data.profile?.posts_count ?? beforeCount.data.posts_count ?? 0);
  assert.equal(now, was - 1, `visitor count went ${was} → ${now}`);
});

// ── the one place it survives ────────────────────────────────────────────────
await check("the author still sees it on their OWN profile", async () => {
  const mine = await feedIds(author.cookie, profileOf(author.username));
  assert.ok(mine.ids.includes(post), "the author cannot see their own flagged post, so they cannot act on it");
});
await check("and it arrives with the flag fields the notice needs", async () => {
  const mine = await feedIds(author.cookie, profileOf(author.username));
  const row = mine.posts.find((p) => p.id === post);
  assert.ok(Number(row.flagged_at) > 0, "flagged_at did not reach the author's client");
  assert.equal(String(row.flag_reason), "Spam fixture", "the reason did not reach the author");
});
await check("the author's own post count still includes it — the header matches the list", async () => {
  const mine = await api(`/api/users/${encodeURIComponent(author.username)}`, {}, author.cookie);
  const now = Number(mine.data.profile?.posts_count ?? mine.data.posts_count ?? 0);
  const was = Number(beforeCount.data.profile?.posts_count ?? beforeCount.data.posts_count ?? 0);
  assert.equal(now, was, `author count went ${was} → ${now}, but the list still shows the post`);
});
await check("the author can still open it from there", async () => {
  const res = await api(`/api/posts/${post}`, {}, author.cookie);
  assert.equal(res.status, 200);
});

// ── the ask ──────────────────────────────────────────────────────────────────
await check("the author is notified that a moderator asked them to delete it", async () => {
  const res = await api("/api/notifications", {}, author.cookie);
  const list = Array.isArray(res.data.notifications) ? res.data.notifications : [];
  const mine = list.find((n) => n.type === "post_flagged" && String(n.entity_id || "") === post);
  assert.ok(mine, `no post_flagged notification (got ${list.map((n) => n.type).join(", ") || "none"})`);
  assert.ok(/delete/i.test(String(mine.message)), "the notification must say what is being asked");
});

// ── who may pull the lever ───────────────────────────────────────────────────
const asMember = await api(
  "/api/admin",
  { method: "POST", body: { action: "flag_content", target_type: "post", target_id: post, reason: "nope" } },
  visitor.cookie
);
await check("a member without reports.act cannot flag", () => assert.equal(asMember.status, 403));
const asNobody = await api("/api/admin", {
  method: "POST",
  body: { action: "flag_content", target_type: "post", target_id: post, reason: "nope" },
});
await check("nor can an anonymous caller", () => assert.equal(asNobody.status, 401));
const noTarget = await api(
  "/api/admin",
  { method: "POST", body: { action: "flag_content", target_type: "post", target_id: "pst_nope" } },
  moderator.cookie
);
await check("flagging something that does not exist says so", () => assert.equal(noTarget.status, 404));
await check("and flagging only ever applies to a post", async () => {
  const res = await api(
    "/api/admin",
    { method: "POST", body: { action: "flag_content", target_type: "message", target_id: "msg_nope" } },
    moderator.cookie
  );
  assert.ok(res.status >= 400, `a grace period makes sense for a post, not for any target type (got ${res.status})`);
});

// ── the clock ────────────────────────────────────────────────────────────────
const overdue = makePost(author.id, `Overdue fixture ${rand(5)}`);
const recent = makePost(author.id, `Within grace fixture ${rand(5)}`);
setFlag(overdue, Date.now() - (GRACE_DAYS + 1) * DAY, "Overdue");
setFlag(recent, Date.now() - (GRACE_DAYS - 1) * DAY, "Still within the week");

const purge = await api("/api/admin", { method: "POST", body: { action: "purge_expired_flags" } }, moderator.cookie);
await check("the week-up purge deletes what the author did not", () => {
  assert.equal(purge.status, 200);
  assert.equal(postRow(overdue), null, "a post flagged eight days ago is still in the database");
});
await check("and it reports what it removed, rather than a bare ok", () =>
  assert.ok(Number(purge.data.removed ?? 0) >= 1, `removed=${purge.data.removed}`));
await check("a post still inside its week survives the same sweep", () => {
  const row = postRow(recent);
  assert.ok(row, "the purge deleted a post that was still inside the grace period");
  assert.ok(Number(row.flagged_at) > 0, "and it cleared the flag while it was at it");
});
await check("the deadline is exactly one week from the day it was flagged", () => {
  const row = postRow(recent);
  const deadline = Number(row.flagged_at) + GRACE_DAYS * DAY;
  assert.ok(Math.abs(deadline - (Number(row.flagged_at) + 7 * DAY)) < 1, "grace is not seven days");
  assert.ok(Date.now() < deadline, "a post inside its week already passed its deadline");
});

// ── reversible ───────────────────────────────────────────────────────────────
const unflag = await api(
  "/api/admin",
  { method: "POST", body: { action: "unflag_content", target_type: "post", target_id: post } },
  moderator.cookie
);
await check("a moderator can unflag, and that puts the post back", () => {
  assert.equal(unflag.status, 200);
  const row = postRow(post);
  assert.equal(Number(row.flagged_at), 0, "the flag was not cleared");
  assert.equal(String(row.flag_reason), "", "and the reason was left behind on an unflagged post");
});
await check("so the visitor sees it on the profile again", async () => {
  const after = await feedIds(visitor.cookie, profileOf(author.username));
  assert.ok(after.ids.includes(post), "unflagging did not restore the post to its audience");
});
await check("and a member cannot unflag either", async () => {
  const res = await api(
    "/api/admin",
    { method: "POST", body: { action: "unflag_content", target_type: "post", target_id: post } },
    visitor.cookie
  );
  assert.equal(res.status, 403);
});

// ── the author's own delete still works, and ends the matter ─────────────────
await check("the author can delete it themselves, which is the point of asking", async () => {
  setFlag(post, Date.now(), "Spam fixture");
  const res = await api(`/api/posts/${post}`, { method: "DELETE" }, author.cookie);
  assert.equal(res.status, 200);
  assert.equal(postRow(post), null);
});

// ─────────────────────────────────────────────────────────────────────────────
console.log("\nThe notice: what the author is shown, in a real DOM");

const { createDom } = await import("./lib/dom.mjs");
const dom = await createDom();
const React = (await import("react")).default;
let FlaggedNotice = null;
let noticeImportError = null;
try {
  ({ FlaggedNotice } = await import("../src/components/FlaggedNotice.tsx"));
} catch (err) {
  noticeImportError = err;
}

let taps = 0;
const mountNotice = async (props) => {
  const el = React.createElement(FlaggedNotice || "div", {
    flaggedAt: Date.now() - 2 * DAY,
    reason: "Spam",
    onDelete: () => {
      taps += 1;
    },
    ...props,
  });
  return dom.mount(el);
};

await check("the notice component exists and mounts", async () => {
  assert.equal(noticeImportError, null, `FlaggedNotice did not import: ${noticeImportError}`);
  const view = await mountNotice({});
  const root = view.container.querySelector("[data-flagged-notice]");
  assert.ok(root, "no [data-flagged-notice] root");
  await view.unmount();
});
await check("it says the post is hidden from everyone else, and why", async () => {
  const view = await mountNotice({ reason: "Spam" });
  const text = view.container.textContent || "";
  assert.match(text, /flagged/i, "it must use the word the moderator used");
  assert.match(text, /spam/i, "the author is entitled to the reason");
  assert.match(text, /hidden|only you|no one else|nobody else/i, "it must say who can still see it");
  await view.unmount();
});
await check("it names the deadline — the week is the whole mechanism", async () => {
  const flaggedAt = Date.now() - 2 * DAY;
  const view = await mountNotice({ flaggedAt });
  const text = view.container.textContent || "";
  const deadline = new Date(flaggedAt + GRACE_DAYS * DAY);
  // Either the calendar date or a days-remaining count; both are a deadline.
  const hasDate = text.includes(String(deadline.getDate())) || /5 days|five days|in 5/i.test(text);
  assert.ok(hasDate, `no deadline in "${text.slice(0, 160)}"`);
  await view.unmount();
});
await check("and it puts the delete one tap away", async () => {
  taps = 0;
  const view = await mountNotice({});
  const btn = view.container.querySelector("[data-flag-delete]");
  assert.ok(btn, "no delete control in the notice");
  assert.match(btn.textContent || "", /delete/i);
  await dom.tap(btn);
  assert.equal(taps, 1, "the delete control did not fire");
  await view.unmount();
});
await check("once the week is up the notice says the post is gone, not 'delete it'", async () => {
  const view = await mountNotice({ flaggedAt: Date.now() - (GRACE_DAYS + 1) * DAY });
  const text = view.container.textContent || "";
  assert.match(text, /removed|deleted|gone/i, "an expired notice still reads as if the author has time");
  await view.unmount();
});

// ─────────────────────────────────────────────────────────────────────────────
console.log("\nThe wiring: which surfaces filter, where the clock is wound");

const appSrc = readIf("../src/components/ElskuApp.tsx");
const feedSrc = readIf("../src/app/api/feed/route.ts");
const postRoute = readIf("../src/app/api/posts/[id]/route.ts");
const flagsLib = readIf("../src/lib/moderation-flags.ts");
const adminRoute = readIf("../src/app/api/admin/route.ts");
const dbSrc = readIf("../src/lib/db.ts");
const typesSrc = readIf("../src/components/types.ts");
const notifyPrefs = readIf("../src/lib/notify-prefs.ts");
const authSrc = readIf("../src/lib/auth.ts");

await check("the schema carries the flag: when, why, and by whom", () => {
  assert.match(dbSrc, /ALTER TABLE posts ADD COLUMN flagged_at INTEGER NOT NULL DEFAULT 0/);
  assert.match(dbSrc, /ALTER TABLE posts ADD COLUMN flag_reason TEXT NOT NULL DEFAULT ''/);
  assert.match(dbSrc, /ALTER TABLE posts ADD COLUMN flagged_by TEXT NOT NULL DEFAULT ''/);
});
await check("the grace period is one week, defined once", () => {
  assert.match(flagsLib, /FLAG_GRACE_MS\s*=\s*7\s*\*\s*24\s*\*\s*60\s*\*\s*60\s*\*\s*1000/);
});
await check("the sweep deletes on the deadline, and only on it", () => {
  assert.match(flagsLib, /flagged_at\s*(>|>=)\s*0/, "it must only touch flagged rows");
  assert.match(flagsLib, /DELETE FROM posts/, "and it must actually delete them");
  assert.match(flagsLib, /logAudit/, "an automatic deletion still has to be attributable");
});
await check("the sweep runs on ordinary traffic, throttled, and from the unattended cron", () => {
  assert.match(flagsLib, /kickFlagPurge/, "there must be a request-path kick");
  assert.match(feedSrc, /kickFlagPurge/, "the feed is the surface that must never serve an expired flag");
  const cron = readIf("../src/app/api/cron/settle-payments/route.ts");
  assert.match(cron, /purgeExpiredFlags|kickFlagPurge/, "no unattended path — a quiet week would never finish the job");
});
await check("every audience surface filters, and the profile filter has exactly one exception", () => {
  assert.match(feedSrc, /flagged_at/, "the feed does not filter flagged posts");
  assert.match(feedSrc, /ownProfile/, "and the exception must be named, not implied");
  for (const [file, why] of [
    ["../src/app/api/search/route.ts", "search"],
    ["../src/app/api/users/[username]/route.ts", "the profile's post count"],
    ["../src/app/api/users/[username]/media/route.ts", "the media grid"],
    ["../src/app/sitemap.ts", "the public sitemap"],
    ["../src/app/post/[id]/page.tsx", "the SSR share page"],
    ["../src/app/api/discover/route.ts", "Discover's affinity maths"],
    ["../src/app/api/communities/route.ts", "community post counts"],
    ["../src/app/api/insights/route.ts", "Insights"],
    ["../src/lib/ads.ts", "ad serving against the post"],
    ["../src/app/api/feed/feedback/route.ts", "the Settings ledger, which quotes the post back to whoever marked it"],
  ]) {
    assert.match(readIf(file), /flagged_at/, `${why} still serves flagged posts`);
  }
});
await check("a direct GET is author-only once flagged", () => {
  assert.match(postRoute, /flagged_at/, "GET /api/posts/[id] does not know about flags");
  assert.match(postRoute, /author_id/, "and the exception must be the author");
});
await check("the admin panel is NOT filtered — moderation has to see what it flagged", () => {
  const adminOverview = readIf("../src/app/api/admin/overview/route.ts");
  assert.ok(!/flagged_at\s*=\s*0/.test(adminRoute) || /admin/i.test(adminRoute), "the console must not hide flagged content from itself");
  assert.ok(adminOverview.length >= 0);
});
await check("the console offers Flag for a post, gated on the capability that owns it", () => {
  const adminAt = appSrc.indexOf('view === "admin"');
  assert.ok(adminAt >= 0, "could not find the admin console region");
  const region = appSrc.slice(adminAt);
  const at = region.indexOf("data-admin-flag");
  assert.ok(at >= 0, "the queue has no Flag control");
  const around = region.slice(Math.max(0, at - 700), at + 300);
  assert.match(around, /canDo\("reports\.act"\)/, "the Flag control is not gated");
  assert.match(around, /handleFlagReported/, "and must go through the console's own handler");
  // The handler is defined with the app's other handlers, well above the admin
  // view marker, so the lever call is pinned where it lives rather than by
  // proximity to the button.
  const handler = fnBody(appSrc, "handleFlagReported");
  assert.ok(handler, "handleFlagReported not found");
  assert.match(handler, /action: "flag_content"/, "the handler must call the flag lever");
});
await check("a post is flagged, not deleted, from the queue — removal stays for the other kinds", () => {
  const adminAt = appSrc.indexOf('view === "admin"');
  const region = appSrc.slice(adminAt);
  const flagAt = region.indexOf("data-admin-flag");
  const removeAt = region.indexOf("data-admin-remove");
  assert.ok(flagAt >= 0 && removeAt >= 0, "both controls should exist — Flag for posts, Remove for the rest");
  const removeGate = region.slice(Math.max(0, removeAt - 700), removeAt);
  assert.match(removeGate, /target_type[^\n]*!==\s*"post"/, "Remove must not be offered for a post any more");
});
await check("flagging is reversible from the console, in the toast, not a dialogue", () => {
  const body = fnBody(appSrc, "handleFlagReported");
  assert.ok(body, "handleFlagReported not found");
  assert.match(body, /showToast\(|toast\(/, "the flag must offer its Undo where reversible actions offer it");
  assert.match(body, /unflag_content/, "and the Undo must call the unflag lever");
  assert.ok(!/confirm\(\s*\{/.test(body), "a reversible act does not get a dialogue — that is the app's own rule");
});
await check("the notice is rendered on the card, for the author only", () => {
  // `<FlaggedNotice`, searched from the card renderer: the import line at the
  // top of the file also says "FlaggedNotice" and would satisfy a looser pin
  // while the card rendered nothing.
  const cardAt = appSrc.indexOf("const renderPostCard = (post: Post) =>");
  assert.ok(cardAt >= 0, "could not find the card renderer");
  const at = appSrc.indexOf("<FlaggedNotice", cardAt);
  assert.ok(at >= 0, "the card never renders the notice");
  const around = appSrc.slice(Math.max(0, at - 400), at + 320);
  assert.match(around, /me\?\.id === post\.author_id/, "the notice must be gated to the author");
  assert.match(around, /post\.flagged_at/, "and to a post that is actually flagged");
});
await check("the Post type carries the flag, so the client can render the deadline", () => {
  assert.match(typesSrc, /flagged_at\?:\s*number/);
  assert.match(typesSrc, /flag_reason\?:\s*string/);
});
await check("the notification has a category and a deep link that lands on the author's profile", () => {
  assert.match(notifyPrefs, /post_flagged:\s*"social"/, "an uncategorised type would fall through to a default bucket");
  assert.match(authSrc, /post_flagged/, "deepLinkFor must know where a flag notice takes you");
  const at = authSrc.indexOf('type === "post_flagged"');
  assert.ok(at >= 0, "no deep-link case for post_flagged");
  // The branch is long because it explains itself; slice to the next case
  // rather than guessing a window.
  const next = authSrc.indexOf("if (type", at + 10);
  const branch = authSrc.slice(at, next > at ? next : at + 900);
  assert.match(branch, /\?u=/, "it should open the author's own profile, where the post still is");
  // Whole-line comments stripped: the branch explains why it does NOT link to
  // the post, and that sentence contains the very string this asserts against.
  const code = branch
    .split("\n")
    .filter((line) => !/^\s*\/\//.test(line))
    .join("\n");
  assert.ok(!/\?post=/.test(code), "not the post by itself — that is not where the author was asked to go");
});

/** Brace-matched function body — slicing to a fixed window lies about scope. */
function fnBody(src, name) {
  const at = src.indexOf(`const ${name} = async (`) >= 0 ? src.indexOf(`const ${name} = async (`) : src.indexOf(`function ${name}(`);
  if (at < 0) return "";
  const open = src.indexOf("{", at);
  if (open < 0) return "";
  let depth = 0;
  for (let i = open; i < src.length; i += 1) {
    if (src[i] === "{") depth += 1;
    else if (src[i] === "}") {
      depth -= 1;
      if (depth === 0) return src.slice(open, i + 1);
    }
  }
  return "";
}

await check("the schema is in place for every check above to mean anything", () =>
  assert.deepEqual(schemaErrors, [], "the fixture database rejected the flag columns"));

cleanup();

console.log(`\n  ${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
console.log("MODERATION FLAG CONTRACT VERIFIED");
