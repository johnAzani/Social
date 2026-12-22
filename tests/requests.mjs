// Requests that need an answer: following a private account, and being added to a group.
//
// Both used to be silent writes. Clicking Follow inserted a `follows` row whether or not
// the target was private (`is_private` existed in Settings and gated nothing), and any
// group member could put anybody into a group with no say from the person added. This
// suite pins the state machine that replaces both:
//
//   pending ──accept──▶ accepted   (a real relationship exists, once)
//      └────decline──▶ declined    (no relationship; the asker may ask again)
//
// What is asserted, and why each is a claim the old code made and could not keep:
//
//  - following a public account is unchanged (the old behaviour must not regress);
//  - following a private account sends a request and creates **no** follower;
//  - the private account's posts stay out of the feed for a non-follower, including
//    after the request is sent, and appear once it is accepted;
//  - accepting twice creates one follower and one notification, not two;
//  - declining creates no follower, and the asker can ask again;
//  - withdrawing a pending request stops the target being able to accept it;
//  - a group invite creates no membership until accepted, and the invitee can decline;
//  - the notification rows carry `request_status = 'pending'` and are marked
//    `answered` when settled, which is what turns the buttons off in Activity;
//  - a stranger cannot answer somebody else's request.
//
// Fixtures are real rows in the app's own database and every call goes over HTTP to a
// running server (tests/lib/testdb.mjs resolves the same file src/lib/db.ts uses).
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { openTestDb } from "./lib/testdb.mjs";

const BASE = process.env.KORA_BASE || "http://127.0.0.1:3000";
const created = { users: [], conversations: [], posts: [] };

const db = () => openTestDb();

