import assert from "node:assert/strict";

const BASE = "http://127.0.0.1:3000";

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
  return { status: res.status, data, cookie: extractCookie(res) };
}

async function run() {
  const suffix = Date.now().toString().slice(-6);
  const username = `tester_${suffix}`;
  const email = `tester_${suffix}@kora.social`;
  const password = "TestPassword123!";

  // 1. Register
  const reg = await api("/api/auth/register", {
    method: "POST",
    body: JSON.stringify({ username, email, display_name: "Test User", password }),
  });
  assert.equal(reg.status, 201, `Register failed: ${JSON.stringify(reg.data)}`);
  const cookie = reg.cookie;
  assert.ok(cookie.startsWith("kora_session="), "Missing session cookie");

  // 2. Me
  const me = await api("/api/auth/me", {}, cookie);
  assert.equal(me.data.user.username, username);

  // 3. Edit Profile
  const edit = await api(
    "/api/users/me",
    { method: "PATCH", body: JSON.stringify({ bio: "Testing Kora E2E", location: "Kano", data_saver: true }) },
    cookie
  );
  assert.equal(edit.status, 200);
  assert.equal(edit.data.user.bio, "Testing Kora E2E");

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
        content: "Hello Kora from automated E2E! #KoraTest",
        poll_options: ["Fast", "Super Fast"],
      }),
    },
    cookie
  );
  assert.equal(post.status, 201);
  const postId = post.data.id;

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
  assert.equal((await api(`/api/posts/${postId}/interact`, { method: "POST", body: JSON.stringify({ action: "repost" }) }, cookie)).data.active, true);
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
  const msg = await api(`/api/conversations/${cnv.data.id}/messages`, { method: "POST", body: JSON.stringify({ content: "Hey Amara!" }) }, cookie);
  assert.equal(msg.status, 201);

  // 10. Search
  const srch = await api(`/api/search?q=${encodeURIComponent("KoraTest")}`);
  assert.ok(srch.data.posts.length >= 1, "Search should find new post");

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
  assert.ok(gInfo.data.members.length >= 1, "group must list participants");
  assert.equal(
    (await api(`/api/conversations/${grpId}`, { method: "PATCH", body: JSON.stringify({ title: "E2E Squad HQ" }) }, cookie)).status,
    200
  );
  const selfId = gInfo.data.members.find((m) => m.username === username).id;
  assert.equal((await api(`/api/conversations/${grpId}/members/${selfId}`, { method: "DELETE" }, cookie)).status, 200);

  // 12. Block user
  assert.equal((await api("/api/users/tunde_creates/block", { method: "POST" }, cookie)).data.blocked, true);

  // 13. Delete Account
  assert.equal((await api("/api/users/me", { method: "DELETE" }, cookie)).status, 200);

  console.log("✅ ALL 13 END-TO-END WORKFLOWS PASSED!");
}

run().catch((err) => {
  console.error("❌ E2E TEST FAILED:", err);
  process.exit(1);
});
