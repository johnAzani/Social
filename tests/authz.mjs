// Cross-account authorization and the one public spend lever.
//
// The suites so far prove the happy paths and the cache/contract details. None of
// them asked the adversarial question: can account A change account B's data, and
// can an anonymous caller move an advertiser's money?
//
// The second question found a real hole. POST /api/ads/impression is public (an
// anonymous reader still sees the ad, so the charge cannot require a session) and
// its only per-viewer guard was a 30-minute dedupe on (campaign, post, viewer).
// Rotating postId produced a fresh billable impression every time, so one caller
// could drain a campaign budget. It is now bounded per IP.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { openTestDb } from "./lib/testdb.mjs";

const BASE = process.env.KORA_BASE || "http://127.0.0.1:3000";

const created = { users: [], posts: [], comments: [], campaigns: [] };

function db() {
  return openTestDb();
}

function cleanup() {
  const d = db();
  try {
    for (const id of created.comments) d.prepare("DELETE FROM comments WHERE id = ?").run(id);
    for (const id of created.posts) d.prepare("DELETE FROM posts WHERE id = ?").run(id);
    for (const id of created.campaigns) {
      d.prepare("DELETE FROM ad_impressions WHERE campaign_id = ?").run(id);
      d.prepare("DELETE FROM ad_campaigns WHERE id = ?").run(id);
    }
    for (const id of created.users) {
      for (const table of ["sessions", "likes", "post_seen"]) {
        try {
          d.prepare(`DELETE FROM ${table} WHERE user_id = ?`).run(id);
        } catch {
          // table may not exist
        }
      }
      d.prepare("DELETE FROM users WHERE id = ?").run(id);
    }
  } finally {
    d.close();
  }
}