function cleanup() {
  const d = db();
  try {
    for (const id of created.posts) d.prepare("DELETE FROM posts WHERE id = ?").run(id);
    for (const id of created.conversations) {
      d.prepare("DELETE FROM messages WHERE conversation_id = ?").run(id);
      d.prepare("DELETE FROM conversation_members WHERE conversation_id = ?").run(id);
      d.prepare("DELETE FROM group_add_requests WHERE conversation_id = ?").run(id);
      d.prepare("DELETE FROM conversations WHERE id = ?").run(id);
    }
    for (const id of created.users) {
      d.prepare("DELETE FROM follows WHERE follower_id = ? OR following_id = ?").run(id, id);
      d.prepare("DELETE FROM follow_requests WHERE requester_id = ? OR target_id = ?").run(id, id);
      d.prepare("DELETE FROM blocked_users WHERE blocker_id = ? OR blocked_id = ?").run(id, id);
      d.prepare("DELETE FROM conversation_members WHERE user_id = ?").run(id);
      d.prepare("DELETE FROM group_add_requests WHERE invitee_id = ? OR inviter_id = ?").run(id, id);
      d.prepare("DELETE FROM notifications WHERE user_id = ? OR actor_id = ?").run(id, id);
      d.prepare("DELETE FROM sessions WHERE user_id = ?").run(id);
      d.prepare("DELETE FROM posts WHERE author_id = ?").run(id);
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

/** A real user, a real session, and (optionally) `is_private`. */
function makeUser(prefix, { isPrivate = false } = {}) {
  const d = db();
  const now = Date.now();
  const id = `usr_${crypto.randomBytes(9).toString("hex")}`;
  const username = `${prefix}_${crypto.randomBytes(3).toString("hex")}`;
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = `${salt}:${crypto.scryptSync(crypto.randomBytes(24).toString("hex"), salt, 64).toString("hex")}`;
  d.prepare(
    `INSERT INTO users (id, username, email, password_hash, display_name, role, is_private, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'user', ?, ?, ?)`
  ).run(id, username, `${username}@example.test`, hash, username, isPrivate ? 1 : 0, now, now);
  const token = crypto.randomBytes(32).toString("hex");
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  d.prepare(
    "INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?)"
  ).run(`ses_${crypto.randomBytes(8).toString("hex")}`, id, tokenHash, now, now + 86_400_000);
  d.close();
  created.users.push(id);
  return { id, username, cookie: `kora_session=${token}`, display_name: username };
}

function makePost(authorId, content) {
  const d = db();
  const now = Date.now();
  const id = `pst_${crypto.randomBytes(9).toString("hex")}`;
  d.prepare(
    "INSERT INTO posts (id, author_id, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?)"
  ).run(id, authorId, content, now, now);
  d.close();
  created.posts.push(id);
  return id;
}

const followerCount = (id) => {
  const d = db();
  const row = d.prepare("SELECT COUNT(*) as c FROM follows WHERE following_id = ?").get(id);
  d.close();
  return Number(row?.c || 0);
};

const requestStatus = (requesterId, targetId) => {
  const d = db();
  const row = d
    .prepare("SELECT status FROM follow_requests WHERE requester_id = ? AND target_id = ?")
    .get(requesterId, targetId);
  d.close();
  return row?.status || null;
};

const memberCount = (conversationId) => {
  const d = db();
  const row = d
    .prepare("SELECT COUNT(*) as c FROM conversation_members WHERE conversation_id = ?")
    .get(conversationId);
  d.close();
  return Number(row?.c || 0);
};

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

const privateOwner = makeUser("priv", { isPrivate: true });
const stranger = makeUser("strang");
const publicOwner = makeUser("pub");
const privateOwnerPost = makePost(privateOwner.id, "a private thought nobody outside should read");

try {
  console.log("Following a private account");

  // ── the public account must not change ────────────────────────────────────────
  {
    const res = await api(`/api/users/${publicOwner.username}/follow`, { method: "POST" }, stranger.cookie);
    check("following a public account still follows immediately", () => {
      assert.equal(res.status, 200);
      assert.equal(res.data.following, true);
      assert.equal(res.data.requested, false);
    });
    check("…and the follower row exists", () => assert.equal(followerCount(publicOwner.id), 1));
  }

  // ── the private account must ask ──────────────────────────────────────────────
  const followRes = await api(
    `/api/users/${privateOwner.username}/follow`,
    { method: "POST" },
    stranger.cookie
  );

  check("following a private account sends a request instead of following", () => {
    assert.equal(followRes.status, 200);
    assert.equal(followRes.data.following, false, "a private account was followed outright");
    assert.equal(followRes.data.requested, true);
  });

  check("…no follower row is created", () => assert.equal(followerCount(privateOwner.id), 0));

  check("…a pending request row is stored", () =>
    assert.equal(requestStatus(stranger.id, privateOwner.id), "pending"));

  // Awaited *outside* the check: `check()` is synchronous, and a check that returns a
  // promise passes unconditionally — a green that proves nothing.
  const profileView = await api(`/api/users/${privateOwner.username}`, {}, stranger.cookie);
  check("the profile reports the pending request so the button can say 'Requested'", () => {
    assert.equal(profileView.data.profile.follow_requested, true);
    assert.equal(profileView.data.profile.is_following, false);
  });

  // ── privacy: the posts must not leak ─────────────────────────────────────────
  {
    const feed = await api(`/api/feed?tab=foryou&limit=50&username=${privateOwner.username}`, {}, stranger.cookie);
    const anon = await api(`/api/feed?tab=foryou&limit=50&username=${privateOwner.username}`);
    check("a non-follower does not see a private account's posts in the feed", () => {
      assert.equal(feed.status, 200);
      assert.equal(feed.data.posts?.length || 0, 0, "private posts leaked to a non-follower");
    });
    check("…not even when signed out", () => {
      assert.equal(anon.status, 200);
      assert.equal(anon.data.posts?.length || 0, 0, "private posts leaked to an anonymous reader");
    });
    const own = await api(`/api/feed?tab=foryou&limit=50&username=${privateOwner.username}`, {}, privateOwner.cookie);
    check("…but the owner still sees their own", () =>
      assert.ok((own.data.posts?.length || 0) >= 1, "a private account cannot see its own posts"));
  }

  // ── the answer ───────────────────────────────────────────────────────────────
  {
    const notif = await api("/api/notifications", {}, privateOwner.cookie);
    const row = (notif.data.notifications || []).find(
      (n) => n.type === "follow_request" && n.entity_id === stranger.username
    );
    check("the private account is notified, and the row is answerable", () => {
      assert.ok(row, "no follow_request notification for the target");
      assert.equal(row.request_status, "pending", "the notification does not carry a pending marker");
      assert.equal(Number(row.is_read), 0, "a newly arrived request is already marked read");
    });

    const followActor = await api(`/api/users/${stranger.username}/follow`, { method: "POST" }, privateOwner.cookie);
    const contextualNotifications = await api("/api/notifications", {}, privateOwner.cookie);
    const contextualRow = contextualNotifications.data.notifications.find((n) => n.id === row.id);
    check("Activity rows include the followed and verified context used by its filters", () => {
      assert.equal(followActor.status, 200);
      assert.equal(Number(contextualRow?.actor_is_followed), 1);
      assert.equal(Number(contextualRow?.actor_verified), 0);
    });

    const strangerMark = await api(
      "/api/notifications",
      { method: "PATCH", body: { id: row.id } },
      stranger.cookie
    );
    const afterStrangerMark = await api("/api/notifications", {}, privateOwner.cookie);
    check("a different account cannot clear somebody else's notification badge", () => {
      assert.equal(strangerMark.status, 200);
      assert.equal(Number(afterStrangerMark.data.notifications.find((n) => n.id === row.id)?.is_read), 0);
      assert.equal(Number(afterStrangerMark.data.unread_count), Number(notif.data.unread_count));
    });

    const markOne = await api("/api/notifications", { method: "PATCH", body: { id: row.id } }, privateOwner.cookie);
    const afterMarkOne = await api("/api/notifications", {}, privateOwner.cookie);
    check("opening one Activity row clears its unread badge count", () => {
      assert.equal(markOne.status, 200);
      assert.equal(Number(afterMarkOne.data.notifications.find((n) => n.id === row.id)?.is_read), 1);
      assert.equal(Number(afterMarkOne.data.unread_count), Math.max(0, Number(notif.data.unread_count) - 1));
    });

    const d = db();
    const cutoff = Date.now();
    const oldId = `not_${crypto.randomBytes(8).toString("hex")}`;
    const newId = `not_${crypto.randomBytes(8).toString("hex")}`;
    const insertNotification = d.prepare(
      "INSERT INTO notifications (id, user_id, actor_id, type, entity_id, message, is_read, created_at) VALUES (?, ?, ?, 'like', ?, ?, 0, ?)"
    );
    insertNotification.run(oldId, privateOwner.id, stranger.id, privateOwnerPost, "Old notification", cutoff - 1000);
    insertNotification.run(newId, privateOwner.id, stranger.id, privateOwnerPost, "New notification", cutoff + 10000);
    d.close();

    const markThrough = await api("/api/notifications", { method: "PATCH", body: { before: cutoff } }, privateOwner.cookie);
    const afterCutoff = await api("/api/notifications", {}, privateOwner.cookie);
    const oldRow = afterCutoff.data.notifications.find((n) => n.id === oldId);
    const newRow = afterCutoff.data.notifications.find((n) => n.id === newId);
    check("opening Activity leaves notifications created after the tap unread", () => {
      assert.equal(markThrough.status, 200);
      assert.equal(Number(oldRow?.is_read), 1, "an existing unread item was not acknowledged");
      assert.equal(Number(newRow?.is_read), 0, "a newer notification was cleared with the old ones");
      assert.equal(Number(afterCutoff.data.unread_count), 1);
    });
  }

  const accept = await api(
    `/api/requests/follow/${stranger.username}`,
    { method: "POST" },
    privateOwner.cookie
  );
  check("accepting creates exactly one follower", () => {
    assert.equal(accept.status, 200);
    assert.equal(accept.data.ok, true);
    assert.equal(followerCount(privateOwner.id), 1);
  });
  check("…and the request is stored as accepted", () =>
    assert.equal(requestStatus(stranger.id, privateOwner.id), "accepted"));

  const acceptAgain = await api(
    `/api/requests/follow/${stranger.username}`,
    { method: "POST" },
    privateOwner.cookie
  );
  check("accepting twice is a no-op, not a second follower", () => {
    assert.equal(acceptAgain.data.ok, false, "a second accept reported success");
    assert.equal(followerCount(privateOwner.id), 1);
  });

  {
    const feed = await api(`/api/feed?tab=foryou&limit=50&username=${privateOwner.username}`, {}, stranger.cookie);
    check("after accepting, the follower sees the posts", () =>
      assert.ok((feed.data.posts?.length || 0) >= 1, "an accepted follower still cannot see private posts"));
  }

  {
    const notif = await api("/api/notifications", {}, privateOwner.cookie);
    const row = (notif.data.notifications || []).find(
      (n) => n.type === "follow_request" && n.entity_id === stranger.username
    );
    check("…and the notification stops offering an answer", () =>
      assert.equal(row?.request_status, "answered", "the settled request still offers Accept/Decline"));
  }

  // ── decline ──────────────────────────────────────────────────────────────────
  {
    const other = makeUser("asker");
    await api(`/api/users/${privateOwner.username}/follow`, { method: "POST" }, other.cookie);
    const before = followerCount(privateOwner.id);
    const decline = await api(
      `/api/requests/follow/${other.username}`,
      { method: "DELETE" },
      privateOwner.cookie
    );
    check("declining creates no follower", () => {
      assert.equal(decline.data.ok, true);
      assert.equal(followerCount(privateOwner.id), before, "a declined request created a follower");
    });
    check("…and records the decline", () =>
      assert.equal(requestStatus(other.id, privateOwner.id), "declined"));

    // Asking again after a decline must work — a permanent no punishes a mis-tap.
    const retry = await api(`/api/users/${privateOwner.username}/follow`, { method: "POST" }, other.cookie);
    check("…but the asker can ask again", () => {
      assert.equal(retry.data.requested, true);
      assert.equal(requestStatus(other.id, privateOwner.id), "pending");
    });
  }

  // ── withdraw ─────────────────────────────────────────────────────────────────
  {
    const quitter = makeUser("quitter");
    await api(`/api/users/${privateOwner.username}/follow`, { method: "POST" }, quitter.cookie);
    const withdraw = await api(
      `/api/users/${privateOwner.username}/follow`,
      { method: "DELETE" },
      quitter.cookie
    );
    check("withdrawing a request cancels it", () => {
      assert.equal(withdraw.status, 200);
      assert.equal(requestStatus(quitter.id, privateOwner.id), "declined");
    });
    const lateAccept = await api(
      `/api/requests/follow/${quitter.username}`,
      { method: "POST" },
      privateOwner.cookie
    );
    check("…so the target can no longer accept it", () => {
      assert.equal(lateAccept.data.ok, false, "an already-withdrawn request was accepted");
      assert.equal(followerCount(privateOwner.id), 1, "a withdrawn request created a follower");
    });
  }

  // ── authorization ────────────────────────────────────────────────────────────
  {
    const outsider = makeUser("outsider");
    const hijack = await api(
      `/api/requests/follow/${stranger.username}`,
      { method: "POST" },
      outsider.cookie
    );
    check("a stranger cannot answer somebody else's request", () => {
      assert.equal(hijack.data.ok, false);
    });
  }

  // ── groups ───────────────────────────────────────────────────────────────────
  console.log("\nBeing added to a group");

  const creator = makeUser("creator");
  const invitee = makeUser("invitee");
  const grp = await api(
    "/api/conversations",
    { method: "POST", body: { is_group: true, title: "Consent Test Group", usernames: [invitee.username] } },
    creator.cookie
  );
  const groupId = grp.data.id;
  created.conversations.push(groupId);

  check("creating a group with somebody invites them rather than adding them", () => {
    assert.equal(grp.status, 201);
    assert.deepEqual(grp.data.invited, [invitee.username]);
    assert.equal(memberCount(groupId), 1, "the invitee was added to the group without consent");
  });

  check("the creator is in the group and the invitee is not", () => {
    const d = db();
    const ids = d
      .prepare("SELECT user_id FROM conversation_members WHERE conversation_id = ?")
      .all(groupId)
      .map((r) => r.user_id);
    d.close();
    assert.deepEqual(ids, [creator.id]);
  });

  {
    const notif = await api("/api/notifications", {}, invitee.cookie);
    const row = (notif.data.notifications || []).find(
      (n) => n.type === "group_invite" && n.entity_id === groupId
    );
    check("the invitee is notified, with an answerable row", () => {
      assert.ok(row, "no group_invite notification");
      assert.equal(row.request_status, "pending");
      assert.match(row.message, /Consent Test Group/, "the invitation does not name the group");
    });
  }

  {
    const members = await api(`/api/conversations/${groupId}/members`, {}, invitee.cookie);
    check("a non-member cannot read the group's member list", () => assert.equal(members.status, 403));
  }

  const join = await api(`/api/requests/group/${groupId}`, { method: "POST" }, invitee.cookie);
  check("accepting joins exactly once", () => {
    assert.equal(join.data.ok, true);
    assert.equal(memberCount(groupId), 2);
  });
  const joinAgain = await api(`/api/requests/group/${groupId}`, { method: "POST" }, invitee.cookie);
  check("accepting twice does not duplicate the membership", () => {
    assert.equal(joinAgain.data.ok, false);
    assert.equal(memberCount(groupId), 2);
  });

  {
    const members = await api(`/api/conversations/${groupId}/members`, {}, invitee.cookie);
    check("after accepting, the member can read the group", () => assert.equal(members.status, 200));
  }

  // a second group, to test declining
  {
    const decliner = makeUser("decliner");
    const grp2 = await api(
      "/api/conversations",
      { method: "POST", body: { is_group: true, title: "Decline Test Group", usernames: [decliner.username] } },
      creator.cookie
    );
    const id2 = grp2.data.id;
    created.conversations.push(id2);
    const declined = await api(`/api/requests/group/${id2}`, { method: "DELETE" }, decliner.cookie);
    check("declining an invitation creates no membership", () => {
      assert.equal(declined.data.ok, true);
      assert.equal(memberCount(id2), 1, "a declined invitation still joined the decliner");
    });
    check("…and the decliner is not in the group", () => {
      const d = db();
      const inGroup = d
        .prepare("SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ?")
        .get(id2, decliner.id);
      d.close();
      assert.equal(inGroup, undefined);
    });
  }

  {
    // Adding somebody to an existing group must ask, not insert.
    const late = makeUser("latejoin");
    const add = await api(
      `/api/conversations/${groupId}/members`,
      { method: "POST", body: { usernames: [late.username] } },
      creator.cookie
    );
    check("adding to an existing group invites instead of inserting", () => {
      assert.equal(add.status, 200);
      assert.deepEqual(add.data.invited, [late.username]);
      assert.deepEqual(add.data.added, [], "the members route still inserts members directly");
    });
    check("…and the group did not grow", () => assert.equal(memberCount(groupId), 2));
  }
} finally {
  cleanup();
}

console.log(`\n${checks - failures}/${checks} request checks passed`);
if (failures > 0) process.exit(1);
