// The settings surface: everything the Settings screen writes, and every guarantee the
// screen would otherwise promise without evidence.
//
// Each block below is a claim the old UI made and could not keep:
//
//  - "Unblock" — there was no read path for `blocked_users` at all, so a block was
//    permanent from the app's point of view: the profile page could only be reached
//    by searching for the person you had just blocked.
//  - "Muted" — `muted_users` existed in the schema with no writer and no reader.
//  - "Your devices" — sessions were written on every sign-in and nothing could read or
//    revoke them; "log out" only ever deleted the current row.
//  - Notification switches — `PATCH /api/users/me` had no notification columns, and the
//    push paths ignored preferences. These assert storage *and* the one thing that
//    matters: a preference you did not touch is not reset by a PATCH about something
//    else.
//
// Fixtures are rows in the app's own database (tests/lib/testdb.mjs), sessions are real
// cookie sessions, and every request goes over HTTP to the running server.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { openTestDb } from "./lib/testdb.mjs";

const BASE = process.env.KORA_BASE || "http://127.0.0.1:3000";
const created = { users: [], sessions: [], posts: [] };

const db = () => openTestDb();

function cleanup() {
  const d = db();
  try {
    for (const id of created.posts) d.prepare("DELETE FROM posts WHERE id = ?").run(id);
    for (const id of created.users) {
      d.prepare("DELETE FROM follows WHERE follower_id = ? OR following_id = ?").run(id, id);
      d.prepare("DELETE FROM blocked_users WHERE blocker_id = ? OR blocked_id = ?").run(id, id);
      d.prepare("DELETE FROM muted_users WHERE muter_id = ? OR muted_id = ?").run(id, id);
      d.prepare("DELETE FROM sessions WHERE user_id = ?").run(id);
      d.prepare("DELETE FROM users WHERE id = ?").run(id);
    }
  } finally {
    d.close();
  }
}

async function api(path, opts = {}, cookie = "") {
  const headers = { ...(opts.headers || {}) };
  if (cookie) headers.cookie = cookie;
  let body = opts.body;
  if (body && typeof body !== "string") {
    headers["content-type"] = "application/json";
    body = JSON.stringify(body);
  }
  const res = await fetch(`${BASE}${path}`, { ...opts, headers, body });
  const text = await res.text();
  let data = {};
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }
  return { status: res.status, data };
}

/** A real user plus a real session row, so the cookie authenticates the live app. */
function makeUser(prefix) {
  const d = db();
  const now = Date.now();
  const id = `usr_${crypto.randomBytes(9).toString("hex")}`;
  const username = `${prefix}_${crypto.randomBytes(3).toString("hex")}`;
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = `${salt}:${crypto.scryptSync(crypto.randomBytes(24).toString("hex"), salt, 64).toString("hex")}`;
  d.prepare(
    `INSERT INTO users (id, username, email, password_hash, display_name, role, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'user', ?, ?)`
  ).run(id, username, `${username}@example.test`, hash, username, now, now);
  d.close();
  created.users.push(id);
  return { id, username, cookie: addSession(id, "settings-test-primary") };
}

