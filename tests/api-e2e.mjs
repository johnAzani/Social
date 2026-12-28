import assert from "node:assert/strict";

const BASE = process.env.KORA_BASE || "http://127.0.0.1:3000";

function extractCookie(res) {
  const setCookie = res.headers.get("set-cookie");
  if (!setCookie) return "";
  return setCookie.split(";")[0];
}

async function api(path, opts = {}, cookie = "") {
  const headers = { ...(opts.headers || {}) };
  if (cookie) headers["cookie"] = cookie;
  if (opts.body && !(opts.body instanceof FormData)) {
    headers["content-type"] = "application/json";
  }
  const res = await fetch(`${BASE}${path}`, { ...opts, headers });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data, cookie: extractCookie(res), headers: res.headers };
}

/**
 * Sign-in is Google-only, so a test can't create an account through the API.
 * Instead it writes the row exactly as /api/auth/google/callback would (random
 * unguessable hash) and a session row with the real token hash — only the OAuth
 * handshake itself is faked.
 */
async function googleUser({ username, email, displayName = "Test User" }) {
  const crypto = await import("node:crypto");
  const { openTestDb } = await import("./lib/testdb.mjs");
  const db = openTestDb();

  const now = Date.now();
  const id = `usr_${crypto.randomBytes(9).toString("hex")}`;
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = `${salt}:${crypto.scryptSync(crypto.randomBytes(24).toString("hex"), salt, 64).toString("hex")}`;
  db.prepare(
    `INSERT INTO users (id, username, email, password_hash, display_name, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(id, username, email, hash, displayName, now, now);

  const token = crypto.randomBytes(32).toString("hex");
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  db.prepare(
    `INSERT INTO sessions (id, user_id, token_hash, user_agent, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(`ses_${crypto.randomBytes(9).toString("hex")}`, id, tokenHash, "e2e", now + 7 * 864e5, now);
  try { db.exec("PRAGMA wal_checkpoint(TRUNCATE)"); } catch { /* best effort */ }
  db.close();
  return `kora_session=${token}`;
}

/** Polls until the app (workerd D1) can actually see a fixture. */
async function waitFor(path, cookie, label) {
  for (let i = 0; i < 25; i++) {
    const res = await api(path, {}, cookie);
    if (res.status === 200) return res;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`fixture not visible to the app: ${label} (${path})`);
}

/** Creates the demo peers the suite follows/messages, if the dev DB lacks them. */
async function ensureDemoUsers() {
  const crypto = await import("node:crypto");
  const { openTestDb } = await import("./lib/testdb.mjs");
  const db = openTestDb();
  const now = Date.now();
  for (const [id, uname] of [["usr_amara", "amara_dev"], ["usr_tunde", "tunde_creates"]]) {
    const found = db.prepare("SELECT id FROM users WHERE username = ?").get(uname);
    if (found) continue;
    const salt = crypto.randomBytes(16).toString("hex");
    const hash = `${salt}:${crypto.scryptSync(crypto.randomBytes(24).toString("hex"), salt, 64).toString("hex")}`;
    db.prepare(
      `INSERT INTO users (id, username, email, password_hash, display_name, is_verified, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?)`
    ).run(id, uname, `${uname}@kora.social`, hash, uname.replace("_", " "), now, now);
  }
  try { db.exec("PRAGMA wal_checkpoint(TRUNCATE)"); } catch { /* best effort */ }
  db.close();
}

async function run() {
  const suffix = Date.now().toString().slice(-6);
  const username = `tester_${suffix}`;
  const email = `tester_${suffix}@kora.social`;

  // 0. Fixtures the suite interacts with (normally seeded by KORA_SEED_DEMO=1)
  await ensureDemoUsers();

  // 1. Session (Google-created account fixture)
  const cookie = await googleUser({ username, email });
  assert.ok(cookie.startsWith("kora_session="), "Missing session cookie");

  // 2. Me
  const me = await waitFor("/api/auth/me", cookie, "session");
  assert.equal(me.data.user.username, username);
  await waitFor("/api/users/amara_dev", cookie, "amara_dev");

  // 3. Edit Profile
  const edit = await api(
    "/api/users/me",
    { method: "PATCH", body: JSON.stringify({ bio: "Testing Elsku E2E", location: "Kano", data_saver: true }) },
    cookie
  );
  assert.equal(edit.status, 200);
  assert.equal(edit.data.user.bio, "Testing Elsku E2E");

  // 4. Follow another user
  const flw = await api("/api/users/amara_dev/follow", { method: "POST" }, cookie);
  assert.equal(flw.status, 200);
  assert.equal(flw.data.following, true);

  // 4b. People I follow must come back from the picker endpoint used by Chat (regression: u.verified column)
  const following = await api("/api/users/me/following", {}, cookie);
  assert.equal(following.status, 200, `Following list failed: ${JSON.stringify(following.data)}`);
  assert.ok(Array.isArray(following.data.following), "following must be an array");
  assert.ok(
    following.data.following.some((u) => u.username === "amara_dev"),
    "followed user missing from /api/users/me/following"
  );

  // 5. Create post with hashtag & poll
  const post = await api(
    "/api/posts",
    {
      method: "POST",
      body: JSON.stringify({
        content: "Hello Elsku from automated E2E! #ElskuTest",
        poll_options: ["Fast", "Super Fast"],
      }),
    },
    cookie
  );
  assert.equal(post.status, 201);
  const postId = post.data.id;

  // 5a½. Post deep link: a push or copied /?post=<id> link opens the thread for
  // a post the client never loaded, and a private author's post 404s for
  // viewers who may not see it (same rule as the feed).
  {
    const one = await api(`/api/posts/${postId}`, {}, cookie);
    assert.equal(one.status, 200, `post deep link failed: ${JSON.stringify(one.data)}`);
    assert.equal(one.data.post.id, postId);
    assert.equal(typeof one.data.post.like_count, "number");
    const stranger = await googleUser({ username: `stray_${suffix}`, email: `stray_${suffix}@kora.social` });
    const openPost = await api(`/api/posts/${postId}`, {}, stranger);
    assert.equal(openPost.status, 200, "a public post is deep-linkable by anyone signed in");
    const { openTestDb } = await import("./lib/testdb.mjs");
    const db = openTestDb();
    db.prepare("UPDATE users SET is_private = 1 WHERE id = ?").run(
      (await api("/api/auth/me", {}, cookie)).data.user.id
    );
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    db.close();
    const hidden = await api(`/api/posts/${postId}`, {}, stranger);
    assert.equal(hidden.status, 404, "a private author's post must not deep-link to a non-follower");
    const owner = await api(`/api/posts/${postId}`, {}, cookie);
    assert.equal(owner.status, 200, "the author always deep-links their own post");
    const db2 = openTestDb();
    db2.prepare("UPDATE users SET is_private = 0 WHERE id = ?").run(
      (await api("/api/auth/me", {}, cookie)).data.user.id
    );
    db2.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    db2.close();
  }

  // 5b. Comments: create, reply, like toggle, edit, delete (owner-only)
  const cRes = await api(`/api/posts/${postId}/comments`, { method: "POST", body: JSON.stringify({ content: "E2E comment" }) }, cookie);
  assert.equal(cRes.status, 201, `comment create failed: ${JSON.stringify(cRes.data)}`);
  const commentId = cRes.data.comment.id;
  const replyRes = await api(`/api/posts/${postId}/comments`, { method: "POST", body: JSON.stringify({ content: "E2E reply", parent_id: commentId }) }, cookie);
  assert.equal(replyRes.status, 201);
  assert.equal(replyRes.data.comment.parent_id, commentId);
  const likeRes = await api(`/api/comments/${commentId}/like`, { method: "POST" }, cookie);
  assert.equal(likeRes.data.liked, true);
  const unlikeRes = await api(`/api/comments/${commentId}/like`, { method: "POST" }, cookie);
  assert.equal(unlikeRes.data.liked, false);
  const editRes = await api(`/api/comments/${commentId}`, { method: "PATCH", body: JSON.stringify({ content: "E2E comment edited" }) }, cookie);
  assert.equal(editRes.status, 200, `comment edit failed: ${JSON.stringify(editRes.data)}`);
  const feedRow = (await api("/api/feed?tab=foryou", {}, cookie)).data.posts.find((p) => p.id === postId);
  assert.ok(feedRow && feedRow.latest_comment, "feed must carry a single latest_comment preview");
  const delRes = await api(`/api/comments/${commentId}`, { method: "DELETE" }, cookie);
  assert.equal(delRes.status, 200, `comment delete failed: ${JSON.stringify(delRes.data)}`);

  // 6. Like, Repost, Bookmark
  assert.equal((await api(`/api/posts/${postId}/interact`, { method: "POST", body: JSON.stringify({ action: "like" }) }, cookie)).data.active, true);
  const selfRepost = await api(`/api/posts/${postId}/interact`, { method: "POST", body: JSON.stringify({ action: "repost" }) }, cookie);
  assert.equal(selfRepost.status, 409, "an author cannot repost their own post");
  const repostAuthorCookie = await googleUser({ username: `source_${suffix}`, email: `source_${suffix}@kora.social` });
  const sourcePost = await api(
    "/api/posts",
    { method: "POST", body: JSON.stringify({ content: "E2E repost source" }) },
    repostAuthorCookie
  );
  assert.equal(sourcePost.status, 201, `repost source post failed: ${JSON.stringify(sourcePost.data)}`);
  const repost = await api(
    `/api/posts/${sourcePost.data.id}/interact`,
    { method: "POST", body: JSON.stringify({ action: "repost" }) },
    cookie
  );
  assert.equal(repost.status, 200, `repost failed: ${JSON.stringify(repost.data)}`);
  assert.equal(repost.data.active, true, "reposting another user's post should activate the repost");
  assert.equal((await api(`/api/posts/${postId}/interact`, { method: "POST", body: JSON.stringify({ action: "bookmark" }) }, cookie)).data.active, true);

  // 7. Comment
  const cmt = await api(`/api/posts/${postId}/comments`, { method: "POST", body: JSON.stringify({ content: "Great post!" }) }, cookie);
  assert.equal(cmt.status, 201);

  // 8. Story create & view
  const sty = await api("/api/stories", { method: "POST", body: JSON.stringify({ content: "E2E 24h story" }) }, cookie);
  assert.equal(sty.status, 201);
  assert.equal((await api(`/api/stories/${sty.data.id}/view`, { method: "POST" }, cookie)).status, 200);

  // 9. Private Messaging
  const cnv = await api("/api/conversations", { method: "POST", body: JSON.stringify({ username: "amara_dev" }) }, cookie);
  assert.ok(cnv.data.id);
  // Reproduce a long-lived chat: the newest 150 must be loaded, not the oldest
  // 150. Otherwise a send succeeds and updates the list preview while its bubble
  // is permanently missing from the open thread.
  {
    const { openTestDb } = await import("./lib/testdb.mjs");
    const db = openTestDb();
    const insertHistory = db.prepare(
      "INSERT INTO messages (id, conversation_id, sender_id, content, created_at) VALUES (?, ?, ?, ?, ?)"
    );
    const historyStart = Date.UTC(2020, 0, 1);
    for (let i = 0; i < 160; i++) {
      insertHistory.run(`msg_history_${suffix}_${i}`, cnv.data.id, me.data.user.id, `Old history ${i + 1}`, historyStart + i);
    }
    try { db.exec("PRAGMA wal_checkpoint(TRUNCATE)"); } catch { /* best effort */ }
    db.close();
  }
  const msg = await api(`/api/conversations/${cnv.data.id}/messages`, { method: "POST", body: JSON.stringify({ content: "Hey Amara!" }) }, cookie);
  assert.equal(msg.status, 201);
  let latestOutgoing = msg.data.message;
  const threadAfterSend = await api(`/api/conversations/${cnv.data.id}/messages`, {}, cookie);
  assert.equal(threadAfterSend.status, 200);
  assert.equal(threadAfterSend.data.messages.length, 150, "the thread keeps its bounded latest-message window");
  assert.equal(threadAfterSend.data.messages.at(-1)?.id, msg.data.message.id, "the sent message must appear as the newest bubble, not only in the chat-list preview");
  assert.equal(threadAfterSend.data.messages.at(-1)?.content, "Hey Amara!");
  assert.ok(threadAfterSend.data.messages.some((m) => m.content === "Old history 160"), "the newest portion of the older history is retained");
  assert.ok(!threadAfterSend.data.messages.some((m) => m.content === "Old history 1"), "the oldest message falls outside the 150-message window");
  const messageTargetId = `msg_history_${suffix}_5`;
  const aroundTarget = await api(
    `/api/conversations/${cnv.data.id}/messages?around=${encodeURIComponent(messageTargetId)}`,
    {},
    cookie
  );
  assert.equal(aroundTarget.status, 200, "an older notification target must still be readable by a conversation member");
  const targetWindow = aroundTarget.data.messages || [];
  const targetIndex = targetWindow.findIndex((message) => message.id === messageTargetId);
  assert.ok(targetIndex >= 0, "the requested older message must be in the returned window");
  assert.ok(targetIndex > 0 && targetIndex < targetWindow.length - 1, "older and newer context must surround the target");
  assert.equal(targetWindow[targetIndex - 1].id, `msg_history_${suffix}_4`, "older context stays chronologically adjacent");
  assert.equal(targetWindow[targetIndex + 1].id, `msg_history_${suffix}_6`, "newer context stays chronologically adjacent");
  assert.ok(targetWindow.length <= 150, "a message-centered load remains bounded");
  assert.ok(targetWindow.every((message) => !Object.hasOwn(message, "message_rowid")), "the internal ordering key is not exposed to clients");
  const listAfterSend = await api("/api/conversations", {}, cookie);
  assert.equal(
    listAfterSend.data.conversations.find((c) => c.id === cnv.data.id)?.last_message,
    "Hey Amara!",
    "the chat-list preview reports the same send that is visible at the end of the open thread"
  );

  // 9a. Long messages: the ceiling is explicit, never a silent slice. The route
  // used to cut bodies at 2,000 characters without a word — the tail of a long
  // message simply vanished mid-sentence.
  {
    const whole = await api(
      `/api/conversations/${cnv.data.id}/messages`,
      { method: "POST", body: JSON.stringify({ content: "x".repeat(3000) }) },
      cookie
    );
    assert.equal(whole.status, 201, `a 3,000-character message must send: ${JSON.stringify(whole.data)}`);
    assert.equal(String(whole.data.message?.content || "").length, 3000, "the tail of a long message was eaten");
    latestOutgoing = whole.data.message;
    const over = await api(
      `/api/conversations/${cnv.data.id}/messages`,
      { method: "POST", body: JSON.stringify({ content: "y".repeat(4001) }) },
      cookie
    );
    assert.equal(over.status, 400, "an over-long message must be refused, not truncated");
    assert.match(String(over.data.error || ""), /limit is 4,000/, "the refusal must state the ceiling");
  }

  // 9b. Chat-list receipts: my row heads with my message, sent-but-unread until the
  // recipient's read cursor passes it (GET on the messages advances it), then read.
  const rowOf = (list) => list.data.conversations.find((x) => x.id === cnv.data.id);
  const beforeResponse = await api("/api/conversations", {}, cookie);
  assert.match(
    beforeResponse.headers.get("cache-control") || "",
    /(?:^|,)\s*no-store(?:,|$)/i,
    "the personalized conversation list must never be served from an HTTP cache"
  );
  const before = rowOf(beforeResponse);
  assert.equal(before.last_message_mine, 1, "my own message must head my row");
  assert.equal(before.last_message, latestOutgoing.content, "the latest outgoing text must be the row preview");
  assert.equal(Number(before.last_message_at), Number(latestOutgoing.created_at), "the row stamp must use that message's timestamp");
  assert.equal(before.last_message_read, 0, "nobody on the other side has read it yet");
  assert.equal(before.last_message_delivered, 0, "no heartbeat on the other side yet: not delivered");
  // Her app opens — a heartbeat, not a read. The row must move one step, not two.
  {
    const { openTestDb } = await import("./lib/testdb.mjs");
    const db = openTestDb();
    db.prepare("UPDATE users SET last_seen_at = ? WHERE id = ?").run(Date.now(), "usr_amara");
    try { db.exec("PRAGMA wal_checkpoint(TRUNCATE)"); } catch { /* best effort */ }
    db.close();
  }
  const mid = rowOf(await api("/api/conversations", {}, cookie));
  assert.equal(mid.last_message_delivered, 1, "their heartbeat after my message means delivered");
  assert.equal(mid.last_message_read, 0, "a heartbeat is not a read");
  let amaraCookie = "";
  {
    // A session for the seeded recipient: googleUser() only creates fresh users, and
    // amara_dev already exists, so her session row is inserted the same way hers
    // would be on login.
    const crypto = await import("node:crypto");
    const { openTestDb } = await import("./lib/testdb.mjs");
    const db = openTestDb();
    const token = crypto.randomBytes(32).toString("hex");
    db.prepare(
      `INSERT INTO sessions (id, user_id, token_hash, user_agent, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(
      `ses_${crypto.randomBytes(9).toString("hex")}`,
      "usr_amara",
      crypto.createHash("sha256").update(token).digest("hex"),
      "e2e-amara",
      Date.now() + 864e5,
      Date.now()
    );
    try { db.exec("PRAGMA wal_checkpoint(TRUNCATE)"); } catch { /* best effort */ }
    db.close();
    amaraCookie = `kora_session=${token}`;
    const opened = await api(`/api/conversations/${cnv.data.id}/messages`, {}, amaraCookie);
    assert.equal(opened.status, 200, "the recipient opens the chat");
  }
  const after = rowOf(await api("/api/conversations", {}, cookie));
  assert.equal(after.last_message, latestOutgoing.content, "reading it must not leave the row on the previous preview");
  assert.equal(Number(after.last_message_at), Number(latestOutgoing.created_at), "the read row must keep the sent message's time");
  assert.equal(after.last_message_read, 1, "the recipient's read cursor must turn my tick blue");
  assert.equal(after.last_message_delivered, 0, "read outranks delivered: one message, one state");
  // Date.now() has millisecond precision; two sends can share one tick. The
  // row must still choose the later insert, not an arbitrary equal-time row.
  {
    const { openTestDb } = await import("./lib/testdb.mjs");
    const db = openTestDb();
    const tieAt = Number(latestOutgoing.created_at);
    const tieText = "same-millisecond follow-up";
    db.prepare(
      "INSERT INTO messages (id, conversation_id, sender_id, content, created_at) VALUES (?, ?, ?, ?, ?)"
    ).run(`msg_tie_${suffix}`, cnv.data.id, me.data.user.id, tieText, tieAt);
    try { db.exec("PRAGMA wal_checkpoint(TRUNCATE)"); } catch { /* best effort */ }
    db.close();
    const tied = rowOf(await api("/api/conversations", {}, cookie));
    assert.equal(tied.last_message, tieText, "the most recently inserted message must win an equal timestamp");
    assert.equal(Number(tied.last_message_at), tieAt, "the tied row still carries the message timestamp");
  }
  // The open chat's poll carries the live headcount of the OTHER side. Amara
  // just opened the chat, so her heartbeat is fresh and she counts — while the
  // reader never counts themselves, in the pane or in the list.
  const open = await api(`/api/conversations/${cnv.data.id}/messages`, {}, cookie);
  assert.ok(Number(open.data.others_online) >= 1, "a peer who just opened the chat must count as online");

  // 9b½. Peek: a burst of messages must be enumerable WITHOUT reading them —
  // the chat poll turns each peeked message into its own phone notification,
  // and a read-that-marks-read would erase the unread state it came to report.
  for (const text of ["peek one", "peek two", "peek three"]) {
    const sent = await api(
      `/api/conversations/${cnv.data.id}/messages`,
      { method: "POST", body: JSON.stringify({ content: text }) },
      amaraCookie
    );
    assert.equal(sent.status, 201, `amara sends "${text}"`);
  }
  const peekRow = rowOf(await api("/api/conversations", {}, cookie));
  assert.equal(Number(peekRow.unread_count), 3, "three unseen messages must count as three unread");
  const peek = await api(`/api/conversations/${cnv.data.id}/messages?peek=1`, {}, cookie);
  assert.equal(peek.status, 200);
  assert.equal((peek.data.messages || []).length, 3, "peek lists exactly the unread messages");
  assert.ok(
    (peek.data.messages || []).every((m) => m.content.startsWith("peek ")),
    "peek returns only what the reader has not seen"
  );
  const stillRow = rowOf(await api("/api/conversations", {}, cookie));
  assert.equal(Number(stillRow.unread_count), 3, "peek must not advance the read cursor");
  const readNow = await api(`/api/conversations/${cnv.data.id}/messages`, {}, cookie);
  assert.equal(readNow.status, 200, "opening the chat still reads it");
  const peekAfter = await api(`/api/conversations/${cnv.data.id}/messages?peek=1`, {}, cookie);
  assert.equal((peekAfter.data.messages || []).length, 0, "after reading, nothing is unread");

  // Chat controls live on the membership row: bulk changes persist for
  // this reader only, mute suppresses stored message notifications and push fanout, and
  // "delete for me" clears only this member's history without deleting a chat.
  const secondChat = await api(
    "/api/conversations",
    { method: "POST", body: JSON.stringify({ username: "tunde_creates" }) },
    cookie
  );
  assert.equal(secondChat.status, 201, `second direct chat failed: ${JSON.stringify(secondChat.data)}`);
  const controlIds = [cnv.data.id, secondChat.data.id];
  const changeChats = (action, ids = controlIds, asCookie = cookie) =>
    api("/api/conversations", {
      method: "PATCH",
      body: JSON.stringify({ action, conversation_ids: ids }),
    }, asCookie);
  assert.equal((await api("/api/conversations", {
    method: "PATCH", body: JSON.stringify({ action: "pin", conversation_ids: [cnv.data.id] }),
  })).status, 401, "chat controls require a signed-in member");
  assert.equal((await changeChats("pin", ["not-a-conversation"])).status, 404, "a member cannot mutate a chat they do not belong to");
  assert.equal((await changeChats("pin", Array(51).fill(cnv.data.id))).status, 400, "the bulk endpoint bounds a single request");

  assert.equal((await changeChats("pin")).status, 200);
  assert.equal((await changeChats("favorite")).status, 200);
  assert.equal((await changeChats("archive")).status, 200);
  assert.equal((await changeChats("mute", [cnv.data.id])).status, 200);
  assert.equal((await changeChats("unpin", [cnv.data.id])).status, 200);
  assert.equal((await changeChats("unfavorite", [secondChat.data.id])).status, 200);
  assert.equal((await changeChats("unarchive", [secondChat.data.id])).status, 200);
  const controlled = await api("/api/conversations", {}, cookie);
  const controlledRow = (id) => controlled.data.conversations.find((row) => row.id === id);
  assert.equal(Number(controlledRow(cnv.data.id)?.is_pinned), 0, "unpin persists for this member");
  assert.equal(Number(controlledRow(secondChat.data.id)?.is_pinned), 1, "bulk pin persists on the second chat");
  assert.equal(Number(controlledRow(cnv.data.id)?.is_favorite), 1, "Favourites is persisted per member");
  assert.equal(Number(controlledRow(secondChat.data.id)?.is_favorite), 0, "unfavourite clears only the chosen member's flag");
  assert.equal(Number(controlledRow(cnv.data.id)?.is_archived), 1, "archive keeps the row available in the archived list");
  assert.equal(Number(controlledRow(secondChat.data.id)?.is_archived), 0, "unarchive restores the selected chat");
  assert.equal(Number(controlledRow(cnv.data.id)?.is_muted), 1, "mute persists on the member row");
  const amaraControls = await api("/api/conversations", {}, amaraCookie);
  const amaraRow = amaraControls.data.conversations.find((row) => row.id === cnv.data.id);
  assert.ok(amaraRow, "the other member still has the shared conversation");
  for (const key of ["is_pinned", "is_muted", "is_archived", "is_favorite", "is_hidden"]) {
    assert.equal(Number(amaraRow[key] || 0), 0, `${key} must not leak to the other member`);
  }

  const { openTestDb } = await import("./lib/testdb.mjs");
  const messageNotificationCount = (userId, conversationId) => {
    const db = openTestDb();
    const row = db.prepare(
      "SELECT COUNT(*) as n FROM notifications WHERE user_id = ? AND type = 'message' AND entity_id = ?"
    ).get(userId, conversationId);
    db.close();
    return Number(row?.n || 0);
  };
  const mutedNotifsBefore = messageNotificationCount(me.data.user.id, cnv.data.id);
  const suppressedMessage = await api(
    `/api/conversations/${cnv.data.id}/messages`,
    { method: "POST", body: JSON.stringify({ content: "This muted message should not notify" }) },
    amaraCookie
  );
  assert.equal(suppressedMessage.status, 201, "mute suppresses notification, not message delivery");
  assert.equal(
    messageNotificationCount(me.data.user.id, cnv.data.id),
    mutedNotifsBefore,
    "a muted chat must not write a stored message notification (or fan out push)"
  );
  assert.equal((await changeChats("unmute", [cnv.data.id])).status, 200);
  const unmutedNotifsBefore = messageNotificationCount(me.data.user.id, cnv.data.id);
  const ordinaryMessage = await api(
    `/api/conversations/${cnv.data.id}/messages`,
    { method: "POST", body: JSON.stringify({ content: "An unmuted message should notify" }) },
    amaraCookie
  );
  assert.equal(ordinaryMessage.status, 201);
  assert.equal(
    messageNotificationCount(me.data.user.id, cnv.data.id),
    unmutedNotifsBefore + 1,
    "unmuting restores the server notification row"
  );
  assert.equal((await changeChats("mute", [cnv.data.id])).status, 200);
  const mutedAgainNotificationCount = messageNotificationCount(me.data.user.id, cnv.data.id);

  const globalMessageSnapshot = () => {
    const db = openTestDb();
    const row = db.prepare(
      "SELECT COUNT(*) as n, COALESCE(SUM(COALESCE(deleted_for_everyone, 0)), 0) as globally_deleted FROM messages WHERE conversation_id = ?"
    ).get(cnv.data.id);
    db.close();
    return { count: Number(row?.n || 0), globallyDeleted: Number(row?.globally_deleted || 0) };
  };
  const globalBeforeClear = globalMessageSnapshot();
  const cleared = await changeChats("delete_for_me", [cnv.data.id]);
  assert.equal(cleared.status, 200, `delete for me failed: ${JSON.stringify(cleared.data)}`);
  const ownListAfterClear = await api("/api/conversations", {}, cookie);
  assert.equal(ownListAfterClear.data.conversations.some((row) => row.id === cnv.data.id), false, "delete for me hides only my conversation row");
  const ownThreadAfterClear = await api(`/api/conversations/${cnv.data.id}/messages`, {}, cookie);
  assert.equal((ownThreadAfterClear.data.messages || []).length, 0, "my cleared history stays hidden");
  const amaraListAfterClear = await api("/api/conversations", {}, amaraCookie);
  assert.ok(amaraListAfterClear.data.conversations.some((row) => row.id === cnv.data.id), "the other member's row is untouched");
  const amaraThreadAfterClear = await api(`/api/conversations/${cnv.data.id}/messages`, {}, amaraCookie);
  assert.ok((amaraThreadAfterClear.data.messages || []).length > 0, "the other member still has the messages");
  const globalAfterClear = globalMessageSnapshot();
  assert.deepEqual(globalAfterClear, globalBeforeClear, "delete for me must not globally alter or delete messages");
  const deletionRows = openTestDb();
  const meDeleted = deletionRows.prepare(
    "SELECT COUNT(*) as n FROM message_deletions WHERE user_id = ? AND message_id IN (SELECT id FROM messages WHERE conversation_id = ?)"
  ).get(me.data.user.id, cnv.data.id);
  deletionRows.close();
  assert.equal(Number(meDeleted?.n || 0), globalBeforeClear.count, "each existing message is hidden through the per-user deletion ledger");

  await new Promise((resolve) => setTimeout(resolve, 5));
  const laterMessage = await api(
    `/api/conversations/${cnv.data.id}/messages`,
    { method: "POST", body: JSON.stringify({ content: "A new message brings the chat back" }) },
    amaraCookie
  );
  assert.equal(laterMessage.status, 201);
  const restoredRow = rowOf(await api("/api/conversations", {}, cookie));
  assert.ok(restoredRow, "a new message restores the chat to my list");
  assert.equal(Number(restoredRow.is_hidden), 0, "the per-user hidden state is cleared on a new message");
  assert.equal(Number(restoredRow.is_archived), 1, "the member's archived preference survives a delete-for-me and a new message");
  assert.equal(Number(restoredRow.is_favorite), 1, "the member's Favourites setting survives delete-for-me");
  assert.equal(Number(restoredRow.is_muted), 1, "the member's mute preference survives delete-for-me");
  assert.equal(
    messageNotificationCount(me.data.user.id, cnv.data.id),
    mutedAgainNotificationCount,
    "mute remains effective when a new message restores a deleted chat"
  );
  const restoredThread = await api(`/api/conversations/${cnv.data.id}/messages`, {}, cookie);
  assert.deepEqual(
    (restoredThread.data.messages || []).map((m) => m.content),
    ["A new message brings the chat back"],
    "the new message returns without resurrecting the deleted history"
  );

  const typ = await api(
    `/api/conversations/${cnv.data.id}/typing`,
    { method: "POST", body: JSON.stringify({ mode: "text" }) },
    amaraCookie
  );
  assert.equal(typ.status, 200, "a member's typing heartbeat is accepted");
  const poll1 = await api(`/api/conversations/${cnv.data.id}/messages`, {}, cookie);
  // Her display name is whatever the seed chose ("Amara Okafor" under the demo
  // seed, "amara dev" under the bare one) — the assertion reads it, not guesses it.
  {
    const { openTestDb } = await import("./lib/testdb.mjs");
    const db = openTestDb();
    const who = db.prepare("SELECT display_name FROM users WHERE username = 'amara_dev'").get();
    db.close();
    assert.deepEqual(poll1.data.typing, [{ name: who.display_name, mode: "text" }], "the poll must carry her typing");
  }
  await api(`/api/conversations/${cnv.data.id}/typing`, { method: "POST", body: JSON.stringify({ mode: "recording" }) }, amaraCookie);
  const poll2 = await api(`/api/conversations/${cnv.data.id}/messages`, {}, cookie);
  assert.equal(poll2.data.typing.length, 1, "one person, one heartbeat row");
  assert.equal(poll2.data.typing[0].mode, "recording", "the mic heartbeat must replace the composer one");
  {
    const { openTestDb } = await import("./lib/testdb.mjs");
    const db = openTestDb();
    db.prepare("UPDATE typing_state SET expires_at = 1 WHERE conversation_id = ?").run(cnv.data.id);
    try { db.exec("PRAGMA wal_checkpoint(TRUNCATE)"); } catch { /* best effort */ }
    db.close();
  }
  const poll3 = await api(`/api/conversations/${cnv.data.id}/messages`, {}, cookie);
  assert.deepEqual(poll3.data.typing, [], "an expired heartbeat must say nothing");
  // A heartbeat followed by a sent message is stale: the message is the stronger
  // signal, and the indicator must not outstay it.
  await api(`/api/conversations/${cnv.data.id}/typing`, { method: "POST", body: JSON.stringify({ mode: "text" }) }, amaraCookie);
  await api(`/api/conversations/${cnv.data.id}/messages`, { method: "POST", body: JSON.stringify({ content: "Sent, not typing" }) }, amaraCookie);
  const poll4 = await api(`/api/conversations/${cnv.data.id}/messages`, {}, cookie);
  assert.deepEqual(poll4.data.typing, [], "a sent message must retire the heartbeat that preceded it");
  // A seeded user who is NOT in this conversation: a session row, not googleUser,
  // because a fixed fresh username would collide with the last run's leftovers.
  let tundeCookie = "";
  {
    const crypto = await import("node:crypto");
    const { openTestDb } = await import("./lib/testdb.mjs");
    const db = openTestDb();
    const token = crypto.randomBytes(32).toString("hex");
    db.prepare(
      `INSERT INTO sessions (id, user_id, token_hash, user_agent, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(
      `ses_${crypto.randomBytes(9).toString("hex")}`,
      "usr_tunde",
      crypto.createHash("sha256").update(token).digest("hex"),
      "e2e-tunde",
      Date.now() + 864e5,
      Date.now()
    );
    try { db.exec("PRAGMA wal_checkpoint(TRUNCATE)"); } catch { /* best effort */ }
    db.close();
    tundeCookie = `kora_session=${token}`;
  }
  const denied = await api(
    `/api/conversations/${cnv.data.id}/typing`,
    { method: "POST", body: JSON.stringify({ mode: "text" }) },
    tundeCookie
  );
  assert.equal(denied.status, 403, "a non-member must not claim a seat at the keyboard");

  // 10. Search — members only. Anonymous must be refused EVEN for an empty
  // query: the empty query is precisely what leaks the people directory, the
  // newest posts and the trending tags to a signed-out visitor.
  const anonSrch = await api(`/api/search?q=${encodeURIComponent("ElskuTest")}`);
  assert.equal(anonSrch.status, 401, "anonymous search must be refused");
  const anonEmpty = await api("/api/search?q=");
  assert.equal(anonEmpty.status, 401, "the empty-query directory must be refused too");
  const srch = await api(`/api/search?q=${encodeURIComponent("ElskuTest")}`, {}, cookie);
  assert.ok(srch.data.posts.length >= 1, "Search should find new post");
  // With nothing typed the route must answer with the TRENDING tags: the
  // Search screen's Topics pane renders exactly those chips, so an empty
  // search may never come back topic-less.
  const noQ = await api("/api/search?q=", {}, cookie);
  assert.ok(
    Array.isArray(noQ.data.hashtags) && noQ.data.hashtags.length > 0,
    "an empty search must still offer trending topics"
  );
  assert.ok(
    noQ.data.hashtags.every((h) => typeof h.tag === "string" && h.tag && Number(h.post_count) >= 1),
    "every trending topic carries a tag and a post count"
  );

  // 11. Report & Delete Post
  assert.equal(
    (await api("/api/reports", { method: "POST", body: JSON.stringify({ target_type: "post", target_id: postId, reason: "E2E test" }) }, cookie)).status,
    201
  );
  assert.equal((await api(`/api/posts/${postId}`, { method: "DELETE" }, cookie)).status, 200);

  // 11b. Group chat profile: creator is admin, members listed, rename + remove rules
  const grp = await api("/api/conversations", { method: "POST", body: JSON.stringify({ is_group: true, title: "E2E Squad", usernames: ["amara_dev"] }) }, cookie);
  assert.equal(grp.status, 201, `group create failed: ${JSON.stringify(grp.data)}`);
  const grpId = grp.data.id;
  const gInfo = await api(`/api/conversations/${grpId}/members`, {}, cookie);
  assert.equal(gInfo.status, 200, `group info failed: ${JSON.stringify(gInfo.data)}`);
  assert.equal(gInfo.data.my_role, "admin");
  // Rule 7, contract change: creating a group no longer adds the people named in it.
  // They are *invited* and join when they accept (see tests/requests.mjs), so the group
  // must contain the creator and nobody else. The old assertion was
  // `members.length >= 1`, which passed whether or not anybody was added — it never
  // tested the thing it appeared to test.
  assert.deepEqual(grp.data.invited, ["amara_dev"], `expected an invitation: ${JSON.stringify(grp.data)}`);
  assert.equal(gInfo.data.members.length, 1, `an invitee joined without accepting: ${JSON.stringify(gInfo.data.members.map((m) => m.username))}`);
  assert.equal(gInfo.data.members[0].username, username, "the creator should be the only member");
  assert.equal(
    (await api(`/api/conversations/${grpId}`, { method: "PATCH", body: JSON.stringify({ title: "E2E Squad HQ" }) }, cookie)).status,
    200
  );
  const selfId = gInfo.data.members.find((m) => m.username === username).id;
  assert.equal((await api(`/api/conversations/${grpId}/members/${selfId}`, { method: "DELETE" }, cookie)).status, 200);

  // 12. Block user
  assert.equal((await api("/api/users/tunde_creates/block", { method: "POST" }, cookie)).data.blocked, true);

  // 13. Dead sign-in surfaces stay dead.
  // Password login was removed on purpose (one verified way in: Google), and the
  // half-built OTP endpoints went with it — they could issue real SMS/email codes
  // that nothing could redeem, and echoed the code back in the response whenever
  // no provider key was configured. A 404 here is the guarantee that neither
  // surface can quietly come back.
  const passwordLogin = await api("/api/auth/login", { method: "POST", body: JSON.stringify({ email: "x@y.z" }) });
  assert.equal(passwordLogin.status, 410, "password login must stay closed");
  for (const path of ["/api/auth/otp/send", "/api/auth/otp/verify"]) {
    const res = await api(path, { method: "POST", body: JSON.stringify({ target: "a@b.co", channel: "email" }) });
    assert.equal(res.status, 404, `${path} must not exist (got ${res.status}: ${JSON.stringify(res.data)})`);
  }

  // 13b. Status audience — "Close Friends" is a list the server enforces at
  // every door, not a green pill on a compose screen. Three fresh members:
  // the author, a mate who follows AND is chosen, a stranger who follows but
  // is not chosen. D1 enforces no foreign keys, so every row these three
  // create is deleted again below — including via account deletion, which
  // drops close-friends rows both ways.
  const rnd = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const authorU = `st_author_${rnd}`;
  const mateU = `st_mate_${rnd}`;
  const strU = `st_str_${rnd}`;
  const authorC = await googleUser({ username: authorU, email: `${authorU}@e2e.test`, displayName: "Status Author" });
  const mateC = await googleUser({ username: mateU, email: `${mateU}@e2e.test`, displayName: "Status Mate" });
  const strC = await googleUser({ username: strU, email: `${strU}@e2e.test`, displayName: "Status Stranger" });
  const idOf = async (cookie) => (await api("/api/auth/me", {}, cookie)).data.user.id;

  const followAs = async (cookie, who) => {
    const res = await api(`/api/users/${who}/follow`, { method: "POST" }, cookie);
    assert.equal(res.status, 200, `follow ${who} failed: ${JSON.stringify(res.data)}`);
    assert.equal(res.data.following, true, `expected a real follow of ${who}, got ${JSON.stringify(res.data)}`);
  };
  await followAs(mateC, authorU);
  await followAs(strC, authorU);
  await followAs(authorC, mateU); // the list only accepts people the owner follows

  const cfPut = (ids, cookie) =>
    api("/api/close-friends", { method: "PUT", body: JSON.stringify({ friend_ids: ids }) }, cookie);
  const mateId = await idOf(mateC);
  const strId = await idOf(strC);
  const cfOk = await cfPut([mateId], authorC);
  assert.equal(cfOk.status, 200, `close-friends put failed: ${JSON.stringify(cfOk.data)}`);
  assert.equal(cfOk.data.friends.length, 1, "the list must round-trip one name");
  const cfStranger = await cfPut([strId], authorC);
  assert.equal(cfStranger.status, 400, "a stranger cannot be hand-crafted onto a list");

  const mkStory = (body, cookie) =>
    api("/api/stories", { method: "POST", body: JSON.stringify(body) }, cookie);
  const storyAll = await mkStory({
    content: `everyone ${rnd}`,
    text_x: 72,
    text_y: 31,
    text_scale: 2.2,
  }, authorC);
  assert.equal(storyAll.status, 201, `all-status failed: ${JSON.stringify(storyAll.data)}`);
  const authorRows = await api("/api/stories", {}, authorC);
  assert.equal(authorRows.status, 200);
  const createdLayout = authorRows.data.stories.find((s) => s.id === storyAll.data.id);
  assert.deepEqual(
    [createdLayout?.text_x, createdLayout?.text_y, createdLayout?.text_scale],
    [72, 31, 2.2],
    "POST and GET must round-trip the text placement and scale"
  );
  const layoutEdit = await api(`/api/stories/${storyAll.data.id}`, {
    method: "PATCH",
    body: JSON.stringify({ text_x: 19, text_y: 84, text_scale: 0.7 }),
  }, authorC);
  assert.equal(layoutEdit.status, 200, `layout edit failed: ${JSON.stringify(layoutEdit.data)}`);
  const layoutAfterEdit = await api("/api/stories", {}, authorC);
  const editedLayout = layoutAfterEdit.data.stories.find((s) => s.id === storyAll.data.id);
  assert.deepEqual([editedLayout?.text_x, editedLayout?.text_y, editedLayout?.text_scale], [19, 84, 0.7]);
  const contentOnlyEdit = await api(`/api/stories/${storyAll.data.id}`, {
    method: "PATCH",
    body: JSON.stringify({ content: `everyone ${rnd}` }),
  }, authorC);
  assert.equal(contentOnlyEdit.status, 200);
  const layoutAfterContentEdit = await api("/api/stories", {}, authorC);
  const preservedLayout = layoutAfterContentEdit.data.stories.find((s) => s.id === storyAll.data.id);
  assert.deepEqual(
    [preservedLayout?.text_x, preservedLayout?.text_y, preservedLayout?.text_scale],
    [19, 84, 0.7],
    "a content-only edit must not reset the saved layout"
  );
  const badLayoutEdit = await api(`/api/stories/${storyAll.data.id}`, {
    method: "PATCH",
    body: JSON.stringify({ text_scale: "large" }),
  }, authorC);
  assert.equal(badLayoutEdit.status, 400, "PATCH must reject non-numeric geometry too");
  const badLayout = await mkStory({ content: `bad layout ${rnd}`, text_x: "25" }, authorC);
  assert.equal(badLayout.status, 400, "non-numeric layout input must not be persisted");
  const badHighlightColor = await mkStory({ content: `bad highlight ${rnd}`, text_background_color: "red" }, authorC);
  assert.equal(badHighlightColor.status, 400, "POST must reject unsupported highlight colors");

  const photoStory = await mkStory({
    content: `photo caption ${rnd}`,
    overlay_text: `photo overlay ${rnd}`,
    text_color: "#ff6b9d",
    text_font: "serif",
    text_italic: true,
    text_outline: true,
    text_align: "left",
    text_background: true,
    text_background_color: "#2563eb",
    text_glow: true,
    text_rotation: -35,
    media_rotation: 24,
    media_url: "/api/media/story-layout-e2e",
    media_mime: "image/jpeg",
    media_x: 32,
    media_y: -21,
    media_scale: 0.65,
  }, authorC);
  assert.equal(photoStory.status, 201, `photo layout create failed: ${JSON.stringify(photoStory.data)}`);
  const videoStory = await mkStory({
    content: `video caption ${rnd}`,
    overlay_text: `video overlay ${rnd}`,
    media_url: "/api/media/story-video-layout-e2e",
    media_mime: "video/mp4",
  }, authorC);
  assert.equal(videoStory.status, 201, `video status create failed: ${JSON.stringify(videoStory.data)}`);
  const photoRows = await api("/api/stories", {}, authorC);
  const createdPhotoLayout = photoRows.data.stories.find((s) => s.id === photoStory.data.id);
  assert.equal(createdPhotoLayout?.overlay_text, `photo overlay ${rnd}`, "photo overlay text must round-trip independently of its caption");
  assert.deepEqual([createdPhotoLayout?.text_color, createdPhotoLayout?.text_font], ["#ff6b9d", "serif"], "photo overlay color and font must round-trip");
  assert.equal(createdPhotoLayout?.text_background_color, "#2563eb", "photo highlight color must round-trip independently of its text color");
  assert.deepEqual(
    [createdPhotoLayout?.text_italic, createdPhotoLayout?.text_outline, createdPhotoLayout?.text_align, createdPhotoLayout?.text_background, createdPhotoLayout?.text_glow],
    [1, 1, "left", 1, 1],
    "all screenshot formatting controls must round-trip as saved story style"
  );
  assert.deepEqual([createdPhotoLayout?.text_rotation, createdPhotoLayout?.media_rotation], [-35, 24], "text and image rotation must round-trip");
  const createdVideoLayout = photoRows.data.stories.find((s) => s.id === videoStory.data.id);
  assert.equal(createdVideoLayout?.media_mime, "video/mp4", "video media must round-trip as a status");
  assert.equal(createdVideoLayout?.overlay_text, `video overlay ${rnd}`, "video overlay text must round-trip independently of its caption");
  assert.deepEqual([createdVideoLayout?.text_color, createdVideoLayout?.text_font], ["#ffffff", "classic"], "video overlays default to white Editor text");
  assert.equal(createdVideoLayout?.text_background_color, "#000000", "video highlights default to black");
  assert.deepEqual(
    [createdVideoLayout?.text_italic, createdVideoLayout?.text_outline, createdVideoLayout?.text_align, createdVideoLayout?.text_background, createdVideoLayout?.text_glow],
    [0, 0, "center", 0, 0],
    "video overlays default to plain centered formatting"
  );
  assert.deepEqual([createdVideoLayout?.text_rotation, createdVideoLayout?.media_rotation], [0, 0], "new statuses default to upright text and media");
  assert.deepEqual(
    [createdPhotoLayout?.media_x, createdPhotoLayout?.media_y, createdPhotoLayout?.media_scale],
    [32, -21, 0.65],
    "POST and GET must round-trip photo position and zoom"
  );
  const photoLayoutEdit = await api(`/api/stories/${photoStory.data.id}`, {
    method: "PATCH",
    body: JSON.stringify({ media_x: 74, media_y: -48, media_scale: 2.35, media_rotation: 47 }),
  }, authorC);
  assert.equal(photoLayoutEdit.status, 200, `photo layout edit failed: ${JSON.stringify(photoLayoutEdit.data)}`);
  const photoRowsAfterEdit = await api("/api/stories", {}, authorC);
  const editedPhotoLayout = photoRowsAfterEdit.data.stories.find((s) => s.id === photoStory.data.id);
  assert.deepEqual([editedPhotoLayout?.media_x, editedPhotoLayout?.media_y, editedPhotoLayout?.media_scale], [74, -48, 2.35]);
  assert.equal(editedPhotoLayout?.media_rotation, 47, "media rotation edits must round-trip");
  assert.equal(editedPhotoLayout?.overlay_text, `photo overlay ${rnd}`, "a media-layout edit must preserve overlay text");
  const photoOverlayEdit = await api(`/api/stories/${photoStory.data.id}`, {
    method: "PATCH",
    body: JSON.stringify({ overlay_text: `edited photo overlay ${rnd}`, text_x: 67, text_y: 35, text_scale: 1.3, text_color: "#74c0fc", text_font: "typewriter", text_italic: false, text_outline: false, text_align: "right", text_background: false, text_background_color: "#db2777", text_glow: false, text_rotation: -61 }),
  }, authorC);
  assert.equal(photoOverlayEdit.status, 200, "PATCH must allow editing the overlay text and placement");
  const overlayRowsAfterEdit = await api("/api/stories", {}, authorC);
  const editedPhotoOverlay = overlayRowsAfterEdit.data.stories.find((s) => s.id === photoStory.data.id);
  assert.equal(editedPhotoOverlay?.overlay_text, `edited photo overlay ${rnd}`, "overlay edits must round-trip through GET");
  assert.deepEqual([editedPhotoOverlay?.text_color, editedPhotoOverlay?.text_font], ["#74c0fc", "typewriter"], "overlay style edits must round-trip through GET");
  assert.equal(editedPhotoOverlay?.text_background_color, "#db2777", "highlight color edits must round-trip independently");
  assert.deepEqual(
    [editedPhotoOverlay?.text_italic, editedPhotoOverlay?.text_outline, editedPhotoOverlay?.text_align, editedPhotoOverlay?.text_background, editedPhotoOverlay?.text_glow],
    [0, 0, "right", 0, 0],
    "format controls must be editable through PATCH"
  );
  assert.equal(editedPhotoOverlay?.text_rotation, -61, "overlay rotation edits must round-trip through GET");
  const photoCaptionOnlyEdit = await api(`/api/stories/${photoStory.data.id}`, {
    method: "PATCH",
    body: JSON.stringify({ content: `photo caption ${rnd}` }),
  }, authorC);
  assert.equal(photoCaptionOnlyEdit.status, 200);
  const photoRowsAfterCaptionEdit = await api("/api/stories", {}, authorC);
  const preservedPhotoLayout = photoRowsAfterCaptionEdit.data.stories.find((s) => s.id === photoStory.data.id);
  assert.deepEqual(
    [preservedPhotoLayout?.media_x, preservedPhotoLayout?.media_y, preservedPhotoLayout?.media_scale],
    [74, -48, 2.35],
    "a caption-only edit must preserve photo position and zoom"
  );
  assert.equal(preservedPhotoLayout?.overlay_text, `edited photo overlay ${rnd}`, "caption-only edit must preserve overlay text");
  assert.deepEqual(
    [preservedPhotoLayout?.text_x, preservedPhotoLayout?.text_y, preservedPhotoLayout?.text_scale],
    [67, 35, 1.3],
    "caption-only edit must preserve the overlay placement"
  );
  assert.deepEqual([preservedPhotoLayout?.text_color, preservedPhotoLayout?.text_font], ["#74c0fc", "typewriter"], "caption-only edit must preserve overlay typography");
  assert.equal(preservedPhotoLayout?.text_background_color, "#db2777", "caption-only edit must preserve the highlight color");
  assert.deepEqual(
    [preservedPhotoLayout?.text_italic, preservedPhotoLayout?.text_outline, preservedPhotoLayout?.text_align, preservedPhotoLayout?.text_background, preservedPhotoLayout?.text_glow],
    [0, 0, "right", 0, 0],
    "caption-only edit must preserve formatting controls"
  );
  assert.deepEqual([preservedPhotoLayout?.text_rotation, preservedPhotoLayout?.media_rotation], [-61, 47], "caption-only edit must preserve both rotations");
  const badPhotoLayoutEdit = await api(`/api/stories/${photoStory.data.id}`, {
    method: "PATCH",
    body: JSON.stringify({ media_scale: "far" }),
  }, authorC);
  assert.equal(badPhotoLayoutEdit.status, 400, "PATCH must reject non-numeric photo geometry");
  const badTextColorEdit = await api(`/api/stories/${photoStory.data.id}`, {
    method: "PATCH",
    body: JSON.stringify({ text_color: "red; background:url(javascript:alert(1))" }),
  }, authorC);
  assert.equal(badTextColorEdit.status, 400, "PATCH must reject arbitrary CSS for the text color");
  const badTextBackgroundColorEdit = await api(`/api/stories/${photoStory.data.id}`, {
    method: "PATCH",
    body: JSON.stringify({ text_background_color: "transparent" }),
  }, authorC);
  assert.equal(badTextBackgroundColorEdit.status, 400, "PATCH must reject non-hex highlight colors");
  const badTextFontEdit = await api(`/api/stories/${photoStory.data.id}`, {
    method: "PATCH",
    body: JSON.stringify({ text_font: "serif; background:url(javascript:alert(1))" }),
  }, authorC);
  assert.equal(badTextFontEdit.status, 400, "PATCH must reject unapproved font names");
  const badTextFormatEdit = await api(`/api/stories/${photoStory.data.id}`, {
    method: "PATCH",
    body: JSON.stringify({ text_align: "justify", text_glow: "sparkles" }),
  }, authorC);
  assert.equal(badTextFormatEdit.status, 400, "PATCH must reject unsupported alignment and formatting values");
  const badTextRotationEdit = await api(`/api/stories/${photoStory.data.id}`, {
    method: "PATCH",
    body: JSON.stringify({ text_rotation: "sideways" }),
  }, authorC);
  assert.equal(badTextRotationEdit.status, 400, "PATCH must reject non-numeric text rotation");
  const badMediaRotationEdit = await api(`/api/stories/${photoStory.data.id}`, {
    method: "PATCH",
    body: JSON.stringify({ media_rotation: "clockwise" }),
  }, authorC);
  assert.equal(badMediaRotationEdit.status, 400, "PATCH must reject non-numeric image rotation");

  const storyClose = await mkStory({ content: `close ${rnd}`, audience: "close" }, authorC);
  assert.equal(storyClose.status, 201, `close-status failed: ${JSON.stringify(storyClose.data)}`);
  const defaultLayoutRows = await api("/api/stories", {}, authorC);
  const defaultLayoutStory = defaultLayoutRows.data.stories.find((s) => s.id === storyClose.data.id);
  assert.deepEqual(
    [defaultLayoutStory?.text_x, defaultLayoutStory?.text_y, defaultLayoutStory?.text_scale],
    [50, 50, 1],
    "a caller that omits text geometry gets the documented default"
  );
  assert.deepEqual(
    [defaultLayoutStory?.media_x, defaultLayoutStory?.media_y, defaultLayoutStory?.media_scale],
    [0, 0, 1],
    "a caller that omits photo geometry gets the centered fit-size default"
  );
  assert.deepEqual([defaultLayoutStory?.text_color, defaultLayoutStory?.text_font], ["#ffffff", "classic"], "omitted text styles receive the compatible defaults");
  assert.equal(defaultLayoutStory?.text_background_color, "#000000", "omitted highlight color defaults to black");
  assert.deepEqual(
    [defaultLayoutStory?.text_italic, defaultLayoutStory?.text_outline, defaultLayoutStory?.text_align, defaultLayoutStory?.text_background, defaultLayoutStory?.text_glow],
    [0, 0, "center", 0, 0],
    "omitted format controls keep legacy text plain and centered"
  );
  assert.deepEqual([defaultLayoutStory?.text_rotation, defaultLayoutStory?.media_rotation], [0, 0], "omitted rotations default to upright");
  const storyTypo = await mkStory({ content: `typo ${rnd}`, audience: "everyone" }, authorC);
  assert.equal(storyTypo.status, 400, "an unknown audience must be a 400, never a silent 'all'");

  const contents = async (cookie) => {
    const res = await api("/api/stories", {}, cookie);
    assert.equal(res.status, 200, `feed failed: ${JSON.stringify(res.data)}`);
    return res.data.stories.map((s) => s.content);
  };
  const mateSees = await contents(mateC);
  assert.ok(mateSees.includes(`everyone ${rnd}`), "the mate must see the all-status");
  assert.ok(mateSees.includes(`close ${rnd}`), "the mate must see the close-status");
  const strSees = await contents(strC);
  assert.ok(strSees.includes(`everyone ${rnd}`), "the stranger follows the author, so the all-status shows");
  assert.ok(!strSees.includes(`close ${rnd}`), "the stranger must NEVER see the close-status");

  // The view recorder is a door too: a refused view must not stamp the list.
  const strView = await api(`/api/stories/${storyClose.data.id}/view`, { method: "POST" }, strC);
  assert.equal(strView.status, 403, "a view on a status the feed hides must be refused");
  const mateView = await api(`/api/stories/${storyClose.data.id}/view`, { method: "POST" }, mateC);
  assert.equal(mateView.status, 200, `the mate's view must record: ${JSON.stringify(mateView.data)}`);
  const whoViewed = await api(`/api/stories/${storyClose.data.id}/views`, {}, authorC);
  assert.equal(whoViewed.data.count, 1, "exactly the mate — the stranger was refused");
  assert.equal(whoViewed.data.viewers[0].username, mateU, "the viewer list names the mate");

  // Editing the audience flips who can see it, live.
  const flip = await api(`/api/stories/${storyClose.data.id}`, {
    method: "PATCH",
    body: JSON.stringify({ audience: "all" }),
  }, authorC);
  assert.equal(flip.status, 200, `flip failed: ${JSON.stringify(flip.data)}`);
  const strAfter = await contents(strC);
  assert.ok(strAfter.includes(`close ${rnd}`), "once flipped to all, the stranger sees it");
  const badFlip = await api(`/api/stories/${storyClose.data.id}`, {
    method: "PATCH",
    body: JSON.stringify({ audience: "banana" }),
  }, authorC);
  assert.equal(badFlip.status, 400, "PATCH validates like POST");

  // Cleanup: the stories, the list, then all three accounts (account
  // deletion cascades follows and close-friends rows explicitly).
  assert.equal((await api(`/api/stories/${storyAll.data.id}`, { method: "DELETE" }, authorC)).status, 200);
  assert.equal((await api(`/api/stories/${storyClose.data.id}`, { method: "DELETE" }, authorC)).status, 200);
  assert.equal((await cfPut([], authorC)).status, 200, "the list empties again");
  for (const [cookie, name] of [[authorC, authorU], [mateC, mateU], [strC, strU]]) {
    const gone = await api("/api/users/me", { method: "DELETE" }, cookie);
    assert.equal(gone.status, 200, `cleanup of ${name} failed: ${JSON.stringify(gone.data)}`);
  }

  // 14. Delete Account
  assert.equal((await api("/api/users/me", { method: "DELETE" }, cookie)).status, 200);

  console.log("✅ ALL 14 END-TO-END WORKFLOWS PASSED!");
}

run().catch((err) => {
  console.error("❌ E2E TEST FAILED:", err);
  process.exit(1);
});