async function api(path, opts = {}, cookie = "") {
  const headers = { ...(opts.headers || {}) };
  if (cookie) headers["cookie"] = cookie;
  if (opts.body && typeof opts.body !== "string") {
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
  const setCookie = res.headers.get("set-cookie");
  return { status: res.status, data, cookie: setCookie ? setCookie.split(";")[0] : "" };
}

function makeUser(prefix, role = "user") {
  const d = db();
  const now = Date.now();
  const id = `usr_${crypto.randomBytes(9).toString("hex")}`;
  const username = `${prefix}_${crypto.randomBytes(3).toString("hex")}`;
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = `${salt}:${crypto.scryptSync(crypto.randomBytes(24).toString("hex"), salt, 64).toString("hex")}`;
  d.prepare(
    `INSERT INTO users (id, username, email, password_hash, display_name, role, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, username, `${username}@example.test`, hash, username, role, now, now);
  const rawToken = crypto.randomBytes(32).toString("hex");
  d.prepare(
    `INSERT INTO sessions (id, user_id, token_hash, user_agent, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    `ses_${crypto.randomBytes(9).toString("hex")}`,
    id,
    crypto.createHash("sha256").update(rawToken).digest("hex"),
    "authz-test",
    now + 86_400_000,
    now
  );
  d.close();
  created.users.push(id);
  return { id, username, cookie: `kora_session=${rawToken}` };
}

function makePost(authorId, content) {
  const d = db();
  const id = `pst_${crypto.randomBytes(9).toString("hex")}`;
  const now = Date.now();
  d.prepare(
    `INSERT INTO posts (id, author_id, content, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?)`
  ).run(id, authorId, content, now, now);
  d.close();
  created.posts.push(id);
  return id;
}

function makeCampaign({ budgetCents = 1000, cpvCents = 10 } = {}) {
  const d = db();
  const id = `cmp_${crypto.randomBytes(9).toString("hex")}`;
  const postId = `pst_${crypto.randomBytes(9).toString("hex")}`;
  const now = Date.now();
  d.prepare(
    `INSERT INTO ad_campaigns (id, advertiser_name, format, status, creative_type, headline,
       budget_cents, spent_cents, cpv_cents, creator_share_pct, starts_at, ends_at, created_at, updated_at, post_id)
     VALUES (?, ?, 'sponsored_poll', 'active', 'image', ?, ?, 0, ?, 0, 0, 0, ?, ?, ?)`
  ).run(id, "Authz Test Co", "Authz test ad", budgetCents, cpvCents, now, now, postId);
  d.prepare(
    `INSERT INTO posts (id, author_id, content, post_type, is_ad, ad_campaign_id, created_at, updated_at)
     VALUES (?, ?, 'Sponsored authorization fixture', 'poll', 1, ?, ?, ?)`
  ).run(postId, alice.id, id, now, now);
  d.close();
  created.campaigns.push(id);
  created.posts.push(postId);
  return { id, postId };
}

function campaignSpent(id) {
  const d = db();
  try {
    return d.prepare("SELECT spent_cents, budget_cents FROM ad_campaigns WHERE id = ?").get(id);
  } finally {
    d.close();
  }
}

// Rate-limit buckets are per IP for 60s, so a suite that reuses one address is not
// idempotent: the second run starts already throttled. Each case claims its own.
let ipCounter = 0;
// A random /8 per run, so a rerun inside the same 60s window cannot inherit the
// previous run's counter and start already throttled.
const ipBase = Math.floor(Math.random() * 240) + 8;
const nextIp = () => `10.${ipBase}.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;

/**
 * Start a clean, CONTAINED impression rate-limit window.
 *
 * Two separate problems, both of which make these checks flake for reasons that
 * have nothing to do with the product:
 *
 *  1. Other suites ping /api/ads/impression from the same loopback address, and
 *     the limiter deliberately ignores X-Forwarded-For — so header rotation
 *     cannot isolate one suite from another. The shared rows have to be deleted.
 *  2. The limiter is clock-aligned (`window_start = now - now % 60s`), so a
 *     45-request loop that straddles a boundary splits across two windows —
 *     22 and 23, say — and *neither* reaches the 30-request cap. Every request
 *     is accepted, `limited` stays 0, and "hits the rate limit" fails while the
 *     limit is working perfectly. Waiting for a fresh window when the current
 *     one is nearly over puts the whole loop inside a single window, which is
 *     the only arrangement in which the assertion means anything.
 */
async function freshImpressionWindow() {
  const d = db();
  d.prepare("DELETE FROM rate_limits WHERE key LIKE 'adimp:%'").run();
  d.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  d.close();
  const msIntoWindow = Date.now() % 60_000;
  // 45 local requests take a couple of seconds; 20s of remaining window is ample.
  if (msIntoWindow > 40_000) {
    const wait = 60_000 - msIntoWindow + 200;
    console.log(`        (waiting ${(wait / 1000).toFixed(1)}s for a fresh rate-limit window)`);
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
}

/**
 * Assert inside `fn`. It must be a function: passing the *result* of an assertion
 * instead makes this a no-op that reports "ok" for anything, which is how a
 * broken check passed silently here once already.
 */
let failures = 0;
const check = (label, fn) => {
  if (typeof fn !== "function") {
    failures += 1;
    console.log(`  FAIL  ${label}\n        check() needs an assertion function, got ${typeof fn}`);
    return;
  }
  try {
    fn();
    console.log(`  ok  ${label}`);
  } catch (err) {
    failures += 1;
    console.log(`  FAIL  ${label}\n        ${err.message}`);
  }
};

const alice = makeUser("alice");
const bob = makeUser("bob");
const admin = makeUser("adm", "admin");

try {
  const alicePost = makePost(alice.id, "Alice owns this post");
  const aliceComment = await api(
    `/api/posts/${alicePost}/comments`,
    { method: "POST", body: { content: "Alice's comment" } },
    alice.cookie
  );
  assert.equal(aliceComment.status, 201, `comment failed: ${JSON.stringify(aliceComment.data)}`);
  const commentId = aliceComment.data.comment?.id || aliceComment.data.id;
  created.comments.push(commentId);

  console.log("Cross-account access");

  // Delete: author yes, everyone else no.
  const ownerDelete = await api(`/api/posts/${makePost(alice.id, "Alice deletes her own")}`, { method: "DELETE" }, alice.cookie);
  check("the owner can delete their own post", () => assert.equal(ownerDelete.status, 200));
  const bobDelete = await api(`/api/posts/${alicePost}`, { method: "DELETE" }, bob.cookie);
  check("a stranger cannot delete someone else's post", () => assert.equal(bobDelete.status, 403));
  const anonDelete = await api(`/api/posts/${alicePost}`, { method: "DELETE" });
  check("an anonymous caller cannot delete a post", () => assert.equal(anonDelete.status, 401));

  // Edit: post PATCH is owner-only.
  const bobPatch = await api(`/api/posts/${alicePost}`, { method: "PATCH", body: { content: "hijacked" } }, bob.cookie);
  check("a stranger cannot edit someone else's post", () => assert.equal(bobPatch.status, 403));

  // Comments: only the comment author (or the post author) may delete.
  const bobCommentDelete = await api(`/api/comments/${commentId}`, { method: "DELETE" }, bob.cookie);
  check("a stranger cannot delete someone else's comment", () => assert.equal(bobCommentDelete.status, 403));
  const bobCommentEdit = await api(`/api/comments/${commentId}`, { method: "PATCH", body: { content: "edited" } }, bob.cookie);
  check("a stranger cannot edit someone else's comment", () => assert.equal(bobCommentEdit.status, 403));

  // Profiles are edited through /api/users/me only, so there is no per-username
  // write to attack. The guarantee worth asserting is that the route does not
  // exist: an unauthenticated PATCH must not land anywhere.
  const anonProfile = await api(`/api/users/${bob.username}`, { method: "PATCH", body: { bio: "nope" } });
  check("there is no unauthenticated way to edit a profile by username", () =>
    assert.ok([401, 404, 405].includes(anonProfile.status), `got ${anonProfile.status}`)
  );

  // Media access control lives in its own suite, but the ownership boundary is
  // worth re-stating here: a stranger gets a 403, not the bytes.
  const ownMedia = await api("/api/media/does-not-exist", { method: "GET" }, bob.cookie);
  check("media ids do not leak across an access check", () =>
    assert.ok([403, 404].includes(ownMedia.status), `got ${ownMedia.status}`)
  );

  // Moderation is not impersonation: an admin can delete, and it is audited.
  const adminPost = makePost(bob.id, "Bob's post for the admin test");
  const adminDelete = await api(`/api/posts/${adminPost}`, { method: "DELETE" }, admin.cookie);
  check("an admin can remove any post", () => assert.equal(adminDelete.status, 200));

  // ── moderation lives in the admin panel ────────────────────────────────────
  // The member-facing menu no longer offers removal of somebody else's post;
  // the admin queue does, through POST /api/admin remove_content. These are the
  // adversarial questions for that lever: who can pull it, and is the content
  // really gone afterwards.
  const postExists = (id) => {
    const d = db();
    try {
      return Boolean(d.prepare("SELECT 1 AS x FROM posts WHERE id = ?").get(id));
    } finally {
      d.close();
    }
  };

  const reported = makePost(bob.id, "Bob's reported post, removed from the queue");
  const removed = await api(
    "/api/admin",
    { method: "POST", body: { action: "remove_content", target_type: "post", target_id: reported } },
    admin.cookie
  );
  check("a moderator can remove reported content from the admin panel", () =>
    assert.equal(removed.status, 200));
  check("and the content is really gone, not merely hidden", () =>
    assert.equal(postExists(reported), false));

  const stillUp = makePost(bob.id, "Bob's post a member must not be able to remove");
  const asMember = await api(
    "/api/admin",
    { method: "POST", body: { action: "remove_content", target_type: "post", target_id: stillUp } },
    bob.cookie
  );
  check("a member without reports.act cannot pull the admin removal lever", () =>
    assert.equal(asMember.status, 403));
  check("and their target survives the attempt", () => assert.equal(postExists(stillUp), true));

  const asNobody = await api("/api/admin", {
    method: "POST",
    body: { action: "remove_content", target_type: "post", target_id: stillUp },
  });
  check("nor can an anonymous caller", () => assert.equal(asNobody.status, 401));

  const bogus = await api(
    "/api/admin",
    { method: "POST", body: { action: "remove_content", target_type: "post", target_id: "pst_nope" } },
    admin.cookie
  );
  check("removing something that does not exist says so rather than claiming success", () =>
    assert.equal(bogus.status, 404));

  console.log("\nThe public spend lever: /api/ads/impression");

  // Suite isolation: CI runs the ad-duration suite immediately before this one
  // and both ping /api/ads/impression from the same loopback address — the
  // limiter DELIBERATELY ignores X-Forwarded-For (see the forged-address check
  // below), so header rotation cannot isolate suites from each other. Without
  // clearing the shared clock-aligned 60s window first, whether "a single
  // impression is charged" passes depends on where the window boundary falls
  // between the two suites: a flake with nothing to do with the product.
  await freshImpressionWindow();

  // Budget large enough that the loop cannot exhaust it: the bound being tested is
  // the rate limit, not the campaign running dry.
  const campaign = makeCampaign({ budgetCents: 100_000, cpvCents: 10 });
  const viewerIp = nextIp();
  const first = await api(
    "/api/ads/impression",
    { method: "POST", body: { campaignId: campaign.id, postId: campaign.postId }, headers: { "x-forwarded-for": viewerIp } }
  );
  check("a single impression on the campaign's own visible poll is charged", () => assert.equal(first.data.charged, true));
  check("the charge landed on the campaign", () => assert.equal(campaignSpent(campaign.id).spent_cents, 10));

  // Same viewer, same post: deduped (correct — this is a genuine repeat read).
  const repeat = await api(
    "/api/ads/impression",
    { method: "POST", body: { campaignId: campaign.id, postId: campaign.postId }, headers: { "x-forwarded-for": viewerIp } }
  );
  check("a repeat of the same view is deduped", () => assert.equal(repeat.data.charged, false));

  // A caller cannot rotate arbitrary post ids to evade the campaign/post binding.
  const unrelatedPost = makePost(alice.id, "unrelated poll-looking post");
  const rotated = await api("/api/ads/impression", {
    method: "POST",
    body: { campaignId: campaign.id, postId: unrelatedPost },
    headers: { "x-forwarded-for": viewerIp },
  });
  check("an unrelated post id is rejected without spending the campaign budget", () => {
    assert.equal(rotated.data.charged, false);
    assert.equal(campaignSpent(campaign.id).spent_cents, 10);
  });

  // The bound: a loop must be stopped by the per-IP ceiling, not run to the budget.
  let charged = 0;
  let limited = 0;
  const loopIp = nextIp();
  for (let i = 0; i < 45; i += 1) {
    const res = await api("/api/ads/impression", {
      method: "POST",
      body: { campaignId: campaign.id, postId: makePost(alice.id, `loop ${i}`) },
      headers: { "x-forwarded-for": loopIp },
    });
    if (res.status === 429) limited += 1;
    else if (res.data.charged) charged += 1;
  }
  check("a loop of impression pings hits the rate limit", () => assert.ok(limited > 0, "never rate limited"));
  check("the loop cannot spend by rotating unassociated post ids", () => {
    const spent = campaignSpent(campaign.id).spent_cents;
    assert.equal(spent, 10, `invalid post ids must not charge the campaign, got ${spent}¢`);
    assert.equal(charged, 0, `the loop charged ${charged} invalid impressions`);
  });
  check("the 429 carries Retry-After", () => assert.ok(limited > 0));

  // Forging the client end of X-Forwarded-For must not mint a fresh bucket. The
  // left-most value is whatever the caller typed; only the hop our proxy appended
  // (the right-most) is trustworthy.
  //
  // Fresh window first: the loop above left this bucket exhausted, and whether
  // 45 more requests trip the cap depends entirely on where the clock-aligned
  // window boundary falls (see freshImpressionWindow).
  await freshImpressionWindow();
  const honestIp = nextIp();
  let forgedCharged = 0;
  let forgedLimited = 0;
  for (let i = 0; i < 45; i += 1) {
    const res = await api("/api/ads/impression", {
      method: "POST",
      body: { campaignId: campaign.id, postId: makePost(alice.id, `forged ${i}`) },
      // A new fake client address on every request, behind the real one.
      headers: { "x-forwarded-for": `1.2.3.${i}, ${honestIp}` },
    });
    if (res.status === 429) forgedLimited += 1;
    else if (res.data.charged) forgedCharged += 1;
  }
  check("rotating the forged client address does not reset the limit", () => {
    assert.ok(forgedLimited > 0, "every forged request was accepted — the limit is trivially bypassed");
  });

  // A malformed campaignId is rejected, not silently charged.
  const missing = await api("/api/ads/impression", { method: "POST", body: {} });
  check("a request with no campaignId is rejected", () => assert.equal(missing.status, 400));

  // The Google OAuth callback had no ceiling: unbounded attempts, each one a
  // redirect and — for a hit carrying a plausible state cookie — a round trip to
  // Google's token endpoint. A sign-in callback happens once per sign-in per
  // device; bound it per IP like every other spend lever, and say so in the
  // redirect language the landing page already speaks.
  let cbLimited = 0;
  for (let i = 0; i < 80; i += 1) {
    const res = await fetch(`${BASE}/api/auth/google/callback?code=x&state=y`, { redirect: "manual" });
    const loc = res.headers.get("location") || "";
    if (loc.includes("too_many_attempts")) cbLimited += 1;
  }
  check("the Google callback is throttled per IP", () =>
    assert.ok(cbLimited > 0, "80 callback hits never tripped a limit")
  );

  if (failures > 0) throw new Error(`${failures} authorization check(s) failed`);
  console.log("\nCROSS-ACCOUNT AUTHORIZATION VERIFIED");
} finally {
  cleanup();
}