/** Adds a session row and returns its cookie. Tracked so cleanup can remove it. */
function addSession(userId, agent) {
  const d = db();
  const raw = crypto.randomBytes(32).toString("hex");
  const id = `ses_${crypto.randomBytes(9).toString("hex")}`;
  const now = Date.now();
  d.prepare(
    `INSERT INTO sessions (id, user_id, token_hash, user_agent, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(id, userId, crypto.createHash("sha256").update(raw).digest("hex"), agent, now + 86_400_000, now);
  d.close();
  created.sessions.push(id);
  return `kora_session=${raw}`;
}

/** A real post row, so the feed endpoint returns it like any other. */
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

let failures = 0;
let checks = 0;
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

const alice = makeUser("alice");
const bob = makeUser("bob");

try {
  console.log("Blocked list");

  const unauth = await api("/api/users/me/blocked");
  check("the blocked list refuses an anonymous caller", () => assert.equal(unauth.status, 401));

  const empty = await api("/api/users/me/blocked", {}, alice.cookie);
  check("a new account has an empty blocked list", () => {
    assert.equal(empty.status, 200);
    assert.deepEqual(empty.data.users, []);
  });

  const block = await api(`/api/users/${bob.username}/block`, { method: "POST" }, alice.cookie);
  check("blocking succeeds", () => assert.equal(block.data.blocked, true));

  const afterBlock = await api("/api/users/me/blocked", {}, alice.cookie);
  check("a blocked person appears in the list (this is what makes unblocking possible)", () => {
    assert.equal(afterBlock.data.users.length, 1);
    assert.equal(afterBlock.data.users[0].username, bob.username);
  });

  const bobsView = await api("/api/users/me/blocked", {}, bob.cookie);
  check("one account's blocked list is not visible to another", () => assert.equal(bobsView.data.users.length, 0));

  const unblock = await api(`/api/users/${bob.username}/block`, { method: "POST" }, alice.cookie);
  const afterUnblock = await api("/api/users/me/blocked", {}, alice.cookie);
  check("…and the list is empty again", () => {
    assert.equal(unblock.data.blocked, false);
    assert.deepEqual(afterUnblock.data.users, []);
  });

  console.log("Muted list");

  const muteUnauth = await api("/api/users/me/muted", { method: "POST", body: { username: bob.username } });
  check("muting requires a session", () => assert.equal(muteUnauth.status, 401));

  const mute = await api("/api/users/me/muted", { method: "POST", body: { username: bob.username } }, alice.cookie);
  check("muting succeeds and reports the new state", () => {
    assert.equal(mute.status, 200);
    assert.equal(mute.data.muted, true);
  });

  const muteTwice = await api("/api/users/me/muted", { method: "POST", body: { username: bob.username } }, alice.cookie);
  const mutedList = await api("/api/users/me/muted", {}, alice.cookie);
  check("muting twice is idempotent, not a duplicate row", () => {
    assert.equal(muteTwice.status, 200);
    assert.equal(mutedList.data.users.length, 1);
  });

  const muteSelf = await api("/api/users/me/muted", { method: "POST", body: { username: alice.username } }, alice.cookie);
  check("muting yourself is refused", () => assert.equal(muteSelf.status, 400));

  const muteGhost = await api("/api/users/me/muted", { method: "POST", body: { username: "definitely_not_a_user_zz" } }, alice.cookie);
  check("muting an unknown account is a 404, not a silent success", () => assert.equal(muteGhost.status, 404));

  // A switch that records a preference nobody reads is the thing this whole PR is
  // about, so the mute has to reach the ranking. Same feed, same account, one
  // difference: the author is muted. A muted author's post must sink below every
  // unmuted post even when its raw engagement is much higher.
  {
    // Distinct markers: a shared prefix would make `findIndex` match the control post.
    const tag = crypto.randomBytes(4).toString("hex");
    const mutedMarker = `muteprobe${tag}`;
    const controlMarker = `controlprobe${tag}`;
    const rivalMarker = `rivalprobe${tag}`;
    const mutedPostId = makePost(bob.id, `mute ranking ${mutedMarker}`);
    const otherPostId = makePost(alice.id, `mute ranking ${controlMarker}`);
    // The rival the muted post has to sink BELOW cannot be the caller's own post
    // any more: a feed now guarantees your newest post the top slot of your own
    // home feed, so the caller's post sits at #0 muted or not and nothing can
    // move relative to it. A third author, followed and unmuted, with the same
    // single like the control post used to carry, keeps the calibration intact
    // (6 likes must outrank 1 unmuted, and must not outrank it at quarter
    // weight) while leaving the own post to do its other job below.
    const carol = makeUser("carol");
    const rivalPostId = makePost(carol.id, `mute ranking ${rivalMarker}`);
    // Give bob's post far more engagement than alice's, so only the mute can move it.
    const d = db();
    try {
      // Engagement is derived by the feed query, so the signal is real rows. Six likes
      // is deliberate: large enough to clearly outrank the control post when unmuted,
      // small enough that a quarter-weight post cannot outrank it by luck. (Forty likes
      // made the muted post *still* win, which made this assertion flap.)
      for (let i = 0; i < 6; i++) {
        const fan = `usr_mute_fan_${i}_${crypto.randomBytes(3).toString("hex")}`;
        created.users.push(fan);
        d.prepare(
          `INSERT INTO users (id, username, email, password_hash, display_name, created_at, updated_at)
           VALUES (?, ?, ?, 'x', ?, ?, ?)`
        ).run(fan, fan, `${fan}@example.test`, fan, Date.now(), Date.now());
        d.prepare("INSERT INTO likes (user_id, post_id, created_at) VALUES (?, ?, ?)").run(fan, mutedPostId, Date.now());
      }
      d.prepare("INSERT INTO likes (user_id, post_id, created_at) VALUES (?, ?, ?)").run(alice.id, rivalPostId, Date.now());
    } finally {
      d.close();
    }

    const findIn = async (html) => {
      const res = await api(`/api/feed?tab=following&limit=50`, {}, alice.cookie);
      const feed = Array.isArray(res.data.posts) ? res.data.posts : Array.isArray(res.data.items) ? res.data.items : [];
      const rank = feed.findIndex((p) => String(p.content || "").includes(mutedMarker));
      const rivalRank = feed.findIndex((p) => String(p.content || "").includes(rivalMarker));
      // A `following` feed always contains the caller's own posts, so a control post
      // written by the caller must be present. If it is not, the request was not
      // authenticated (a 401 body parses as `{ posts: [] }` too, and that produced a
      // silent 0 → 0 "no change" instead of a failure).
      assert.ok(
        feed.some((p) => String(p.content || "").includes(controlMarker)),
        `the control post is missing from the caller's own following feed — status ${res.status}`
      );

      const score = feed[rank] ? Number(feed[rank]._score || 0) : 0;
      return { rank, rivalRank, score, feed };
    };

    // Bob must be followed for the "following" tab to include him at all, and
    // explicitly unmuted for the baseline — the earlier cases in this file left a mute
    // behind, which would make both readings "after".
    await api(`/api/users/${bob.username}/follow`, { method: "POST" }, alice.cookie);
    // The rival has to be eligible for the following tab too, or there is
    // nothing for the muted post to fall behind.
    await api(`/api/users/${carol.username}/follow`, { method: "POST" }, alice.cookie);
    await api("/api/users/me/muted", { method: "POST", body: { username: bob.username, muted: false } }, alice.cookie);

    const unmuted = await findIn();
    await api("/api/users/me/muted", { method: "POST", body: { username: bob.username } }, alice.cookie);
    const muted = await findIn();

    check("a muted author's post is still delivered (mute is not a block)", () => {
      assert.ok(muted.rank >= 0, "the muted author disappeared from the feed entirely");
    });
    check("muting scales that author's post down in the ranking", () => {
      assert.ok(unmuted.rank >= 0, "probe post not found in the unmuted feed");
      assert.ok(muted.score > 0, "the muted post has no score");
      // The penalty is a quarter of the weight, and the per-request jitter is ±15%, so
      // anything below 60% can only come from the mute.
      assert.ok(
        muted.score < unmuted.score * 0.6,
        `score did not drop with the mute (${unmuted.score.toFixed(3)} → ${muted.score.toFixed(3)})`
      );
    });
    check("…and the muted post ends up below the rival it outranked", () => {
      assert.ok(unmuted.rank >= 0 && unmuted.rivalRank >= 0, "both probe posts must reach the feed unmuted");
      assert.ok(muted.rank >= 0 && muted.rivalRank >= 0, "both probe posts must reach the feed muted");
      assert.ok(
        unmuted.rank < unmuted.rivalRank,
        `unmuted, the six-like post must outrank the one-like rival (${unmuted.rank} vs ${unmuted.rivalRank})`
      );
      assert.ok(
        muted.rank > muted.rivalRank,
        `muted, it must sink below that same rival (${muted.rank} vs ${muted.rivalRank})`
      );
      assert.ok(
        muted.rank > unmuted.rank,
        `rank did not drop with the mute (${unmuted.rank} → ${muted.rank})`
      );
    });
  }

  const unmute = await api("/api/users/me/muted", { method: "POST", body: { username: bob.username, muted: false } }, alice.cookie);
  const mutedAfter = await api("/api/users/me/muted", {}, alice.cookie);
  check("unmuting removes the row", () => {
    assert.equal(unmute.data.muted, false);
    assert.deepEqual(mutedAfter.data.users, []);
  });

  console.log("Sessions and device revocation");

  // A second device for alice, which is what the "sign out other devices" control acts on.
  const secondCookie = addSession(alice.id, "Mozilla/5.0 (Linux; Android 14) Chrome/131.0");

  const sessions = await api("/api/users/me/sessions", {}, alice.cookie);
  const sessionRows = sessions.data.sessions || [];
  check("the device list includes both sessions", () => {
    assert.equal(sessions.status, 200);
    assert.equal(sessionRows.length, 2);
  });
  check("exactly one session is marked as this device", () => {
    assert.equal(sessionRows.filter((s) => s.current).length, 1);
  });
  check("the token hash is never returned (it is the credential)", () => {
    assert.ok(sessionRows.length > 0, "no sessions returned");
    for (const s of sessionRows) {
      assert.equal(s.token_hash, undefined, "session payload leaked token_hash");
      assert.ok(!JSON.stringify(s).includes("token_hash"));
    }
  });

  const currentId = (sessionRows.find((s) => s.current) || {}).id;
  const revokeSelf = await api("/api/users/me/sessions", { method: "DELETE", body: { id: currentId } }, alice.cookie);
  check("revoking this device is refused (a user cannot lock themselves out from Settings)", () =>
    assert.equal(revokeSelf.status, 400));

  const otherId = (sessionRows.find((s) => !s.current) || {}).id;
  const revokeOther = await api("/api/users/me/sessions", { method: "DELETE", body: { id: otherId } }, alice.cookie);
  check("revoking another device removes exactly one session", () => assert.equal(revokeOther.data.revoked, 1));

  const secondAfter = await api("/api/auth/me", {}, secondCookie);
  check("the revoked device's cookie no longer authenticates", () => assert.equal(secondAfter.data.user, null));

  const stillHere = await api("/api/auth/me", {}, alice.cookie);
  check("this device is still signed in", () => assert.equal(stillHere.data.user?.id, alice.id));

  // And the bulk path: two more devices, revoke all others, current survives.
  const thirdCookie = addSession(alice.id, "Mozilla/5.0 (Windows NT 10.0) Firefox/133.0");
  addSession(alice.id, "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1) Safari/604.1");
  const revokeAll = await api("/api/users/me/sessions", { method: "DELETE", body: { all: true } }, alice.cookie);
  check("signing out all others revokes the other sessions", () => assert.equal(revokeAll.data.revoked, 2));
  const thirdAfter = await api("/api/auth/me", {}, thirdCookie);
  check("…including a device that was still valid", () => assert.equal(thirdAfter.data.user, null));

  const sessionsAfter = await api("/api/users/me/sessions", {}, alice.cookie);
  check("only this device remains listed", () => {
    const rows = sessionsAfter.data.sessions || [];
    assert.equal(rows.length, 1);
    assert.equal(rows[0].current, true);
  });

  // A well-formed id that is not bob's. The route scopes deletes by user_id, so a
  // guessed id must resolve to nothing rather than being honoured.
  const strangerRevoke = await api("/api/users/me/sessions", { method: "DELETE", body: { id: "ses_0000000000000000" } }, bob.cookie);
  check("a guessed session id from another account revokes nothing of theirs", () => {
    assert.equal(strangerRevoke.status, 404);
    assert.equal(strangerRevoke.data.revoked, undefined);
  });

  console.log("Notification preferences");

  const meBefore = await api("/api/users/me", {}, alice.cookie);
  check("preferences are readable and default to on", () => {
    assert.equal(meBefore.status, 200);
    assert.ok(meBefore.data.user, "no user returned");
    assert.equal(Number(meBefore.data.user.notify_enabled), 1);
    assert.equal(Number(meBefore.data.user.notify_social), 1);
    assert.equal(Number(meBefore.data.user.notify_marketing), 0, "marketing must default off");
  });

  const off = await api("/api/users/me", { method: "PATCH", body: { notify_social: false } }, alice.cookie);
  check("a switch can be turned off", () => {
    assert.equal(off.status, 200);
    assert.equal(Number(off.data.user.notify_social), 0);
  });
  check("the PATCH response returns the stored state (no guessing on the client)", () =>
    assert.equal(Number(off.data.user.notify_messages), 1));

  // The regression this guards: a PATCH about something else must not re-enable a
  // preference. `undefined` has to mean "leave it alone", not "false".
  await api("/api/users/me", { method: "PATCH", body: { display_name: "Alice Updated" } }, alice.cookie);
  const afterOtherPatch = await api("/api/users/me", {}, alice.cookie);
  check("an unrelated PATCH does not reset a notification preference", () =>
    assert.equal(Number(afterOtherPatch.data.user.notify_social), 0));
  check("…and did apply the field it was about", () => assert.equal(afterOtherPatch.data.user.display_name, "Alice Updated"));

  const paused = await api("/api/users/me", { method: "PATCH", body: { notify_enabled: false } }, alice.cookie);
  check("the account-level pause is stored", () => assert.equal(Number(paused.data.user.notify_enabled), 0));

  const optIn = await api("/api/users/me", { method: "PATCH", body: { notify_marketing: true } }, alice.cookie);
  check("marketing is opt-in and can be turned on", () => assert.equal(Number(optIn.data.user.notify_marketing), 1));

  const bobPrefs = await api("/api/users/me", {}, bob.cookie);
  check("preferences are per account", () => {
    assert.equal(Number(bobPrefs.data.user.notify_social), 1);
    assert.equal(Number(bobPrefs.data.user.notify_enabled), 1);
  });
} finally {
  cleanup();
}

console.log(`\n${checks - failures}/${checks} settings-surface checks passed`);
if (failures > 0) process.exit(1);
