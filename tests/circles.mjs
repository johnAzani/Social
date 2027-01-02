// Circles: lifecycle, visibility, membership requests, invitations, roles,
// reporting, and preservation of posts when a Circle is archived.
//
// Fixtures are written to the same local SQLite/D1 database the dev server uses;
// this suite never points at production and always removes only its own rows.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import { openTestDb } from "./lib/testdb.mjs";

const BASE = process.env.KORA_BASE || "http://127.0.0.1:3000";
const created = { users: [], circles: [], posts: [], comments: [], media: [], campaigns: [], stories: [], follows: [], closeFriends: [] };
const db = () => openTestDb();

function makeUser(prefix) {
  const d = db();
  const now = Date.now();
  const id = `usr_${crypto.randomBytes(9).toString("hex")}`;
  const username = `${prefix}_${crypto.randomBytes(3).toString("hex")}`;
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = `${salt}:${crypto.scryptSync(crypto.randomBytes(24).toString("hex"), salt, 64).toString("hex")}`;
  d.prepare(
    `INSERT INTO users (id, username, email, password_hash, display_name, role, is_verified, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'user', 0, ?, ?)`
  ).run(id, username, `${username}@example.test`, hash, username, now, now);
  const token = crypto.randomBytes(32).toString("hex");
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  d.prepare("INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?)")
    .run(`ses_${crypto.randomBytes(8).toString("hex")}`, id, tokenHash, now, now + 86_400_000);
  d.close();
  created.users.push(id);
  return { id, username, cookie: `kora_session=${token}`, display_name: username };
}

async function api(path, opts = {}, cookie = "") {
  const headers = { ...(opts.headers || {}) };
  if (cookie) headers.cookie = cookie;
  let body = opts.body;
  if (body && typeof body !== "string") {
    headers["content-type"] = "application/json";
    body = JSON.stringify(body);
  }
  const response = await fetch(`${BASE}${path}`, { ...opts, headers, body });
  const text = await response.text();
  let data = {};
  try { data = JSON.parse(text); } catch { data = { raw: text }; }
  return { status: response.status, data, headers: Object.fromEntries(response.headers.entries()) };
}

async function createCircle(owner, name, visibility, join_policy, images = {}) {
  const result = await api("/api/communities", {
    method: "POST",
    body: { name, description: `Test ${name}`, category: "Test", rules: "Be kind.", visibility, join_policy, ...images },
  }, owner.cookie);
  if (result.data.id) created.circles.push(result.data.id);
  return result;
}

async function createPost(author, content, communityId, community_visibility) {
  const result = await api("/api/posts", {
    method: "POST",
    body: { content, community_id: communityId, community_visibility },
  }, author.cookie);
  if (result.data.id) created.posts.push(result.data.id);
  return result;
}

function createMediaAsset(uploaderId, purpose = "post") {
  const id = `med_${crypto.randomBytes(9).toString("hex")}`;
  const iconPath = new URL("../public/favicon.ico", import.meta.url).pathname;
  const bytes = readFileSync(iconPath);
  const d = db();
  try {
    d.prepare(
      `INSERT INTO media_assets (id, uploader_id, filename, mime_type, size_bytes, storage_path, purpose, content_hash, created_at)
       VALUES (?, ?, 'circle-test.ico', 'image/x-icon', ?, ?, ?, ?, ?)`
    ).run(id, uploaderId, bytes.length, iconPath, purpose, `circle-${id}`, Date.now());
  } finally {
    d.close();
  }
  created.media.push(id);
  return id;
}

function attachMedia(postId, uploaderId) {
  const id = createMediaAsset(uploaderId, "post");
  const d = db();
  try {
    d.prepare("UPDATE posts SET media_url = ?, media_mime = 'image/x-icon' WHERE id = ?")
      .run(`/api/media/${id}`, postId);
  } finally {
    d.close();
  }
  return id;
}

function attachStory(authorId, mediaId, audience = "all", expiresAt = Date.now() + 3_600_000) {
  const id = `sty_${crypto.randomBytes(9).toString("hex")}`;
  const now = Date.now();
  const d = db();
  try {
    d.prepare(
      `INSERT INTO stories (id, author_id, content, media_url, media_mime, audience, bg_color, expires_at, created_at)
       VALUES (?, ?, 'Circle story fixture', ?, 'image/x-icon', ?, '#6366f1', ?, ?)`
    ).run(id, authorId, `/api/media/${mediaId}`, audience, expiresAt, now);
  } finally {
    d.close();
  }
  created.stories.push(id);
  return id;
}

function follow(followerId, followingId) {
  const d = db();
  try {
    d.prepare("INSERT INTO follows (follower_id, following_id, created_at) VALUES (?, ?, ?)")
      .run(followerId, followingId, Date.now());
  } finally {
    d.close();
  }
  created.follows.push([followerId, followingId]);
}

function addCloseFriend(authorId, friendId) {
  const d = db();
  try {
    d.prepare("INSERT INTO close_friends (user_id, friend_id, created_at) VALUES (?, ?, ?)")
      .run(authorId, friendId, Date.now());
  } finally {
    d.close();
  }
  created.closeFriends.push([authorId, friendId]);
}

function createTestCampaign() {
  const id = `cmp_${crypto.randomBytes(9).toString("hex")}`;
  const now = Date.now();
  const d = db();
  try {
    d.prepare(
      `INSERT INTO ad_campaigns
         (id, advertiser_name, format, status, creative_type, creative_url, headline, cta_text, cta_url,
          budget_cents, spent_cents, cpv_cents, creator_share_pct, starts_at, ends_at, created_at, updated_at)
       VALUES (?, 'Circle privacy test', 'image_banner', 'active', 'image', 'https://example.test/creative.jpg',
               'Circle ad eligibility', 'Visit', 'https://example.test/', 100000, 0, 2, 50, 0, 0, ?, ?)`
    ).run(id, now, now);
  } finally {
    d.close();
  }
  created.campaigns.push(id);
  return id;
}

function cleanup() {
  const d = db();
  try {
    for (const id of created.campaigns) {
      d.prepare("DELETE FROM ad_impressions WHERE campaign_id = ?").run(id);
      d.prepare("DELETE FROM ad_campaigns WHERE id = ?").run(id);
    }
    for (const id of created.stories) {
      d.prepare("DELETE FROM story_views WHERE story_id = ?").run(id);
      d.prepare("DELETE FROM stories WHERE id = ?").run(id);
    }
    for (const id of created.posts) {
      d.prepare("DELETE FROM reports WHERE target_type = 'comment' AND target_id IN (SELECT id FROM comments WHERE post_id = ?)").run(id);
      d.prepare("DELETE FROM comments WHERE post_id = ? OR parent_id IN (SELECT id FROM comments WHERE post_id = ?)").run(id, id);
      d.prepare("DELETE FROM likes WHERE post_id = ?").run(id);
      d.prepare("DELETE FROM reposts WHERE post_id = ?").run(id);
      d.prepare("DELETE FROM bookmarks WHERE post_id = ?").run(id);
      d.prepare("DELETE FROM reports WHERE target_type = 'post' AND target_id = ?").run(id);
      d.prepare("DELETE FROM posts WHERE id = ?").run(id);
    }
    for (const id of created.media) {
      d.prepare("DELETE FROM media_views WHERE media_id = ?").run(id);
      d.prepare("DELETE FROM media_assets WHERE id = ?").run(id);
    }
    for (const id of created.circles) {
      d.prepare("DELETE FROM reports WHERE target_type = 'community' AND target_id = ?").run(id);
      d.prepare("DELETE FROM community_requests WHERE community_id = ?").run(id);
      d.prepare("DELETE FROM community_bans WHERE community_id = ?").run(id);
      d.prepare("DELETE FROM community_members WHERE community_id = ?").run(id);
      d.prepare("DELETE FROM communities WHERE id = ?").run(id);
    }
    for (const [followerId, followingId] of created.follows) {
      d.prepare("DELETE FROM follows WHERE follower_id = ? AND following_id = ?").run(followerId, followingId);
    }
    for (const [ownerId, friendId] of created.closeFriends) {
      d.prepare("DELETE FROM close_friends WHERE user_id = ? AND friend_id = ?").run(ownerId, friendId);
    }
    for (const id of created.users) {
      d.prepare("DELETE FROM notifications WHERE user_id = ? OR actor_id = ?").run(id, id);
      d.prepare("DELETE FROM community_requests WHERE user_id = ? OR acted_by = ?").run(id, id);
      d.prepare("DELETE FROM community_bans WHERE user_id = ? OR actor_id = ?").run(id, id);
      d.prepare("DELETE FROM community_members WHERE user_id = ?").run(id);
      d.prepare("DELETE FROM sessions WHERE user_id = ?").run(id);
      d.prepare("DELETE FROM follows WHERE follower_id = ? OR following_id = ?").run(id, id);
      d.prepare("DELETE FROM blocked_users WHERE blocker_id = ? OR blocked_id = ?").run(id, id);
      d.prepare("DELETE FROM reports WHERE reporter_id = ?").run(id);
      d.prepare("DELETE FROM users WHERE id = ?").run(id);
    }
  } finally {
    try { d.exec("PRAGMA wal_checkpoint(TRUNCATE)"); } catch { /* best effort */ }
    d.close();
  }
}

let checks = 0;
let failures = 0;
function check(label, fn) {
  checks += 1;
  try {
    fn();
    console.log(`  ok  ${label}`);
  } catch (error) {
    failures += 1;
    console.log(`  FAIL  ${label}\n        ${error instanceof Error ? error.message : error}`);
  }
}

const suffix = crypto.randomBytes(4).toString("hex");
const owner = makeUser("circle_owner");
const member = makeUser("circle_member");
const outsider = makeUser("circle_outsider");
const invitee = makeUser("circle_invitee");

try {
  console.log("Circles are free, multi-create, and server-enforced");
  const newCircleAvatarId = createMediaAsset(owner.id, "avatar");
  const newCircleCoverId = createMediaAsset(owner.id, "cover");
  const publicCircle = await createCircle(owner, `Public-${suffix}`, "public", "open", {
    avatar_url: `/api/media/${newCircleAvatarId}`,
    cover_url: `/api/media/${newCircleCoverId}`,
  });
  const hybridCircle = await createCircle(owner, `Hybrid-${suffix}`, "hybrid", "approval");
  const privateCircle = await createCircle(owner, `Private-${suffix}`, "private", "invite");
  const inviteOnlyCircle = await createCircle(owner, `InviteOnly-${suffix}`, "public", "invite");

  check("an unverified registered user can create multiple Circles for free", () => {
    assert.equal(publicCircle.status, 201, JSON.stringify(publicCircle.data));
    assert.equal(hybridCircle.status, 201, JSON.stringify(hybridCircle.data));
    assert.equal(privateCircle.status, 201, JSON.stringify(privateCircle.data));
    assert.equal(inviteOnlyCircle.status, 201, JSON.stringify(inviteOnlyCircle.data));
  });
  check("created public, hybrid and private policies are persisted", () => {
    assert.equal(publicCircle.data.visibility, "public");
    assert.equal(hybridCircle.data.visibility, "hybrid");
    assert.equal(privateCircle.data.visibility, "private");
    assert.equal(privateCircle.data.join_policy, "invite");
  });

  const publicId = publicCircle.data.id;
  const hybridId = hybridCircle.data.id;
  const privateId = privateCircle.data.id;
  const inviteOnlyId = inviteOnlyCircle.data.id;
  const leaveMember = makeUser("circle_leaver");
  const leaveMemberJoin = await api(`/api/communities/${publicId}/join`, {
    method: "POST", body: { action: "join" },
  }, leaveMember.cookie);
  const leaveMemberResult = await api(`/api/communities/${publicId}/join`, {
    method: "POST", body: { action: "leave" },
  }, leaveMember.cookie);
  const leaveMemberDetail = await api(`/api/communities/${publicId}`, {}, leaveMember.cookie);
  const ownerLeaveResult = await api(`/api/communities/${publicId}/join`, {
    method: "POST", body: { action: "leave" },
  }, owner.cookie);
  check("members can leave a Circle and owners cannot leave without transferring ownership", () => {
    assert.equal(leaveMemberJoin.status, 200);
    assert.equal(leaveMemberJoin.data.joined, true);
    assert.equal(leaveMemberResult.status, 200);
    assert.equal(leaveMemberResult.data.joined, false);
    assert.equal(leaveMemberDetail.data.circle?.is_member, false);
    assert.equal(ownerLeaveResult.status, 409);
  });
  const createdPublicCircleDetail = await api(`/api/communities/${publicId}`, {}, owner.cookie);
  check("Circle profile photo and cover are accepted at creation and returned in the Circle profile", () => {
    assert.equal(createdPublicCircleDetail.status, 200);
    assert.equal(createdPublicCircleDetail.data.circle?.avatar_url, `/api/media/${newCircleAvatarId}`);
    assert.equal(createdPublicCircleDetail.data.circle?.cover_url, `/api/media/${newCircleCoverId}`);
  });
  const publicCirclePhotoRead = await api(`/api/media/${newCircleAvatarId}`);
  check("a public Circle photo is readable without signing in and not cached across visibility changes", () => {
    assert.equal(publicCirclePhotoRead.status, 200);
    assert.match(publicCirclePhotoRead.headers["cache-control"] || "", /private, no-store/);
  });
  const ownerCombinedDirectory = await api("/api/communities?scope=all", {}, owner.cookie);
  const outsiderCombinedDirectory = await api("/api/communities?scope=all", {}, outsider.cookie);
  check("the combined Circle directory includes the owner's private Circle but never exposes it to outsiders", () => {
    const ownerIds = new Set((ownerCombinedDirectory.data.communities || []).map((circle) => circle.id));
    const outsiderIds = new Set((outsiderCombinedDirectory.data.communities || []).map((circle) => circle.id));
    assert.equal(ownerCombinedDirectory.status, 200);
    assert.equal(outsiderCombinedDirectory.status, 200);
    assert.ok(ownerIds.has(publicId));
    assert.ok(ownerIds.has(hybridId));
    assert.ok(ownerIds.has(privateId));
    assert.ok(outsiderIds.has(publicId));
    assert.ok(outsiderIds.has(hybridId));
    assert.ok(!outsiderIds.has(privateId));
  });
  const suggestedPublicCircle = await api(`/api/communities?scope=suggested&q=Public-${suffix}`, {}, outsider.cookie);
  const suggestedHybridCircle = await api(`/api/communities?scope=suggested&q=Hybrid-${suffix}`, {}, outsider.cookie);
  const suggestedPrivateCircle = await api(`/api/communities?scope=suggested&q=Private-${suffix}`, {}, outsider.cookie);
  const suggestedInviteOnlyCircle = await api(`/api/communities?scope=suggested&q=InviteOnly-${suffix}`, {}, outsider.cookie);
  const anonymousSuggestedCircles = await api("/api/communities?scope=suggested");
  const ownedSuggestedCircle = await api(`/api/communities?scope=suggested&q=Public-${suffix}`, {}, owner.cookie);
  check("feed Circle suggestions include joinable public/hybrid Circles only for signed-in non-members", () => {
    assert.equal(suggestedPublicCircle.status, 200);
    assert.ok((suggestedPublicCircle.data.communities || []).some((circle) => circle.id === publicId));
    assert.ok((suggestedHybridCircle.data.communities || []).some((circle) => circle.id === hybridId), "approval Circles can be requested");
    assert.ok(!(suggestedPrivateCircle.data.communities || []).some((circle) => circle.id === privateId));
    assert.ok(!(suggestedInviteOnlyCircle.data.communities || []).some((circle) => circle.id === inviteOnlyId));
    assert.deepEqual(anonymousSuggestedCircles.data.communities, []);
    assert.ok(!(ownedSuggestedCircle.data.communities || []).some((circle) => circle.id === publicId));
  });

  const unreadReader = makeUser("circle_unread_reader");
  const unreadCircle = await createCircle(owner, `Unread-${suffix}`, "public", "open");
  const unreadCircleId = unreadCircle.data.id;
  const postFromBeforeJoining = await createPost(owner, `before-join-${suffix}`, unreadCircleId, "public");
  const joinUnreadCircle = await api(`/api/communities/${unreadCircleId}/join`, {
    method: "POST", body: { action: "join" },
  }, unreadReader.cookie);
  const unreadAfterJoining = await api("/api/communities/unread-count", {}, unreadReader.cookie);
  const unseenCirclePost = await createPost(owner, `unseen-after-join-${suffix}`, unreadCircleId, "public");
  const unreadAfterNewPost = await api("/api/communities/unread-count", {}, unreadReader.cookie);
  const markCirclePostSeen = await api("/api/feed/views", {
    method: "POST", body: { ids: [unseenCirclePost.data.id] },
  }, unreadReader.cookie);
  const unreadAfterViewing = await api("/api/communities/unread-count", {}, unreadReader.cookie);
  check("unread Circle posts count only after joining and clear when feed views are recorded", () => {
    assert.equal(joinUnreadCircle.status, 200);
    assert.equal(joinUnreadCircle.data.joined, true);
    assert.equal(postFromBeforeJoining.status, 201);
    assert.equal(unreadAfterJoining.data.unread_count, 0);
    assert.equal(unseenCirclePost.status, 201);
    assert.equal(unreadAfterNewPost.data.unread_count, 1);
    assert.equal(markCirclePostSeen.status, 200);
    assert.equal(unreadAfterViewing.data.unread_count, 0);
  });

  const joinPublicCircleAsMember = await api(`/api/communities/${publicId}/join`, {
    method: "POST", body: { action: "join" },
  }, invitee.cookie);
  const joinedCircleSuggestions = await api(`/api/communities?scope=suggested&q=Public-${suffix}`, {}, invitee.cookie);
  const memberPublicPost = await createPost(invitee, `member-cannot-publish-${suffix}`, publicId, "public");
  const promotePublicAdmin = await api(`/api/communities/${publicId}/members`, {
    method: "PATCH", body: { user_id: invitee.id, action: "role", role: "admin" },
  }, owner.cookie);
  const adminPublicPost = await createPost(invitee, `admin-cannot-publish-${suffix}`, publicId, "public");
  const publicPost = await createPost(owner, `circle-public-${suffix}`, publicId, "members");
  const hybridPublicPost = await createPost(owner, `hybrid-open-${suffix}`, hybridId, "public");
  const hybridMemberPost = await createPost(owner, `hybrid-members-${suffix}`, hybridId, "members");
  const privatePost = await createPost(owner, `private-only-${suffix}`, privateId, "public");
  const privateMediaId = attachMedia(privatePost.data.id, owner.id);
  const hybridPublicMediaId = attachMedia(hybridPublicPost.data.id, owner.id);
  attachStory(owner.id, privateMediaId, "close");
  const allAudienceStoryMediaId = createMediaAsset(owner.id, "story");
  attachStory(owner.id, allAudienceStoryMediaId, "all");
  const expiredStoryMediaId = createMediaAsset(owner.id, "story");
  attachStory(owner.id, expiredStoryMediaId, "all", Date.now() - 60_000);
  const storyFollower = makeUser("circle_story_follower");
  const closeFriend = makeUser("circle_story_close_friend");
  follow(storyFollower.id, owner.id);
  follow(closeFriend.id, owner.id);
  addCloseFriend(owner.id, closeFriend.id);

  check("only Circle owners can publish, and a public Circle ignores hybrid audience input", () => {
    assert.equal(joinPublicCircleAsMember.status, 200);
    assert.ok(!(joinedCircleSuggestions.data.communities || []).some((circle) => circle.id === publicId), "a member's joined Circle should disappear from recommendations");
    assert.equal(memberPublicPost.status, 403, JSON.stringify(memberPublicPost.data));
    assert.match(memberPublicPost.data.error || "", /Only the Circle owner/);
    assert.equal(promotePublicAdmin.status, 200);
    assert.equal(adminPublicPost.status, 403, JSON.stringify(adminPublicPost.data));
    assert.equal(publicPost.status, 201, JSON.stringify(publicPost.data));
    assert.equal(hybridPublicPost.status, 201, JSON.stringify(hybridPublicPost.data));
    assert.equal(hybridMemberPost.status, 201, JSON.stringify(hybridMemberPost.data));
    assert.equal(privatePost.status, 201, JSON.stringify(privatePost.data));
  });
  const ownerHomeFeed = await api("/api/feed?tab=foryou&limit=50", {}, owner.cookie);
  const ownerTrendingFeed = await api("/api/feed?tab=trending&limit=50", {}, owner.cookie);
  const outsiderHomeFeed = await api("/api/feed?tab=foryou&limit=50", {}, outsider.cookie);
  const ownerCircleFeed = await api(`/api/feed?tab=foryou&communityId=${publicId}&limit=50`, {}, owner.cookie);
  const outsiderPublicCircleFeed = await api(`/api/feed?tab=foryou&communityId=${publicId}&limit=50`, {}, outsider.cookie);
  const publicCirclePostDetail = await api(`/api/posts/${publicPost.data.id}`, {}, owner.cookie);
  const legacyCirclesFeed = await api("/api/feed?tab=circles&limit=50", {}, owner.cookie);
  check("Circle posts stay in their individual Circle feed, not combined Home feeds", () => {
    const circlePostIds = [publicPost.data.id, hybridPublicPost.data.id, hybridMemberPost.data.id, privatePost.data.id];
    const globalFeeds = [ownerHomeFeed, ownerTrendingFeed, outsiderHomeFeed, legacyCirclesFeed];
    assert.ok(globalFeeds.every((feed) => feed.status === 200));
    assert.ok(globalFeeds.every((feed) => !(feed.data.posts || []).some((post) => circlePostIds.includes(post.id))));
    assert.ok((ownerCircleFeed.data.posts || []).some((post) => post.id === publicPost.data.id));
    assert.ok((outsiderPublicCircleFeed.data.posts || []).some((post) => post.id === publicPost.data.id), "public Circle posts remain visible inside that Circle");
  });
  check("Circle posts carry the Circle profile name and photo, not only the member author", () => {
    const circlePost = (ownerCircleFeed.data.posts || []).find((post) => post.id === publicPost.data.id);
    assert.equal(circlePost?.community_name, createdPublicCircleDetail.data.circle?.name);
    assert.equal(circlePost?.community_avatar, `/api/media/${newCircleAvatarId}`);
    assert.equal(publicCirclePostDetail.status, 200);
    assert.equal(publicCirclePostDetail.data.post?.community_avatar, `/api/media/${newCircleAvatarId}`);
  });

  const noMemberPost = await createPost(outsider, `unauthorized-${suffix}`, privateId, "public");
  check("a non-member cannot publish to a private Circle", () => assert.equal(noMemberPost.status, 403));

  const privateDetail = await api(`/api/communities/${privateId}`, {}, outsider.cookie);
  const privateFeed = await api(`/api/feed?tab=foryou&communityId=${privateId}`, {}, outsider.cookie);
  check("private Circle profiles and feeds are hidden from non-members", () => {
    assert.equal(privateDetail.status, 404);
    assert.equal(privateFeed.status, 404);
  });
  const privateJoin = await api(`/api/communities/${privateId}/join`, { method: "POST", body: { action: "join" } }, outsider.cookie);
  check("private Circles require an accepted invitation", () => assert.equal(privateJoin.status, 403));

  const inviteResult = await api(`/api/communities/${privateId}/invites`, {
    method: "POST", body: { usernames: [member.username] },
  }, owner.cookie);
  const invitation = (await api("/api/notifications", {}, member.cookie)).data.notifications?.find(
    (row) => row.type === "circle_invite"
  );
  const memberCombinedWithInvite = await api("/api/communities?scope=all", {}, member.cookie);
  const privateInviteRow = (memberCombinedWithInvite.data.communities || []).find((circle) => circle.id === privateId);
  check("pending private Circle invitations appear in the combined directory without revealing posts", () => {
    assert.equal(memberCombinedWithInvite.status, 200);
    assert.ok(privateInviteRow);
    assert.equal(privateInviteRow.pending_invite, invitation?.entity_id);
    assert.equal(Number(privateInviteRow.post_count), 0);
    assert.equal(memberCombinedWithInvite.data.communities[0]?.id, privateId, "pending invitations should surface before public discovery");
  });
  check("Circle invitations create pending, answerable notifications", () => {
    assert.equal(inviteResult.status, 201);
    assert.ok(invitation, "missing Circle invite notification");
    assert.equal(invitation.request_status, "pending");
  });
  const acceptInvite = await api(`/api/requests/circle/${invitation?.entity_id}`, { method: "POST" }, member.cookie);
  const memberPrivateDetail = await api(`/api/communities/${privateId}`, {}, member.cookie);
  check("accepting an invitation joins the member once and opens the private profile", () => {
    assert.equal(acceptInvite.status, 200);
    assert.equal(acceptInvite.data.accepted, true);
    assert.equal(memberPrivateDetail.status, 200);
    assert.equal(memberPrivateDetail.data.circle.is_member, true);
  });
  const memberPrivateCircleFeed = await api(`/api/feed?tab=foryou&communityId=${privateId}&limit=50`, {}, member.cookie);
  const memberHomeFeed = await api("/api/feed?tab=foryou&limit=50", {}, member.cookie);
  check("a member sees private Circle posts only in that Circle's feed", () => {
    assert.ok((memberPrivateCircleFeed.data.posts || []).some((post) => post.id === privatePost.data.id));
    assert.ok(!(memberPrivateCircleFeed.data.posts || []).some((post) => post.id === hybridPublicPost.data.id));
    assert.ok(!(memberHomeFeed.data.posts || []).some((post) => post.id === privatePost.data.id));
  });
  const outsiderPrivatePost = await api(`/api/posts/${privatePost.data.id}`, {}, outsider.cookie);
  const memberPrivatePost = await api(`/api/posts/${privatePost.data.id}`, {}, member.cookie);
  check("private post access is enforced on direct post reads", () => {
    assert.equal(outsiderPrivatePost.status, 404);
    assert.equal(memberPrivatePost.status, 200);
  });
  const outsiderPrivateMedia = await api(`/api/media/${privateMediaId}`, {}, outsider.cookie);
  const storyFollowerPrivateMedia = await api(`/api/media/${privateMediaId}`, {}, storyFollower.cookie);
  const closeFriendPrivateMedia = await api(`/api/media/${privateMediaId}`, {}, closeFriend.cookie);
  const memberPrivateMedia = await api(`/api/media/${privateMediaId}`, {}, member.cookie);
  const outsiderPrivateMediaView = await api(`/api/media/${privateMediaId}/view`, {
    method: "POST", body: { post: privatePost.data.id },
  }, outsider.cookie);
  const storyFollowerMediaView = await api(`/api/media/${privateMediaId}/view`, { method: "POST", body: {} }, storyFollower.cookie);
  const closeFriendMediaView = await api(`/api/media/${privateMediaId}/view`, { method: "POST", body: {} }, closeFriend.cookie);
  const outsiderHybridMediaView = await api(`/api/media/${hybridPublicMediaId}/view`, {
    method: "POST", body: { post: hybridPublicPost.data.id },
  }, outsider.cookie);
  const publicHybridMedia = await api(`/api/media/${hybridPublicMediaId}`, {}, outsider.cookie);
  const followerAllStoryMedia = await api(`/api/media/${allAudienceStoryMediaId}`, {}, storyFollower.cookie);
  const outsiderAllStoryMedia = await api(`/api/media/${allAudienceStoryMediaId}`, {}, outsider.cookie);
  const followerAllStoryView = await api(`/api/media/${allAudienceStoryMediaId}/view`, { method: "POST", body: {} }, storyFollower.cookie);
  const outsiderAllStoryView = await api(`/api/media/${allAudienceStoryMediaId}/view`, { method: "POST", body: {} }, outsider.cookie);
  const expiredStoryMedia = await api(`/api/media/${expiredStoryMediaId}`, {}, closeFriend.cookie);
  const expiredStoryMediaView = await api(`/api/media/${expiredStoryMediaId}/view`, { method: "POST", body: {} }, closeFriend.cookie);
  check("Circle post media follows membership and never caches Circle-scoped bytes", () => {
    assert.equal(outsiderPrivateMedia.status, 404);
    assert.equal(storyFollowerPrivateMedia.status, 404, "following alone does not expose a close-friends story through the bytes route");
    assert.equal(closeFriendPrivateMedia.status, 200, "a close friend can read the independent story surface");
    assert.equal(memberPrivateMedia.status, 200);
    assert.match(closeFriendPrivateMedia.headers?.["cache-control"] || "", /private, no-store/);
    assert.equal(outsiderPrivateMediaView.status, 404, "view counting follows the same private Circle permission as the bytes");
    assert.equal(storyFollowerMediaView.status, 404, "a follower cannot count a close-friends story view");
    assert.equal(closeFriendMediaView.status, 200, "an eligible close friend can count the story view");
    assert.equal(outsiderHybridMediaView.status, 200, "an outsider can count only the public hybrid post they can read");
    assert.match(memberPrivateMedia.headers?.["cache-control"] || "", /private, no-store/);
    assert.equal(publicHybridMedia.status, 200);
    assert.match(publicHybridMedia.headers?.["cache-control"] || "", /private, no-store/);
  });
  check("direct story bytes and view counts honor follower audiences and expiry", () => {
    assert.equal(followerAllStoryMedia.status, 200, "a follower can read an unexpired all-audience story");
    assert.equal(outsiderAllStoryMedia.status, 404, "an all-audience story is still limited to followers");
    assert.match(followerAllStoryMedia.headers?.["cache-control"] || "", /private, no-store/);
    assert.equal(followerAllStoryView.status, 200, "the eligible follower can count the story view");
    assert.equal(outsiderAllStoryView.status, 404, "a non-follower cannot count the story view");
    assert.equal(expiredStoryMedia.status, 404, "an expired story cannot grant media bytes even to a close friend");
    assert.equal(expiredStoryMediaView.status, 404, "an expired story cannot grant media-view eligibility");
  });
  const testCampaignId = createTestCampaign();
  const outsiderPrivateAd = await api(`/api/ads/serve?format=image_banner&postId=${privatePost.data.id}`, {}, outsider.cookie);
  const memberPrivateAd = await api(`/api/ads/serve?format=image_banner&postId=${privatePost.data.id}`, {}, member.cookie);
  const outsiderPublicHybridAd = await api(`/api/ads/serve?format=image_banner&postId=${hybridPublicPost.data.id}`, {}, outsider.cookie);
  check("ad serving follows Circle membership and still serves on a public hybrid post", () => {
    assert.equal(outsiderPrivateAd.data.ad, null);
    assert.ok(memberPrivateAd.data.ad, "a Circle member can see an eligible ad in their private post context");
    assert.equal(memberPrivateAd.data.ad.campaignId, testCampaignId);
    assert.ok(outsiderPublicHybridAd.data.ad, "a non-member can see an eligible ad in a public hybrid post");
  });

  const outsiderProfileMedia = await api(`/api/users/${encodeURIComponent(owner.username)}/media`, {}, outsider.cookie);
  const memberProfileMedia = await api(`/api/users/${encodeURIComponent(owner.username)}/media`, {}, member.cookie);
  const outsiderHybridCircleMedia = await api(`/api/communities/${hybridId}/media`, {}, outsider.cookie);
  const memberHybridCircleMedia = await api(`/api/communities/${hybridId}/media`, {}, member.cookie);
  const outsiderPrivateCircleMedia = await api(`/api/communities/${privateId}/media`, {}, outsider.cookie);
  const memberPrivateCircleMedia = await api(`/api/communities/${privateId}/media`, {}, member.cookie);
  // Owner directive (2027-01-02): Circle media lives in the Circle, never
  // on the author's personal profile — for visitors AND members alike.
  // The visibility inheritance (private refused, hybrid public readable,
  // member-only posts member-only) now applies at the Circle media
  // endpoint instead of the profile gallery.
  check("Circle media leaves the personal profile; visibility follows membership at the Circle gallery", () => {
    const outsiderMediaIds = new Set((outsiderProfileMedia.data.items || []).map((item) => item.id));
    const memberMediaIds = new Set((memberProfileMedia.data.items || []).map((item) => item.id));
    assert.ok(!outsiderMediaIds.has(privateMediaId) && !outsiderMediaIds.has(hybridPublicMediaId), "a non-member's profile gallery must not list any Circle media");
    assert.ok(!memberMediaIds.has(privateMediaId) && !memberMediaIds.has(hybridPublicMediaId), "even a Circle member's profile view carries no Circle media");
    const outsiderHybridIds = new Set((outsiderHybridCircleMedia.data.items || []).map((item) => item.id));
    const memberHybridIds = new Set((memberHybridCircleMedia.data.items || []).map((item) => item.id));
    assert.ok(outsiderHybridIds.has(hybridPublicMediaId), "a public hybrid post's media is readable by outsiders in the Circle gallery");
    assert.ok(memberHybridIds.has(hybridPublicMediaId), "members see the public hybrid media too");
    assert.equal(outsiderPrivateCircleMedia.status, 403, "a private Circle's gallery refuses non-members");
    const memberPrivateIds = new Set((memberPrivateCircleMedia.data.items || []).map((item) => item.id));
    assert.ok(memberPrivateIds.has(privateMediaId), "a member sees the private Circle's media in its gallery");
  });

  const outsiderSearch = await api(`/api/search?q=private-only-${suffix}`, {}, outsider.cookie);
  const memberSearch = await api(`/api/search?q=private-only-${suffix}`, {}, member.cookie);
  check("private Circle posts do not leak through search", () => {
    assert.equal(outsiderSearch.status, 200);
    assert.ok(!(outsiderSearch.data.posts || []).some((post) => post.id === privatePost.data.id));
    assert.ok((memberSearch.data.posts || []).some((post) => post.id === privatePost.data.id));
  });
  const privateCommentDenied = await api(`/api/posts/${privatePost.data.id}/comments`, {
    method: "POST", body: { content: "should not be visible" },
  }, outsider.cookie);
  const privateCommentAllowed = await api(`/api/posts/${privatePost.data.id}/comments`, {
    method: "POST", body: { content: `a member reply ${suffix}` },
  }, member.cookie);
  const privateCommentId = privateCommentAllowed.data.comment?.id;
  if (privateCommentId) created.comments.push(privateCommentId);
  check("Circle discussion reads and writes require post visibility", () => {
    assert.equal(privateCommentDenied.status, 404);
    assert.equal(privateCommentAllowed.status, 201);
  });
  const privateReportDenied = await api("/api/reports", {
    method: "POST", body: { target_type: "post", target_id: privatePost.data.id, reason: "cannot report invisible content" },
  }, outsider.cookie);
  check("reporting cannot be used to probe hidden Circle posts", () => assert.equal(privateReportDenied.status, 404));

  console.log("Hybrid Circle audience and approval flow");
  const hybridFeed = await api(`/api/feed?tab=foryou&communityId=${hybridId}&limit=50`, {}, outsider.cookie);
  const hybridIds = new Set((hybridFeed.data.posts || []).map((post) => post.id));
  const openShare = await api(`/post/${hybridPublicPost.data.id}`);
  const memberShare = await api(`/post/${hybridMemberPost.data.id}`);
  check("non-members see only explicitly public hybrid posts", () => {
    assert.equal(hybridFeed.status, 200);
    assert.ok(hybridIds.has(hybridPublicPost.data.id));
    assert.ok(!hybridIds.has(hybridMemberPost.data.id));
  });
  check("the anonymous share page renders public hybrid posts, never member-only posts", () => {
    assert.equal(openShare.status, 200);
    assert.equal(memberShare.status, 404);
  });
  const hybridMemberDirect = await api(`/api/posts/${hybridMemberPost.data.id}`, {}, outsider.cookie);
  const hybridPublicDirect = await api(`/api/posts/${hybridPublicPost.data.id}`, {}, outsider.cookie);
  check("direct API reads match hybrid post visibility", () => {
    assert.equal(hybridPublicDirect.status, 200);
    assert.equal(hybridMemberDirect.status, 404);
  });
  const joinRequest = await api(`/api/communities/${hybridId}/join`, { method: "POST", body: { action: "join" } }, outsider.cookie);
  const pendingCircleSuggestions = await api(`/api/communities?scope=suggested&q=Hybrid-${suffix}`, {}, outsider.cookie);
  check("approval Circles stay pending after requesting and leave the recommendation rail", () => {
    assert.equal(joinRequest.status, 202);
    assert.equal(joinRequest.data.requested, true);
    assert.ok(!(pendingCircleSuggestions.data.communities || []).some((circle) => circle.id === hybridId));
  });
  const requestNotification = (await api("/api/notifications", {}, owner.cookie)).data.notifications?.find(
    (row) => row.type === "circle_join_request" && row.entity_id === joinRequest.data.request_id
  );
  const requestDetails = await api(`/api/requests/circle/${joinRequest.data.request_id}`, {}, owner.cookie);
  const requestDetailsDenied = await api(`/api/requests/circle/${joinRequest.data.request_id}`, {}, outsider.cookie);
  check("Circle join-request deep links resolve only for a Circle manager", () => {
    assert.equal(requestDetails.status, 200);
    assert.equal(requestDetails.data.request?.community_id, hybridId);
    assert.equal(requestDetails.data.request?.id, joinRequest.data.request_id);
    assert.equal(requestDetailsDenied.status, 403);
  });
  check("Circle join requests notify owners with a pending state", () => {
    assert.ok(requestNotification);
    assert.equal(requestNotification.request_status, "pending");
  });
  const approve = await api(`/api/requests/circle/${joinRequest.data.request_id}`, { method: "POST" }, owner.cookie);
  const nowMemberPost = await api(`/api/posts/${hybridMemberPost.data.id}`, {}, outsider.cookie);
  const joinedMemberPublishAttempt = await createPost(outsider, `joined-member-cannot-publish-${suffix}`, hybridId, "members");
  check("owner approval unlocks member posts but does not grant Circle publishing permission", () => {
    assert.equal(approve.status, 200);
    assert.equal(approve.data.accepted, true);
    assert.equal(nowMemberPost.status, 200);
    assert.equal(joinedMemberPublishAttempt.status, 403);
  });
  const decidedNotifications = await api("/api/notifications", {}, owner.cookie);
  const decidedRequest = decidedNotifications.data.notifications?.find((row) => row.id === requestNotification.id);
  check("answering a Circle request settles its notification", () => assert.equal(decidedRequest?.request_status, "answered"));

  console.log("Circle roles, reporting and non-destructive archive");
  const promote = await api(`/api/communities/${hybridId}/members`, {
    method: "PATCH", body: { user_id: outsider.id, action: "role", role: "moderator" },
  }, owner.cookie);
  const outsiderDetail = await api(`/api/communities/${hybridId}`, {}, outsider.cookie);
  const moderatorPublishAttempt = await createPost(outsider, `moderator-cannot-publish-${suffix}`, hybridId, "members");
  check("owners can grant a moderator role and the member sees it", () => {
    assert.equal(promote.status, 200);
    assert.equal(outsiderDetail.data.circle.member_role, "moderator");
  });
  check("Circle moderators cannot publish posts", () => assert.equal(moderatorPublishAttempt.status, 403));
  const forbiddenSettings = await api(`/api/communities/${hybridId}`, {
    method: "PATCH", body: { visibility: "private" },
  }, outsider.cookie);
  check("a moderator cannot change owner-only Circle visibility", () => assert.equal(forbiddenSettings.status, 403));
  const ownerCircleAvatarId = createMediaAsset(owner.id, "avatar");
  const ownerCircleCoverId = createMediaAsset(owner.id, "cover");
  const ownerCircleEdit = await api(`/api/communities/${hybridId}`, {
    method: "PATCH",
    body: {
      name: `Edited-${suffix}`,
      description: "Owner-updated description",
      category: "Community",
      rules: "Be welcoming.",
      avatar_url: `/api/media/${ownerCircleAvatarId}`,
      cover_url: `/api/media/${ownerCircleCoverId}`,
    },
  }, owner.cookie);
  const editedCircleDetail = await api(`/api/communities/${hybridId}`, {}, owner.cookie);
  check("Circle owners can edit details and set a profile photo and cover", () => {
    assert.equal(ownerCircleEdit.status, 200, JSON.stringify(ownerCircleEdit.data));
    assert.equal(editedCircleDetail.data.circle?.name, `Edited-${suffix}`);
    assert.equal(editedCircleDetail.data.circle?.description, "Owner-updated description");
    assert.equal(editedCircleDetail.data.circle?.category, "Community");
    assert.equal(editedCircleDetail.data.circle?.rules, "Be welcoming.");
    assert.equal(editedCircleDetail.data.circle?.avatar_url, `/api/media/${ownerCircleAvatarId}`);
    assert.equal(editedCircleDetail.data.circle?.cover_url, `/api/media/${ownerCircleCoverId}`);
  });
  const invalidCirclePhoto = await api(`/api/communities/${hybridId}`, {
    method: "PATCH", body: { avatar_url: "https://example.test/not-an-upload.jpg" },
  }, owner.cookie);
  check("Circle photos must be app uploads rather than arbitrary external URLs", () => assert.equal(invalidCirclePhoto.status, 400));
  const moderatorCirclePhoto = await api(`/api/communities/${hybridId}`, {
    method: "PATCH", body: { avatar_url: `/api/media/${ownerCircleAvatarId}` },
  }, outsider.cookie);
  check("Circle moderators cannot edit owner/admin-only Circle profile details", () => assert.equal(moderatorCirclePhoto.status, 403));
  const privateCircleAvatarId = createMediaAsset(owner.id, "avatar");
  const privateCirclePhotoEdit = await api(`/api/communities/${privateId}`, {
    method: "PATCH", body: { avatar_url: `/api/media/${privateCircleAvatarId}` },
  }, owner.cookie);
  const privateCirclePhotoOwnerRead = await api(`/api/media/${privateCircleAvatarId}`, {}, owner.cookie);
  const privateCirclePhotoOutsiderRead = await api(`/api/media/${privateCircleAvatarId}`, {}, outsider.cookie);
  check("private Circle photos stay member-only while the owner can see them", () => {
    assert.equal(privateCirclePhotoEdit.status, 200);
    assert.equal(privateCirclePhotoOwnerRead.status, 200);
    assert.equal(privateCirclePhotoOutsiderRead.status, 404);
  });

  const circleReport = await api("/api/reports", {
    method: "POST", body: { target_type: "community", target_id: hybridId, reason: `test report ${suffix}` },
  }, outsider.cookie);
  check("members can report a Circle", () => assert.equal(circleReport.status, 201));
  const moderationQueue = await api(`/api/communities/${hybridId}/moderation`, {}, outsider.cookie);
  check("Circle moderation queues are server-authorized", () => assert.equal(moderationQueue.status, 200));
  const reportQueue = await api(`/api/communities/${hybridId}/moderation`, {}, owner.cookie);
  check("owners can review the reported Circle", () => {
    assert.equal(reportQueue.status, 200);
    assert.ok(reportQueue.data.reports?.some((report) => report.id === circleReport.data.id));
  });

  const hiddenCommentReport = await api("/api/reports", {
    method: "POST", body: { target_type: "comment", target_id: privateCommentId, reason: `hide comment ${suffix}` },
  }, member.cookie);
  const hideComment = await api(`/api/communities/${privateId}/moderation`, {
    method: "POST", body: { report_id: hiddenCommentReport.data.id, action: "remove" },
  }, owner.cookie);
  const hiddenCommentThread = await api(`/api/posts/${privatePost.data.id}/comments`, {}, member.cookie);
  const hiddenCommentEdit = await api(`/api/comments/${privateCommentId}`, {
    method: "PATCH", body: { content: "attempted hidden edit" },
  }, member.cookie);
  const hiddenCommentFeed = await api(`/api/feed?communityId=${privateId}&limit=50`, {}, owner.cookie);
  const privateFeedPostAfterHide = (hiddenCommentFeed.data.posts || []).find((post) => post.id === privatePost.data.id);
  const privateModeration = await api(`/api/communities/${privateId}/moderation`, {}, owner.cookie);
  const hiddenCommentRow = db();
  const hiddenCommentStillStored = hiddenCommentRow.prepare("SELECT circle_hidden_at FROM comments WHERE id = ?").get(privateCommentId);
  hiddenCommentRow.close();
  check("Circle moderation soft-hides comments from threads, edits, counts and feed previews without deleting them", () => {
    assert.equal(hiddenCommentReport.status, 201);
    assert.equal(hideComment.status, 200);
    assert.equal(hiddenCommentThread.status, 200);
    assert.ok(!(hiddenCommentThread.data.comments || []).some((comment) => comment.id === privateCommentId));
    assert.equal(hiddenCommentEdit.status, 404);
    assert.equal(Number(privateFeedPostAfterHide?.comment_count), 0);
    assert.equal(privateFeedPostAfterHide?.latest_comment, null);
    assert.ok(Number(hiddenCommentStillStored?.circle_hidden_at) > 0);
    assert.ok(privateModeration.data.hidden_content?.some((item) => item.target_id === privateCommentId));
  });
  const restoreComment = await api(`/api/communities/${privateId}/moderation`, {
    method: "POST", body: { action: "restore", target_type: "comment", target_id: privateCommentId },
  }, owner.cookie);
  const restoredCommentThread = await api(`/api/posts/${privatePost.data.id}/comments`, {}, member.cookie);
  const restoredCommentFeed = await api(`/api/feed?communityId=${privateId}&limit=50`, {}, owner.cookie);
  const privateFeedPostAfterRestore = (restoredCommentFeed.data.posts || []).find((post) => post.id === privatePost.data.id);
  check("Circle moderators can restore a soft-hidden comment without recreating it", () => {
    assert.equal(restoreComment.status, 200);
    assert.equal(restoreComment.data.restored, true);
    assert.ok((restoredCommentThread.data.comments || []).some((comment) => comment.id === privateCommentId));
    assert.equal(Number(privateFeedPostAfterRestore?.comment_count), 1);
  });

  const hiddenPostReport = await api("/api/reports", {
    method: "POST", body: { target_type: "post", target_id: hybridPublicPost.data.id, reason: `hide post ${suffix}` },
  }, outsider.cookie);
  const hidePost = await api(`/api/communities/${hybridId}/moderation`, {
    method: "POST", body: { report_id: hiddenPostReport.data.id, action: "remove" },
  }, owner.cookie);
  const hiddenPostDirect = await api(`/api/posts/${hybridPublicPost.data.id}`, {}, owner.cookie);
  const hiddenPostShare = await api(`/post/${hybridPublicPost.data.id}`);
  const hiddenPostSearch = await api(`/api/search?q=hybrid-open-${suffix}`, {}, outsider.cookie);
  const hiddenPostFeed = await api(`/api/feed?communityId=${hybridId}&limit=50`, {}, owner.cookie);
  const hiddenPostMedia = await api(`/api/media/${hybridPublicMediaId}`, {}, outsider.cookie);
  const hiddenPostMediaView = await api(`/api/media/${hybridPublicMediaId}/view`, {
    method: "POST", body: { post: hybridPublicPost.data.id },
  }, outsider.cookie);
  const hiddenPostProfileMedia = await api(`/api/users/${encodeURIComponent(owner.username)}/media`, {}, outsider.cookie);
  const hiddenPostAd = await api(`/api/ads/serve?format=image_banner&postId=${hybridPublicPost.data.id}`, {}, outsider.cookie);
  const hiddenPostCircle = await api(`/api/communities/${hybridId}`, {}, owner.cookie);
  const hiddenPostModeration = await api(`/api/communities/${hybridId}/moderation`, {}, owner.cookie);
  check("Circle soft-hidden posts disappear from APIs, feeds, shares, search, counts and direct media but remain reviewable", () => {
    assert.equal(hiddenPostReport.status, 201);
    assert.equal(hidePost.status, 200);
    assert.equal(hiddenPostDirect.status, 404);
    assert.equal(hiddenPostShare.status, 404);
    assert.ok(!(hiddenPostSearch.data.posts || []).some((post) => post.id === hybridPublicPost.data.id));
    assert.ok(!(hiddenPostFeed.data.posts || []).some((post) => post.id === hybridPublicPost.data.id));
    assert.equal(hiddenPostMedia.status, 404);
    assert.equal(hiddenPostMediaView.status, 404, "moderated-away media cannot accrue a play count");
    assert.ok(!(hiddenPostProfileMedia.data.items || []).some((item) => item.id === hybridPublicMediaId));
    assert.equal(hiddenPostAd.data.ad, null, "a soft-hidden post must not be an ad placement or targeting context");
    assert.equal(Number(hiddenPostCircle.data.circle.post_count), 1);
    assert.ok(hiddenPostModeration.data.hidden_content?.some((item) => item.target_id === hybridPublicPost.data.id));
  });
  const restorePost = await api(`/api/communities/${hybridId}/moderation`, {
    method: "POST", body: { action: "restore", target_type: "post", target_id: hybridPublicPost.data.id },
  }, owner.cookie);
  const restoredPostDirect = await api(`/api/posts/${hybridPublicPost.data.id}`, {}, owner.cookie);
  const restoredPostMedia = await api(`/api/media/${hybridPublicMediaId}`, {}, outsider.cookie);
  check("Circle moderators can restore a soft-hidden post and its media without losing the row", () => {
    assert.equal(restorePost.status, 200);
    assert.equal(restorePost.data.restored, true);
    assert.equal(restoredPostDirect.status, 200);
    assert.equal(restoredPostMedia.status, 200);
    assert.equal(dbCountPosts(hybridId), 2);
  });

  const archiveByModerator = await api(`/api/communities/${hybridId}`, {
    method: "PATCH", body: { action: "archive" },
  }, outsider.cookie);
  const archiveByOwner = await api(`/api/communities/${hybridId}`, {
    method: "PATCH", body: { action: "archive" },
  }, owner.cookie);
  const archivedFeed = await api(`/api/feed?tab=foryou&communityId=${hybridId}`, {}, owner.cookie);
  const archivedProfileMedia = await api(`/api/users/${encodeURIComponent(owner.username)}/media`, {}, outsider.cookie);
  const archivedCombinedDirectory = await api(`/api/communities?scope=all&q=Hybrid-${suffix}`, {}, owner.cookie);
  const archivedDiscoverDirectory = await api(`/api/communities?scope=discover&q=Hybrid-${suffix}`, {}, owner.cookie);
  const preserved = db();
  const preservedCount = preserved.prepare("SELECT COUNT(*) as c FROM posts WHERE community_id = ?").get(hybridId)?.c;
  preserved.close();
  check("archived Circles stay in the combined directory for their owner but leave public discovery", () => {
    assert.equal(archiveByModerator.status, 403);
    assert.equal(archiveByOwner.status, 200);
    assert.equal(archivedFeed.status, 404);
    assert.ok(!(archivedProfileMedia.data.items || []).some((item) => item.id === hybridPublicMediaId));
    assert.ok((archivedCombinedDirectory.data.communities || []).some((circle) => circle.id === hybridId));
    assert.ok(!(archivedDiscoverDirectory.data.communities || []).some((circle) => circle.id === hybridId));
    assert.equal(Number(preservedCount), 2);
  });
  const restore = await api(`/api/communities/${hybridId}`, {
    method: "PATCH", body: { action: "restore" },
  }, owner.cookie);
  check("the owner can restore an archived Circle without losing posts", () => {
    assert.equal(restore.status, 200);
    assert.equal(dbCountPosts(hybridId), 2);
  });
} finally {
  cleanup();
}

function dbCountPosts(circleId) {
  const d = db();
  try { return Number(d.prepare("SELECT COUNT(*) as c FROM posts WHERE community_id = ?").get(circleId)?.c || 0); }
  finally { d.close(); }
}

const appSource = readFileSync(new URL("../src/components/ElskuApp.tsx", import.meta.url), "utf8");
const hubSource = readFileSync(new URL("../src/components/CirclesHub.tsx", import.meta.url), "utf8");
const feedSuggestionsSource = readFileSync(new URL("../src/components/FeedSuggestions.tsx", import.meta.url), "utf8");
const offlineSource = readFileSync(new URL("../src/lib/offlinePosts.ts", import.meta.url), "utf8");
const feedSource = readFileSync(new URL("../src/app/api/feed/route.ts", import.meta.url), "utf8");
const postApiSource = readFileSync(new URL("../src/app/api/posts/route.ts", import.meta.url), "utf8");
check("the Circles Home tab opens the directory in place and keeps posts scoped to one Circle", () => {
  assert.ok(appSource.includes('import { CirclesHub } from "./CirclesHub"'));
  assert.ok(appSource.includes('view === "communities" && ('));
  assert.ok(appSource.includes("<CirclesHub"));
  assert.ok(appSource.includes('{ id: "foryou", label: "For You" }'));
  assert.ok(appSource.includes('{ id: "circles", label: "Circles" }'));
  assert.ok(appSource.includes('{ id: "trending", label: "Trending" }'));
  assert.ok(appSource.includes('const [homeTab, setHomeTab] = useState<"foryou" | "circles" | "trending">("foryou")'));
  assert.ok(appSource.includes('const [feedTab, setFeedTab] = useState<"foryou" | "following" | "trending">("foryou")'));
  assert.ok(appSource.includes('view === "home" && homeTab === "circles" ? ('));
  assert.ok(appSource.includes('<div id="home-panel-circles" role="tabpanel"'));
  assert.ok(appSource.includes('view === "circle-feed" && ('));
  assert.ok(appSource.includes('data-circle-feed-header'));
  assert.ok(appSource.includes('aria-selected={active}'));
  assert.ok(feedSource.includes('if (tab === "circles" && !communityId)'));
  assert.ok(feedSource.includes('p.community_id IS NULL'));
  const tabBlockStart = appSource.indexOf("Home tabs stay in Home;");
  const panelStart = appSource.indexOf('<div id="home-panel-circles"', tabBlockStart);
  assert.ok(tabBlockStart >= 0 && panelStart > tabBlockStart, "the Circles tab should show the directory panel in Home");
  const homeTabBlock = appSource.slice(tabBlockStart, panelStart);
  assert.ok(homeTabBlock.includes('setHomeTab("circles")'));
  assert.ok(!homeTabBlock.includes('setView("communities")'), "the Circles tab must not navigate to a separate directory page");
});
check("the For You feed separates People and Circle recommendation rails across the post stream", () => {
  assert.ok(appSource.includes('import FeedSuggestions, { preloadFeedSuggestions } from "./FeedSuggestions"'));
  assert.match(appSource, /view === "home" && homeTab === "foryou" && feedTab === "foryou" && !activeHashtag && me/);
  const suggestionPreloadIndex = appSource.indexOf("void preloadFeedSuggestions(viewerId);");
  const feedRequestIndex = appSource.indexOf('fetchWithTimeout(`/api/feed?${params.toString()}`');
  assert.ok(suggestionPreloadIndex >= 0 && suggestionPreloadIndex < feedRequestIndex, "start recommendation requests alongside the feed request");
  assert.ok(appSource.includes("data-feed-recommendations-slot"));
  assert.match(appSource, /posts\.map\(\(post, index\) =>/);
  assert.ok(appSource.includes('section="people"'));
  assert.ok(appSource.includes('section="circles"'));
  assert.ok(appSource.includes("{index === 0 ? feedPeopleRecommendations : null}"));
  assert.ok(appSource.includes("{index === 3 ? feedCircleRecommendations : null}"), "place Circles after four feed posts, separate from People");
  assert.ok(appSource.includes("posts.length <= 3 ? ("), "short feeds should keep Circles below pagination rather than beside People");
  assert.ok(feedSuggestionsSource.includes('fetchWithTimeout("/api/discover"'));
  assert.ok(feedSuggestionsSource.includes('fetchWithTimeout("/api/communities?scope=suggested"'));
  assert.ok(feedSuggestionsSource.includes("data-people-suggestions"));
  assert.ok(feedSuggestionsSource.includes("People you may know"));
  assert.ok(feedSuggestionsSource.includes("return rotateSuggestedPeople(viewerId, people)"), "rotate the ranked people list between fresh suggestion loads");
  const peopleSuggestionBlock = feedSuggestionsSource.slice(
    feedSuggestionsSource.indexOf("<section data-people-suggestions"),
    feedSuggestionsSource.indexOf('{section === "circles" ? (')
  );
  assert.doesNotMatch(peopleSuggestionBlock, /Remove suggestion|dismissPerson/, "people suggestion cards should not show a Remove button");
  assert.doesNotMatch(peopleSuggestionBlock, /<header|Discover people|People connected through shared follows and interests|See all people/, "the People rail should omit its space-consuming heading, description, and footer");
  assert.ok(!peopleSuggestionBlock.includes("showScrollHint={false}"), "the People rail shows its scroll hint like Circles (owner, 2027-01-01)");
  assert.ok(feedSuggestionsSource.includes("data-circle-suggestions"));
  const circleSuggestionStart = feedSuggestionsSource.indexOf("<section data-circle-suggestions");
  const circleSuggestionEnd = feedSuggestionsSource.indexOf("</section>", circleSuggestionStart);
  const circleSuggestionBlock = feedSuggestionsSource.slice(circleSuggestionStart, circleSuggestionEnd);
  assert.doesNotMatch(circleSuggestionBlock, /<header|Find your community|Explore communities where you can share interests and meet new people|See all Circles/, "the Circle rail should omit its space-consuming heading, description, and footer");
  assert.doesNotMatch(circleSuggestionBlock, /Remove suggestion|Open to join|Approval to join/, "Circle cards should not show Remove or join-policy badges");
  assert.ok(circleSuggestionBlock.includes('onClick={() => void joinCircle(circle)}'), "Circle cards should retain their Join/Request to join action");
  assert.ok(feedSuggestionsSource.includes('section === "people" && (visiblePeople.length > 0 || !suggestionsLoaded || peopleLoadState !== "ready")'), "the people rail stays mounted while loading or in its error state");
  assert.ok(feedSuggestionsSource.includes('section === "circles" ? ('));
  assert.ok(feedSuggestionsSource.includes("Circles to explore"));
  assert.ok(feedSuggestionsSource.includes('SuggestionRailSkeleton label="people" kind="person"'), "reserve the People rail before suggestions resolve");
  assert.ok(feedSuggestionsSource.includes('SuggestionRailSkeleton label="Circle" kind="circle"'), "reserve the Circle rail before suggestions resolve");
  assert.ok(feedSuggestionsSource.includes('role="status" aria-live="polite"'));
  assert.ok(feedSuggestionsSource.includes("No new Circles to recommend just yet"), "Circle discovery should remain visible when no joinable suggestions exist");
  assert.ok(feedSuggestionsSource.includes("Circle suggestions aren’t available right now"), "Circle discovery should explain load failures instead of disappearing");
  assert.ok(feedSuggestionsSource.includes('aria-roledescription="carousel"'), "suggestion rails should expose carousel semantics");
  assert.match(feedSuggestionsSource, /overflow-x-auto overflow-y-hidden/, "recommendation carousels must not create a second vertical scroll area");
  assert.ok(feedSuggestionsSource.includes('aria-label="People you may know"'));
  assert.ok(feedSuggestionsSource.includes('aria-label="Circles to explore"'));
  assert.ok(feedSuggestionsSource.includes('ariaLabel="People you may know"'));
  assert.ok(feedSuggestionsSource.includes('ariaLabel="Circles to explore"'));
  assert.ok(feedSuggestionsSource.includes('dir="auto"'), "dynamic text should support international scripts");
  assert.ok(feedSuggestionsSource.includes("Scroll to explore"));
  assert.ok(feedSuggestionsSource.includes("/api/users/${encodeURIComponent(person.username)}/follow"));
  assert.ok(feedSuggestionsSource.includes("/api/communities/${encodeURIComponent(circle.id)}/join"));
  assert.ok(feedSuggestionsSource.includes("if (data.requested)"));
  assert.ok(feedSuggestionsSource.includes("if (data.joined)"));
  assert.ok(feedSuggestionsSource.includes("onOpenCircleFeed({"));
});
check("the Circles tab badges unread joined-Circle posts and refreshes after feed views", () => {
  assert.ok(appSource.includes("data-circle-unread-badge"));
  assert.ok(appSource.includes("unreadCirclePostCount > 0"));
  assert.ok(appSource.includes('fetchWithTimeout("/api/communities/unread-count"'));
  assert.ok(appSource.includes("if (hasCirclePosts) void refreshCircleUnreadCount()"));
  assert.ok(appSource.includes("setInterval(refresh, 60_000)"));
  const unreadRoute = readFileSync(new URL("../src/app/api/communities/unread-count/route.ts", import.meta.url), "utf8");
  assert.ok(unreadRoute.includes("JOIN community_members cm"));
  assert.ok(unreadRoute.includes("FROM post_views pv"));
  assert.ok(unreadRoute.includes("p.created_at >= CASE"));
});
check("Circle cards open the dedicated Circle feed page on tap without the old action row", () => {
  const openCircle = appSource.slice(appSource.indexOf("const openCircleFeed"), appSource.indexOf("const composeInCircle"));
  assert.match(openCircle, /setActiveCommunityId\(circle\.id\)/);
  assert.match(openCircle, /setActiveCircle\(circle\)/);
  assert.match(openCircle, /setView\("circle-feed"\)/);
  assert.match(openCircle, /captureCircleDirectoryScroll\(circle\.id\)/);
  assert.doesNotMatch(openCircle, /setView\("home"\)/);
  assert.ok(appSource.includes('view === "circle-feed" || view === "shorts"'));
  assert.ok(appSource.includes('data-circle-feed-header'));
  assert.ok(appSource.includes('const alreadyOnFeed = view === "home" || view === "circle-feed"'));
  const goBackStart = appSource.indexOf("const goBack = useCallback");
  const backFromCircle = appSource.slice(goBackStart, appSource.indexOf("// ── Appearance", goBackStart));
  assert.ok(backFromCircle.includes("setActiveCommunityId(null)"), "backing out of the Circle feed returns to an unscoped directory/home");
  assert.ok(backFromCircle.includes("setActiveCircle(null)"));
  assert.ok(backFromCircle.includes("circleDirectoryRestorePendingRef.current"));
  assert.ok(appSource.includes("circleDirectoryScrollYRef.current = window.scrollY"));
  assert.ok(appSource.includes("circleDirectoryTargetIdRef.current = `circle-card-${circleId}`"));
  assert.ok(appSource.includes("targetCard.scrollIntoView({ block: \"center\" })"));
  assert.ok(appSource.includes("window.scrollTo(0, savedY)"));
  assert.ok(appSource.includes("onDirectoryReady={restoreCircleDirectoryScroll}"));
  assert.ok(hubSource.includes("id={`circle-card-${circle.id}`}"));
  assert.ok(hubSource.includes("onDirectoryReady?.()"));
  assert.ok(hubSource.includes("onClick={() => openCircleFromCard(circle)}"));
  const cardTap = hubSource.slice(hubSource.indexOf("const openCircleFromCard"), hubSource.indexOf("const openCreate"));
  assert.ok(cardTap.includes('circle.visibility !== "private"'), "a readable Circle's card opens its feed without joining first (2027-01-01)");
  assert.ok(cardTap.includes("onOpenFeed(circle)"), "the card still lands readers on the feed");
  assert.ok(hubSource.includes("onOpenFeed(circle)"));
  assert.ok(hubSource.includes("const openCircleProfile = (circle: Circle) =>"));
  assert.ok(hubSource.includes("aria-label={`Manage ${circle.name}`}"));
  assert.ok(!hubSource.includes(">Open feed</button>"));
  assert.ok(!hubSource.includes(">Circle profile</button>"));
  assert.ok(!hubSource.includes(">View Circle</button>"));
  assert.ok(!hubSource.includes(">Review invitation</button>"));
});
check("Circle post cards use the Circle profile as their identity and link target", () => {
  const cardStart = appSource.indexOf("const renderPostCard = (post: Post) =>");
  const cardEnd = appSource.indexOf("const composerCircleTitle", cardStart);
  const card = appSource.slice(cardStart, cardEnd);
  assert.ok(card.includes("post.community_id"));
  assert.ok(card.includes("post.community_avatar"));
  assert.ok(card.includes("post.community_name || \"Circle\""));
  assert.ok(card.includes("openCircleProfileFromPost(post)"));
  assert.ok(card.includes("View ${postIdentityName} profile"));
  assert.ok(appSource.includes("setCircleManagementTargetId(post.community_id)"));
  const publicSharePage = readFileSync(new URL("../src/app/post/[id]/page.tsx", import.meta.url), "utf8");
  assert.ok(publicSharePage.includes("post.community_name || \"Circle\""));
  assert.ok(publicSharePage.includes("post.community_avatar"));
});
check("only Circle owners receive the Circle post composer and the API enforces ownership", () => {
  assert.ok(hubSource.includes("const isCircleOwner = Boolean(me && detail.owner_id === me.id)"));
  assert.ok(hubSource.includes("{isCircleOwner ? <button"));
  assert.ok(appSource.includes("activeCircle?.owner_id === me.id"));
  assert.ok(appSource.includes("if (circle.owner_id !== me.id)"));
  assert.ok(postApiSource.includes("circle.owner_id !== user.id"));
  assert.ok(postApiSource.includes("WHERE EXISTS (SELECT 1 FROM communities WHERE id = ? AND owner_id = ?"));
  assert.ok(postApiSource.includes("Only the Circle owner can publish to it."));
});
check("joining an open Circle immediately opens its feed while approval requests stay pending", () => {
  const joinFlow = hubSource.slice(hubSource.indexOf("const membershipAction = async"), hubSource.indexOf("const answerCircleRequest"));
  assert.ok(joinFlow.includes("if (data.requested)"));
  assert.ok(joinFlow.includes('else if (action === "join" && data.joined)'));
  assert.ok(joinFlow.includes("is_member: true"));
  assert.ok(joinFlow.includes('member_role: detail.member_role || "member"'));
  assert.ok(joinFlow.includes("onOpenFeed(joinedCircle)"));
});
check("non-owner members can leave a Circle from its feed", () => {
  const leaveFlow = appSource.slice(appSource.indexOf("const leaveActiveCircle"), appSource.indexOf("const openCircleProfileFromPost"));
  assert.ok(leaveFlow.includes("await confirm({"), "leaving a Circle warns about losing member-only access");
  assert.ok(leaveFlow.includes('body: JSON.stringify({ action: "leave" })'));
  assert.ok(leaveFlow.includes("goBack()"), "leaving returns to the screen before the Circle feed");
  assert.ok(appSource.includes("activeCircle?.is_member && activeCircle.owner_id !== me.id"));
  assert.ok(appSource.includes("aria-label={`Leave ${activeCircle.name}`}"));
});
check("Circle owners can open management directly from their Circle feed", () => {
  assert.ok(appSource.includes("aria-label={`Manage ${activeCircle.name}`}"));
  assert.ok(appSource.includes("setCircleManagementTargetId(activeCircle.id)"));
  assert.ok(appSource.includes("initialCircleId={circleManagementTargetId}"));
  assert.ok(hubSource.includes("setSelectedId(initialCircleId)"));
});
check("Circle reporting is tucked into the options menu and opened on demand", () => {
  assert.ok(hubSource.includes("aria-label={`Circle options for ${detail.name}`}"));
  assert.ok(hubSource.includes('role="group" aria-label="Circle options"'));
  assert.ok(hubSource.includes("setReportOpen(true)"));
  assert.ok(hubSource.includes('role="dialog"'));
  assert.ok(hubSource.includes('aria-label="Close report form"'));
  assert.ok(!hubSource.includes('<h3 className="text-xs font-bold">Report this Circle</h3>'));
});
check("the compact All Circles list includes invitations without a separate tab", () => {
  const communitiesApi = readFileSync(new URL("../src/app/api/communities/route.ts", import.meta.url), "utf8");
  assert.ok(hubSource.includes('const scope = "all"'));
  assert.ok(hubSource.includes('<h2 className="text-base font-black">Circles</h2>'));
  assert.ok(hubSource.includes("inline-flex min-h-9 items-center gap-1.5"));
  assert.ok(hubSource.includes("pendingInviteCount > 0"));
  assert.ok(!hubSource.includes('label: "Invitations"'));
  assert.ok(!hubSource.includes('role="tablist" aria-label="Circle directory"'));
  assert.ok(!hubSource.includes("Interest communities with their own people"));
  assert.ok(!hubSource.includes("Your Circles appear first"));
  assert.ok(hubSource.includes('circle.member_role === "owner" ? "Your Circle" : "Joined"'));
  assert.ok(communitiesApi.includes('requestedScope === "all"'));
  assert.ok(communitiesApi.includes("COALESCE(c.archived_at, 0) <> 0"));
  assert.ok(communitiesApi.includes("CASE WHEN pending_invite <> '' THEN 0 ELSE 1 END ASC"));
});
check("the Circle directory clearly groups owned, joined, then discover Circles", () => {
  const ownedHeading = hubSource.indexOf('title: "Circles you own"');
  const joinedHeading = hubSource.indexOf('title: "Circles you’ve joined"');
  const discoverHeading = hubSource.indexOf('title: "Discover Circles"');
  assert.ok(ownedHeading >= 0 && ownedHeading < joinedHeading && joinedHeading < discoverHeading);
  assert.ok(hubSource.includes('circle.owner_id === me.id || circle.member_role === "owner"'));
  assert.ok(hubSource.includes('!ownedCircleIds.has(circle.id) && Boolean(circle.is_member)'));
  assert.ok(hubSource.includes('!ownedCircleIds.has(circle.id) && !circle.is_member'));
  assert.ok(hubSource.includes('aria-labelledby={`circle-section-${section.id}`}'));
  assert.ok(hubSource.includes("invitations and requests are marked on each card"));
});
check("join-request notifications deep-link to the manager's focused Circle request with review and answer actions", () => {
  assert.ok(appSource.includes("circleRequest=${encodeURIComponent(ent)}"));
  assert.ok(appSource.includes('n.type === "circle_join_request"'));
  assert.ok(appSource.includes("Review request"));
  assert.ok(hubSource.includes("initialRequestId"));
  assert.ok(hubSource.includes("circle-request-${request.id}"));
});
check("Circle moderation is reversible and surfaces hidden posts/comments only to moderators", () => {
  assert.ok(hubSource.includes("Hidden Circle content"));
  assert.ok(hubSource.includes("Restore to Circle"));
  assert.ok(hubSource.includes('action: "restore"'));
  assert.ok(readFileSync(new URL("../src/app/api/feed/route.ts", import.meta.url), "utf8").includes("COALESCE(p.circle_hidden_at, 0) = 0"));
  assert.ok(readFileSync(new URL("../src/app/api/media/[id]/route.ts", import.meta.url), "utf8").includes("getPostMediaAccess"));
});
check("offline Circle drafts keep their selected audience through the existing post outbox", () => {
  assert.ok(appSource.includes("communityVisibility: composerCircleVisibility"));
  assert.ok(offlineSource.includes("community_visibility: item.communityVisibility"));
});
check("cached feed pages are isolated by viewer and Circle profile reads are account-keyed", () => {
  assert.ok(appSource.includes("_viewer_${viewerId}"));
  assert.ok(hubSource.includes("circle_profile_v2_${cacheOwner}_${id}"));
});
check("Circle changes are not faked offline; the UI waits for a server permission check", () => {
  assert.ok(hubSource.includes("Membership changes need a connection"));
  assert.ok(hubSource.includes("Creating or editing a Circle needs a connection"));
});
check("Circle owners can crop, preview and remove a profile photo — and no cover is offered", () => {
  // Owner's call, 2026-12-30: a Circle's image is its profile photo only.
  // The form keeps the avatar crop/preview/remove flow; every cover control
  // (picker, preview, remove, cover crop) is gone. The API pins below stay:
  // the field remains accepted and stored for back-compat, it is simply no
  // longer presented or rendered anywhere.
  assert.ok(hubSource.includes("data-circle-avatar-picker"));
  assert.ok(hubSource.includes("Crop Circle profile photo"));
  assert.ok(hubSource.includes("Remove photo"));
  assert.ok(!hubSource.includes("data-circle-cover-picker"), "no cover picker in the Circle form");
  assert.ok(!hubSource.includes("Crop Circle cover photo"), "no cover crop step");
  assert.ok(!hubSource.includes("Remove cover"), "no cover remove control");
  assert.ok(!hubSource.includes("Cover photo"), "no cover upload affordance remains");
  assert.ok(!hubSource.includes("Cover preview"), "no cover preview in the form");
  assert.ok(hubSource.includes("canEditDetails"));
  const circlePatch = readFileSync(new URL("../src/app/api/communities/[id]/route.ts", import.meta.url), "utf8");
  assert.ok(circlePatch.includes('body.avatar_url, user.id, "avatar"'));
  assert.ok(circlePatch.includes('body.cover_url, user.id, "cover"'));
  assert.ok(circlePatch.includes('updates.push("avatar_url = ?")'));
  assert.ok(circlePatch.includes('updates.push("cover_url = ?")'));
  assert.ok(readFileSync(new URL("../src/lib/circles.ts", import.meta.url), "utf8").includes("export async function validateCircleImageUrl"));
  const mediaRoute = readFileSync(new URL("../src/app/api/media/[id]/route.ts", import.meta.url), "utf8");
  assert.ok(mediaRoute.includes("hasCircleImageReference"));
  assert.ok(mediaRoute.includes("readableCircleImageSurface"));
  assert.ok(mediaRoute.includes('(postAccess.hasCircleReference || hasCircleImageReference) && !profileImageSurface'));
});

check("no Circle surface renders a cover banner — the profile photo is the image", () => {
  assert.ok(!hubSource.includes("cover photo"), "the Circle page header renders no cover image or placeholder strip");
  assert.ok(!hubSource.includes("Circle cover"), "…not even the gradient placeholder the header fell back to");
  assert.ok(!appSource.includes("activeCircle?.cover_url"), "the circle feed header renders no cover banner either");
  assert.ok(hubSource.includes("CircleAvatar"), "and the profile photo remains the Circle's one image");
});

// ── Attached tips on Circle posts ──────────────────────────────────────────
// Owner's call (2026-12-30): "circles post to have tips attached to the
// post". Only the Circle owner publishes to a Circle, so the attached amount
// is the owner's tip jar carried on that post: a reader taps it and the
// existing tip flow pays the owner (90% creator earning, post referenced on
// the transaction). Circle-post-only, preset amounts only, and the author's
// tips must be enabled — the same gate the spend route enforces.
{
  const tipOwner = makeUser("circle_tipowner");
  const tipOffOwner = makeUser("circle_tipoff");
  {
    const d = db();
    d.prepare("UPDATE users SET tips_enabled = 1 WHERE id = ?").run(tipOwner.id);
    d.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    d.close();
  }
  const tipCircle = await createCircle(tipOwner, `TipCircle-${suffix}`, "public", "open");
  const tipOffCircle = await createCircle(tipOffOwner, `TipOff-${suffix}`, "public", "open");
  const tipPost = await api("/api/posts", { method: "POST", body: { content: `tip jar ${suffix}`, community_id: tipCircle.data.id, tip_amount_cents: 500 } }, tipOwner.cookie);
  if (tipPost.data.id) created.posts.push(tipPost.data.id);
  const tipDetail = tipPost.data.id ? await api(`/api/posts/${tipPost.data.id}`, {}, tipOwner.cookie) : { data: {} };
  check("a Circle post can carry an attached tip, returned on the post", () => {
    assert.equal(tipPost.status, 201, JSON.stringify(tipPost.data));
    assert.equal(Number(tipDetail.data.post?.tip_amount_cents || 0), 500);
  });
  const plainTip = await api("/api/posts", { method: "POST", body: { content: `tip plain ${suffix}`, tip_amount_cents: 500 } }, tipOwner.cookie);
  if (plainTip.data.id) created.posts.push(plainTip.data.id);
  check("a tip cannot be attached to a non-Circle post", () => {
    assert.equal(plainTip.status, 400, JSON.stringify(plainTip.data));
  });
  const oddTip = await api("/api/posts", { method: "POST", body: { content: `tip odd ${suffix}`, community_id: tipCircle.data.id, tip_amount_cents: 333 } }, tipOwner.cookie);
  if (oddTip.data.id) created.posts.push(oddTip.data.id);
  check("only preset tip amounts can be attached", () => {
    assert.equal(oddTip.status, 400, JSON.stringify(oddTip.data));
  });
  const offTip = await api("/api/posts", { method: "POST", body: { content: `tip off ${suffix}`, community_id: tipOffCircle.data.id, tip_amount_cents: 500 } }, tipOffOwner.cookie);
  if (offTip.data.id) created.posts.push(offTip.data.id);
  check("attaching a tip requires tips to be enabled on the author's account", () => {
    assert.equal(offTip.status, 403, JSON.stringify(offTip.data));
  });
  const noTipPost = await api("/api/posts", { method: "POST", body: { content: `tip none ${suffix}`, community_id: tipCircle.data.id } }, tipOwner.cookie);
  if (noTipPost.data.id) created.posts.push(noTipPost.data.id);
  const noTipDetail = noTipPost.data.id ? await api(`/api/posts/${noTipPost.data.id}`, {}, tipOwner.cookie) : { data: {} };
  check("a Circle post with no tip attached reports zero, not a missing field", () => {
    assert.equal(noTipPost.status, 201, JSON.stringify(noTipPost.data));
    assert.equal(Number(noTipDetail.data.post?.tip_amount_cents || 0), 0);
  });
  check("the composer offers the attached tip, and the card chip opens the tip sheet preset to it", () => {
    assert.ok(appSource.includes("Attach a tip to this post"), "composer fieldset exists");
    assert.ok(appSource.includes("composerTipCents"), "composer holds the chosen amount");
    assert.ok(appSource.includes("setTipAmount(Math.max(attachedTipCents, 500))"), "the card chip presets the tip sheet to the attached amount (or the usual default when none is attached)");
    assert.ok(appSource.includes("tip_amount_cents: composerCommunity"), "publish sends the attached tip with the post");
  });
}

check("Circle posts carry their tip on the post itself, not buried in the options menu", () => {
  // Owner's follow-up (2026-12-30): "I want to see it on the post not in
  // options." A Circle post with no jar attached still shows the Tip chip;
  // the menu keeps its Tip creator door for regular posts only.
  assert.ok(appSource.includes("const attachedTipCents = Number(post.tip_amount_cents || 0);"), "the card reads the attached amount once");
  assert.ok(appSource.includes("...(post.community_id"), "the options menu skips its Tip item on Circle posts — the chip on the post is the door");
  assert.ok(appSource.includes('"Tip creator ($)"'), "regular posts keep the menu tip door");
  assert.ok(appSource.includes("Tip the author of this post"), "a Circle post with no jar attached still offers its tip on the card");
});

check("a Circle's profile photo is framed as a perfect circle, not a rounded square", () => {
  // Owner's report (2026-12-30): on the Circle page the photo frame "is not
  // even a perfect circle". CircleAvatar must round fully at every size.
  const avatarStart = hubSource.indexOf("function CircleAvatar");
  const avatarBlock = hubSource.slice(avatarStart, hubSource.indexOf("function policyDescription", avatarStart));
  assert.ok(avatarStart >= 0 && avatarBlock.includes("rounded-full"), "the avatar frame must be a true circle");
  assert.ok(!avatarBlock.includes("rounded-2xl"), "a rounded square is not a perfect circle");
});


// ── Owner pinning (2026-12-30): "I want circle owners to be able to pin a
// circle post" — the owner replied to the scope question by asking for the
// bottom-sheet entry; resolved as owner-only over ANY post in their Circle
// (pinning is curation of their own room). Pinned posts lead the Circle feed
// (most recently pinned first) and leave the chronological walk, so paging
// serves each post exactly once.
{
  const pinOwner = makeUser("pin_owner");
  const pinMember = makeUser("pin_member");
  const pinOutsider = makeUser("pin_outsider");
  const pinCircle = await createCircle(pinOwner, `PinCircle-${suffix}`, "public", "open");
  const pinCircleId = pinCircle.data.id;
  await api(`/api/communities/${pinCircleId}/join`, { method: "POST", body: { action: "join" } }, pinMember.cookie);
  // Only a Circle's owner publishes into it (POST /api/posts enforces it),
  // so every post here is the owner's — pinning curates the owner's own
  // broadcasts, and a member's pin attempt below is the ownership proof.
  const oldestPost = await createPost(pinOwner, `pin oldest ${suffix}`, pinCircleId, "public");
  const middlePost = await createPost(pinOwner, `pin middle ${suffix}`, pinCircleId, "public");
  const newestPost = await createPost(pinOwner, `pin newest ${suffix}`, pinCircleId, "public");
  const plainPost = await createPost(pinOwner, `pin plain ${suffix}`, null, undefined);
  const pinAs = (postId, cookie, body = { pinned: true }) =>
    api(`/api/posts/${postId}/pin`, { method: "POST", body }, cookie);
  const circleFeedIds = async (cookie) => {
    const feed = await api(`/api/feed?tab=foryou&communityId=${pinCircleId}&limit=50`, {}, cookie);
    return feed.data.posts || [];
  };

  const memberPin = await pinAs(oldestPost.data.id, pinMember.cookie);
  check("a Circle member cannot pin — pinning is the owner's power", () => {
    assert.equal(memberPin.status, 403, JSON.stringify(memberPin.data));
  });
  const outsiderPin = await pinAs(oldestPost.data.id, pinOutsider.cookie);
  check("a non-member cannot pin either", () => {
    assert.equal(outsiderPin.status, 403, JSON.stringify(outsiderPin.data));
  });
  const anonPin = await pinAs(oldestPost.data.id, "");
  check("pinning requires signing in", () => {
    assert.equal(anonPin.status, 401, JSON.stringify(anonPin.data));
  });
  const plainPin = await pinAs(plainPost.data.id, pinOwner.cookie);
  check("only Circle posts can be pinned", () => {
    assert.equal(plainPin.status, 400, JSON.stringify(plainPin.data));
  });

  const ownerPin = await pinAs(oldestPost.data.id, pinOwner.cookie);
  check("the Circle owner can pin a post in their Circle", () => {
    assert.equal(ownerPin.status, 200, JSON.stringify(ownerPin.data));
    assert.equal(ownerPin.data.pinned, true);
    assert.ok(Number(ownerPin.data.pinned_at) > 0, "the pin carries its moment");
  });
  const ownerFeedPinned = await circleFeedIds(pinOwner.cookie);
  check("the pinned post leads the Circle feed, marked pinned, and the owner rows carry can_pin", () => {
    assert.equal(ownerFeedPinned[0]?.id, oldestPost.data.id, "oldest post pinned above newer ones");
    assert.equal(Number(ownerFeedPinned[0]?.is_pinned || 0), 1);
    assert.equal(ownerFeedPinned[0]?.can_pin, true);
  });
  const memberFeedPinned = await circleFeedIds(pinMember.cookie);
  check("members see the pinned post first but get no pin door", () => {
    assert.equal(memberFeedPinned[0]?.id, oldestPost.data.id);
    assert.ok(!memberFeedPinned[0]?.can_pin, "can_pin is the owner's alone");
  });
  const pinnedDetail = await api(`/api/posts/${oldestPost.data.id}`, {}, pinOwner.cookie);
  check("the post detail agrees: pinned, and pinnable by this owner", () => {
    assert.equal(Number(pinnedDetail.data.post?.is_pinned || 0), 1);
    assert.equal(pinnedDetail.data.post?.can_pin, true);
  });

  const secondPin = await pinAs(newestPost.data.id, pinOwner.cookie);
  const twoPinFeed = await circleFeedIds(pinOwner.cookie);
  check("the most recently pinned post leads, ahead of the earlier pin", () => {
    assert.equal(secondPin.status, 200, JSON.stringify(secondPin.data));
    assert.deepEqual(twoPinFeed.slice(0, 2).map((p) => p.id), [newestPost.data.id, oldestPost.data.id]);
  });
  const unpin = await pinAs(newestPost.data.id, pinOwner.cookie, { pinned: false });
  const afterUnpinFeed = await circleFeedIds(pinOwner.cookie);
  check("unpinning returns the post to its chronological place", () => {
    assert.equal(unpin.status, 200, JSON.stringify(unpin.data));
    assert.equal(unpin.data.pinned, false);
    assert.deepEqual(afterUnpinFeed.slice(0, 3).map((p) => p.id), [oldestPost.data.id, newestPost.data.id, middlePost.data.id]);
  });

  const walkExtra = [];
  for (let i = 0; i < 4; i += 1) {
    const extra = await createPost(pinOwner, `pin walk ${suffix} ${i}`, pinCircleId, "public");
    walkExtra.push(extra.data.id);
  }
  const allPinIds = [oldestPost.data.id, middlePost.data.id, newestPost.data.id, ...walkExtra];
  const walkPage1 = await api(`/api/feed?tab=foryou&communityId=${pinCircleId}&limit=5`, {}, pinOwner.cookie);
  const walkPage2 = walkPage1.data.cursor
    ? await api(`/api/feed?tab=foryou&communityId=${pinCircleId}&limit=5&cursor=${encodeURIComponent(walkPage1.data.cursor)}`, {}, pinOwner.cookie)
    : { data: { posts: [] } };
  check("the paged Circle feed serves the pinned post once, first, and every post exactly once", () => {
    const page1Ids = (walkPage1.data.posts || []).map((p) => p.id);
    const page2Ids = (walkPage2.data.posts || []).map((p) => p.id);
    assert.equal(page1Ids[0], oldestPost.data.id, "pinned post leads page 1");
    assert.equal(walkPage1.data.has_more, true, "page 1 is full — the walk continues");
    const seen = [...page1Ids, ...page2Ids];
    assert.equal(new Set(seen).size, seen.length, `no duplicates across pages: ${seen.join(",")}`);
    assert.deepEqual(new Set(seen), new Set(allPinIds), "every post served exactly once");
  });

  check("the options bottom sheet offers the owner the pin, gated on can_pin", () => {
    assert.ok(appSource.includes("Pin to top of Circle"), "the sheet names the act");
    assert.ok(appSource.includes("Unpin post"), "and its undo");
    assert.ok(appSource.includes("post.can_pin"), "the door is server-computed ownership");
    assert.ok(appSource.includes("handlePinPost"), "the sheet calls the pin handler");
  });
}


// ── Circle feed header redesign (2027-01-01): "I don't like the header it is
// not world class standard" — with a screenshot: the Circle name was being
// squeezed into a truncated one-liner ("NLPP OG…") by the action buttons
// crowding its row, the description broke mid-phrase, and the avatar was a
// generic icon in a square. The header now: wrapping name, two-line-clamped
// description, the shared <Avatar> (photo or initials, true circle), meta
// chips, and the actions moved to their own row clear of the title. Every
// handler and aria-label is unchanged.
check("the Circle feed header gives the name room to wrap and keeps actions clear of it", () => {
  const headerStart = appSource.indexOf("data-circle-feed-header");
  const headerBlock = appSource.slice(headerStart, appSource.indexOf("{/* Home tabs stay in Home;", headerStart));
  assert.ok(headerStart >= 0 && headerBlock.length > 0, "the header exists");
  assert.ok(headerBlock.includes("line-clamp-2"), "name and description wrap to two lines instead of amputating");
  assert.ok(!headerBlock.includes("truncate text-lg"), "the old one-line squeeze on the title is gone");
  assert.ok(headerBlock.includes("<Avatar") && headerBlock.includes('size="lg"'), "the header reuses the app avatar — photo or initials in a true circle");
  assert.ok(!headerBlock.includes(">Circle feed<"), "the eyebrow label that spent vertical space saying little is gone");
  assert.ok(headerBlock.includes("rounded-full"), "meta chips and actions wear the softer full-round treatment");
  assert.ok(headerBlock.includes('aria-label="Back to Circles"'), "back behaviour and label preserved");
  assert.ok(headerBlock.includes('id="circle-feed-title"'), "the title keeps its anchor");
  assert.ok(headerBlock.includes("Leave") && headerBlock.includes("Manage"), "member/owner actions preserved");
});


// ── Feeds are readable without joining (2027-01-01): "On circles you don't
// need to join a circle to see circles feeds." The API always enforced
// visibility (public readable to all, private members-only); the client
// contradicted it — non-members were routed to the profile, where the feed
// button hid inside the member branch. Now: readable cards open the feed,
// the profile offers it before asking for membership, and the feed header
// carries a Join door for readers who are not members.
{
  const readOwner = makeUser("read_owner");
  const readOutsider = makeUser("read_outsider");
  const readCircle = await createCircle(readOwner, `ReadCircle-${suffix}`, "public", "open");
  const readPost = await createPost(readOwner, `readable ${suffix}`, readCircle.data.id, "public");
  const readPrivate = await createCircle(readOwner, `ReadPrivate-${suffix}`, "private", "invite");
  await createPost(readOwner, `hidden ${suffix}`, readPrivate.data.id, "members");
  const anonPublicFeed = await api(`/api/feed?tab=foryou&communityId=${readCircle.data.id}&limit=50`);
  const outsiderPublicFeed = await api(`/api/feed?tab=foryou&communityId=${readCircle.data.id}&limit=50`, {}, readOutsider.cookie);
  const anonPrivateFeed = await api(`/api/feed?tab=foryou&communityId=${readPrivate.data.id}&limit=50`);
  check("a public Circle's feed reads without joining — signed out or not a member", () => {
    for (const feed of [anonPublicFeed, outsiderPublicFeed]) {
      assert.equal(feed.status, 200, JSON.stringify(feed.data).slice(0, 160));
      assert.ok((feed.data.posts || []).some((post) => post.id === readPost.data.id), "the owner's post is served to a non-member");
    }
  });
  check("a private Circle's feed stays members-only", () => {
    assert.equal(anonPrivateFeed.status, 404, JSON.stringify(anonPrivateFeed.data).slice(0, 160));
  });
  check("the profile offers the feed before it asks for membership, and the feed header offers Join", () => {
    const actionsStart = hubSource.indexOf('<div className="flex flex-wrap gap-2">', hubSource.indexOf("canReadFeed"));
    const actionsBlock = hubSource.slice(actionsStart, hubSource.indexOf("Your role:", actionsStart));
    assert.ok(actionsStart >= 0 && actionsBlock.includes("View Circle feed"), "the feed offer exists on the profile");
    assert.ok(
      actionsBlock.indexOf("View Circle feed") < actionsBlock.indexOf("detail.is_member ?"),
      "the offer precedes the membership branches — readable beats joined"
    );
    const headerStart = appSource.indexOf("data-circle-feed-header");
    const headerBlock = appSource.slice(headerStart, appSource.indexOf("{/* Home tabs stay in Home;", headerStart));
    assert.ok(headerBlock.includes("Join Circle"), "non-members reading the feed get the join door");
    assert.ok(headerBlock.includes("joinActiveCircle"), "the header join calls the handler");
    assert.ok(headerBlock.includes("Request to join"), "approval Circles ask instead of promising");
  });
}


// ── A feed opens at its header (2027-01-01): "I clicked NLPP this is now it
// show inside I have to scroll down to see the header" — the directory and
// the feed share one window scroll, and opening a feed kept the directory's
// scroll depth, landing the reader mid-feed with the back button above the
// fold. Card counts pluralize on the same visit ("1 members · 1 readable
// posts" in the owner's own screenshot).
check("opening a Circle feed starts at its header, and card counts agree in number", () => {
  const openCircle = appSource.slice(appSource.indexOf("const openCircleFeed"), appSource.indexOf("const composeInCircle"));
  assert.ok(openCircle.includes("scrollTo({ top: 0"), "the feed opens at the top — header and back button in sight");
  assert.ok(hubSource.includes('=== 1 ? "member" : "members"'), "one member is '1 member'");
  assert.ok(hubSource.includes('=== 1 ? "post" : "posts"'), "one readable post is '1 readable post'");
});


// ── Engagement is members-only (2027-01-01): "People can not like or
// comment if they have not joined the circle." Reading a Circle's feed
// needs no membership (previous entry); participating does — like, repost,
// vote, bookmark and comment require a seat in the Circle, enforced
// server-side (bookmark joined 2027-01-01: "I want same for bookmark").
// and the owner counts as a member. The client teaches the rule at the tap
// instead of firing a request that must fail.
{
  const engOwner = makeUser("engage_owner");
  const engMember = makeUser("engage_member");
  const engOutsider = makeUser("engage_outsider");
  const engCircle = await createCircle(engOwner, `Engage-${suffix}`, "public", "open");
  const engCircleId = engCircle.data.id;
  await api(`/api/communities/${engCircleId}/join`, { method: "POST", body: { action: "join" } }, engMember.cookie);
  const engPost = await createPost(engOwner, `engage ${suffix}`, engCircleId, "public");
  const engPlain = await createPost(engOwner, `plain engage ${suffix}`, null, undefined);
  const engAct = (postId, action, cookie) =>
    api(`/api/posts/${postId}/interact`, { method: "POST", body: { action } }, cookie);
  const engComment = (postId, cookie) =>
    api(`/api/posts/${postId}/comments`, { method: "POST", body: { content: `engaging ${suffix}` } }, cookie);

  const outsiderLike = await engAct(engPost.data.id, "like", engOutsider.cookie);
  check("a non-member cannot like a Circle post", () => {
    assert.equal(outsiderLike.status, 403, JSON.stringify(outsiderLike.data));
  });
  const outsiderRepost = await engAct(engPost.data.id, "repost", engOutsider.cookie);
  check("nor repost one — engagement is membership", () => {
    assert.equal(outsiderRepost.status, 403, JSON.stringify(outsiderRepost.data));
  });
  const outsiderComment = await engComment(engPost.data.id, engOutsider.cookie);
  check("nor comment on one", () => {
    assert.equal(outsiderComment.status, 403, JSON.stringify(outsiderComment.data));
  });
  const outsiderBookmark = await engAct(engPost.data.id, "bookmark", engOutsider.cookie);
  check("bookmarking a Circle post is members-only too", () => {
    assert.equal(outsiderBookmark.status, 403, JSON.stringify(outsiderBookmark.data));
  });
  const memberLike = await engAct(engPost.data.id, "like", engMember.cookie);
  const memberComment = await engComment(engPost.data.id, engMember.cookie);
  if (memberComment.data.comment?.id) created.comments.push(memberComment.data.comment.id);
  check("a member likes and comments freely", () => {
    assert.equal(memberLike.status, 200, JSON.stringify(memberLike.data));
    assert.equal(memberComment.status, 201, JSON.stringify(memberComment.data));
  });
  const ownerLike = await engAct(engPost.data.id, "like", engOwner.cookie);
  check("the owner counts as a member and can engage with their own Circle's posts", () => {
    assert.equal(ownerLike.status, 200, JSON.stringify(ownerLike.data));
  });
  const outsiderPlainLike = await engAct(engPlain.data.id, "like", engOutsider.cookie);
  const outsiderPlainBookmark = await engAct(engPlain.data.id, "bookmark", engOutsider.cookie);
  check("the rule is Circle-scoped: regular posts engage as before", () => {
    assert.equal(outsiderPlainLike.status, 200, JSON.stringify(outsiderPlainLike.data));
    assert.equal(outsiderPlainBookmark.status, 200, JSON.stringify(outsiderPlainBookmark.data));
  });
  const outsiderFeed = await api(`/api/feed?tab=foryou&communityId=${engCircleId}&limit=50`, {}, engOutsider.cookie);
  const memberFeed = await api(`/api/feed?tab=foryou&communityId=${engCircleId}&limit=50`, {}, engMember.cookie);
  const outsiderDetail = await api(`/api/posts/${engPost.data.id}`, {}, engOutsider.cookie);
  check("feed and detail rows tell the client whose hands are tied: can_interact", () => {
    const outsiderRow = (outsiderFeed.data.posts || []).find((row) => row.id === engPost.data.id);
    const memberRow = (memberFeed.data.posts || []).find((row) => row.id === engPost.data.id);
    assert.equal(outsiderRow?.can_interact, false, "non-members are told not to engage");
    assert.equal(memberRow?.can_interact, true, "members are told they may");
    assert.equal(outsiderDetail.data.post?.can_interact, false);
  });
  const interactSource = readFileSync(new URL("../src/app/api/posts/[id]/interact/route.ts", import.meta.url), "utf8");
  const commentsSource = readFileSync(new URL("../src/app/api/posts/[id]/comments/route.ts", import.meta.url), "utf8");
  check("both doors enforce it, and the tap teaches it before firing", () => {
    assert.ok(interactSource.includes("Only Circle members can engage"), "the interact route names the rule");
    assert.ok(commentsSource.includes("Only Circle members can comment"), "the comments route names the rule");
    assert.ok(appSource.includes("can_interact === false"), "the client gates the tap on can_interact");
    assert.ok(!interactSource.includes('action !== "bookmark"'), "no bookmark exemption remains server-side");
    const interactHandler = appSource.slice(appSource.indexOf("const handleInteract"), appSource.indexOf("const handleDeletePost"));
    assert.ok(!interactHandler.includes('action !== "bookmark"'), "no bookmark exemption remains at the tap");
  });

  // ── Repost is gone from Circle posts (2027-01-01): "Remove repost in
  // circles post." No button on the card, and the API refuses a new repost
  // from member and outsider alike. One door stays open on purpose:
  // undoing a repost made before the removal, so it cannot strand forever
  // in a Reposts tab with no way to take it down.
  const memberRepost = await engAct(engPost.data.id, "repost", engMember.cookie);
  check("a member cannot repost a Circle post — repost is removed there", () => {
    assert.equal(memberRepost.status, 403, JSON.stringify(memberRepost.data));
    assert.match(String(memberRepost.data.error || ""), /Reposting is not available/);
  });
  const plainRepost = await engAct(engPlain.data.id, "repost", engOutsider.cookie);
  check("repost still works on regular posts", () => {
    assert.equal(plainRepost.status, 200, JSON.stringify(plainRepost.data));
    assert.equal(plainRepost.data.active, true, JSON.stringify(plainRepost.data));
  });
  {
    const d = db();
    try {
      d.prepare("INSERT OR IGNORE INTO reposts (user_id, post_id, created_at) VALUES (?, ?, ?)").run(engMember.id, engPost.data.id, Date.now());
    } finally {
      d.close();
    }
  }
  const legacyUndo = await engAct(engPost.data.id, "repost", engMember.cookie);
  check("undoing a pre-removal repost still works", () => {
    assert.equal(legacyUndo.status, 200, JSON.stringify(legacyUndo.data));
    assert.equal(legacyUndo.data.active, false, JSON.stringify(legacyUndo.data));
  });
  check("the card carries no repost action for Circle posts, and the copy stops promising one", () => {
    assert.ok(appSource.includes("post.community_id && !post.reposted"), "Circle posts render no repost button (legacy undo excepted)");
    assert.ok(interactSource.includes("Reposting is not available for Circle posts"), "the API refuses new Circle reposts");
    assert.ok(!interactSource.includes("to like, repost, bookmark and vote"), "the join message no longer promises reposting");
    assert.ok(appSource.includes("Members can like, comment, bookmark and vote"), "the join prompt stops promising reposting");
  });
}


// ── The join prompt (2027-01-01): "I want it to bring up join button
// instead if you have not joined when you like comment or bookmark" —
// engaging without a seat used to earn a dead-end toast. Now the tap
// itself brings up the join ask (the Circle's avatar, the plain
// consequence, one emerald button), joining patches every list in view so
// the next tap just works, and the comments sheet routes its submit
// through the same prompt while reading stays open.
check("engaging without joining brings up the join prompt with a join button", () => {
  const handler = appSource.slice(appSource.indexOf("const handleInteract"), appSource.indexOf("const handleDeletePost"));
  assert.ok(handler.includes("promptJoinCircle"), "the tap opens the join prompt");
  assert.ok(!handler.includes("to engage with its posts"), "the dead-end toast is gone");
  assert.ok(appSource.includes("const promptJoinCircle"), "the prompt helper exists");
  assert.ok(appSource.includes('confirmLabel: approval ? "Request to join" : "Join Circle"'), "the prompt's button joins — or asks, for approval Circles");
  assert.ok(feedSource.includes("community_join_policy"), "feed rows carry the Circle's join policy for the prompt's wording");
  const commentsSheetSource = readFileSync(new URL("../src/components/CommentsSheet.tsx", import.meta.url), "utf8");
  assert.ok(commentsSheetSource.includes("can_interact === false"), "commenting gates at submit inside the sheet");
  assert.ok(commentsSheetSource.includes("onJoinPrompt"), "the sheet asks the app to bring up the join prompt");
});


// ── Suggested people scroll like Circles (2027-01-01): "It have being
// showing one user only and I am supposed to scroll just like circles."
// The people rail was already a carousel, but /api/discover only returned
// graph-connected people — a viewer whose graph yields one person got a
// one-card rail with nothing to swipe. The connected tier still leads;
// backfill (most-followed members the viewer does not follow, each with a
// truthful reason) fills the rail, and the scroll hint shows like Circles'.
{
  const scrollViewer = makeUser("scroll_viewer");
  const scrollConnector = makeUser("scroll_connector");
  const scrollTarget = makeUser("scroll_target");
  follow(scrollViewer.id, scrollConnector.id);
  follow(scrollConnector.id, scrollTarget.id);
  const discovery = await api(`/api/discover`, {}, scrollViewer.cookie);
  const suggested = discovery.data.people || [];
  check("discover backfills the people rail past the one connected person", () => {
    assert.equal(discovery.status, 200, JSON.stringify(discovery.data));
    const target = suggested.find((person) => person.id === scrollTarget.id);
    assert.ok(target, "the one genuinely connected person is still suggested");
    assert.ok(String(target.reason).includes(scrollConnector.username), "and still named through the mutual follow");
    assert.ok(!suggested.some((person) => person.id === scrollConnector.id), "somebody the viewer already follows is never backfilled in");
    assert.ok(!suggested.some((person) => person.id === scrollViewer.id), "the viewer is never suggested to themselves");
    assert.ok(suggested.length >= 4, `the rail has somewhere to scroll (got ${suggested.length})`);
    assert.ok(suggested.length <= 6, "the rail stays bounded");
    assert.ok(suggested.every((person) => typeof person.reason === "string" && person.reason.length > 0), "every backfilled person still carries a reason");
  });
  check("the people rail carries the same scroll invitation as Circles", () => {
    const block = feedSuggestionsSource.slice(
      feedSuggestionsSource.indexOf("<section data-people-suggestions"),
      feedSuggestionsSource.indexOf('{section === "circles" ? (')
    );
    assert.ok(block.includes('ariaLabel="People you may know"'), "the people rail is the same carousel");
    assert.ok(!block.includes("showScrollHint={false}"), "the Scroll-to-explore hint is no longer suppressed");
  });
}


// ── Discover tiers stay honest (2027-01-01 audit): connected suggestions
// (a real graph reason) always lead the rail — the between-loads rotation
// cycles only within that tier, so backfill can never leapfrog a real
// connection to the front — every person carries the tier flag, and a
// failed people load shows an error state instead of silently vanishing
// (the Circles rail already did; the people rail just disappeared).
{
  const tierViewer = makeUser("tier_viewer");
  const tierConnector = makeUser("tier_connector");
  const tierTargetA = makeUser("tier_target_a");
  const tierTargetB = makeUser("tier_target_b");
  follow(tierViewer.id, tierConnector.id);
  follow(tierConnector.id, tierTargetA.id);
  follow(tierConnector.id, tierTargetB.id);
  const tierDiscovery = await api(`/api/discover`, {}, tierViewer.cookie);
  const tierPeople = tierDiscovery.data.people || [];
  check("connected suggestions lead the rail and backfill follows, each flagged", () => {
    assert.equal(tierDiscovery.status, 200, JSON.stringify(tierDiscovery.data));
    for (const target of [tierTargetA, tierTargetB]) {
      const row = tierPeople.find((person) => person.id === target.id);
      assert.ok(row, "both genuinely connected people are suggested");
      assert.equal(row.connected, true, "connected tier is flagged as such");
      assert.ok(String(row.reason).includes(tierConnector.username), "reason names the mutual follow");
    }
    const firstBackfill = tierPeople.findIndex((person) => person.connected === false);
    assert.ok(firstBackfill >= 2, "backfill exists and follows the connected tier");
    assert.ok(tierPeople.slice(firstBackfill).every((person) => person.connected === false), "no connected person trails the backfill");
    assert.equal(tierPeople.filter((person) => person.connected).length, 2, "exactly the two graph-connected people are flagged");
    assert.ok(
      tierPeople.slice(firstBackfill).some((person) => /^(Followed by \d+ people|Followed by 1 person|Active on Elsku)$/.test(String(person.reason))),
      "backfilled people carry a truthful count/generic reason"
    );
  });
  check("rotation cycles within the connected tier only", () => {
    assert.ok(feedSuggestionsSource.includes("people.filter((person) => person.connected)"), "rotation reads the tier flag");
  });
  check("a failed people load shows the rail's error state instead of vanishing", () => {
    assert.ok(feedSuggestionsSource.includes("peopleLoadState"), "people load state is tracked like circles");
    assert.ok(feedSuggestionsSource.includes("People suggestions aren’t available right now"), "the error card exists");
  });
}


// ── Discover scaling audit (2027-01-01): "gets get them done" — the three
// follow-ups from the discover audit. (1) follower_count is denormalized
// and maintained on every follow-graph write, so backfill orders by the
// column (index) instead of counting follows per row; (2) suggested
// Circles resolve a shortlist first and price only those rows;
// (3) /api/discover answers repeated loads from a 30s per-viewer cache.
{
  const fcTarget = makeUser("fc_target");
  const fcPopular = makeUser("fc_popular");
  const fcMinor = makeUser("fc_minor");
  const fcViewer = makeUser("fc_viewer");
  const fcFans = Array.from({ length: 5 }, (_, i) => makeUser(`fc_fan_${i}`));
  const followViaApi = (fan, target) =>
    api(`/api/users/${target.username}/follow`, { method: "POST" }, fan.cookie);
  for (const fan of fcFans) await followViaApi(fan, fcPopular);
  await followViaApi(fcFans[0], fcMinor);
  await followViaApi(fcFans[1], fcMinor);
  await followViaApi(fcFans[0], fcTarget);
  await followViaApi(fcFans[1], fcTarget);
  const countOf = (userId) => {
    const d = db();
    try {
      return d.prepare("SELECT follower_count FROM users WHERE id = ?").get(userId)?.follower_count;
    } finally {
      d.close();
    }
  };
  check("follower_count is maintained on follow", () => {
    assert.equal(countOf(fcPopular.id), 5);
    assert.equal(countOf(fcTarget.id), 2);
  });
  await followViaApi(fcFans[1], fcTarget); // toggle off = unfollow
  check("...and decremented on unfollow", () => {
    assert.equal(countOf(fcTarget.id), 1);
  });
  await api(`/api/users/${fcTarget.username}/block`, { method: "POST" }, fcFans[0].cookie);
  check("...and when blocking severs the follow", () => {
    assert.equal(countOf(fcTarget.id), 0);
  });
  const fcDiscovery = await api(`/api/discover`, {}, fcViewer.cookie);
  const fcPeople = fcDiscovery.data.people || [];
  check("backfill ordering follows the denormalized count", () => {
    const popular = fcPeople.find((person) => person.id === fcPopular.id);
    const minor = fcPeople.find((person) => person.id === fcMinor.id);
    assert.ok(popular && minor, "both API-followed members surface in a fresh viewer's rail");
    assert.equal(popular.connected, false);
    assert.equal(popular.reason, "Followed by 5 people");
    assert.equal(minor.reason, "Followed by 2 people");
    assert.ok(fcPeople.indexOf(popular) < fcPeople.indexOf(minor), "the most-followed member leads the backfill");
  });

  const cacheViewer = makeUser("cache_viewer");
  const cacheConnector = makeUser("cache_connector");
  const cacheTarget = makeUser("cache_target");
  follow(cacheViewer.id, cacheConnector.id);
  follow(cacheConnector.id, cacheTarget.id);
  const firstLoad = await api(`/api/discover`, {}, cacheViewer.cookie);
  await api(`/api/users/${cacheConnector.username}/follow`, { method: "POST" }, cacheViewer.cookie);
  const secondLoad = await api(`/api/discover`, {}, cacheViewer.cookie);
  check("discover serves a short per-viewer cache (graph changes land within the TTL)", () => {
    const firstRow = (firstLoad.data.people || []).find((person) => person.id === cacheTarget.id);
    assert.equal(firstRow?.connected, true, "first load flags the genuinely connected person");
    const secondRow = (secondLoad.data.people || []).find((person) => person.id === cacheTarget.id);
    assert.ok(secondRow, "the just-unfollowed connector's target is still in the cached snapshot");
    assert.equal(secondRow.connected, true, "still flagged connected from cache — the TTL contract");
  });

  const sugOwner = makeUser("sug_owner");
  const sugViewer = makeUser("sug_viewer");
  const sugCircle = await createCircle(sugOwner, `Sugphase-${suffix}`, "public", "open");
  const sugPost = await createPost(sugOwner, `phase post ${suffix}`, sugCircle.data.id, "public");
  assert.equal(sugPost.status, 201, JSON.stringify(sugPost.data));
  const sugSuggestions = await api(`/api/communities?scope=suggested&q=Sugphase-${suffix}`, {}, sugViewer.cookie);
  check("suggested Circles shortlist first, then price only those rows — shape preserved", () => {
    const communitiesSource = readFileSync(new URL("../src/app/api/communities/route.ts", import.meta.url), "utf8");
    assert.ok(communitiesSource.includes("SUGGESTED_COMMUNITY_LIMIT"), "suggestions ask for a bounded shortlist");
    assert.ok(communitiesSource.includes("c.id IN ("), "phase two restricts the full SELECT to the shortlist");
    const row = (sugSuggestions.data.communities || []).find((circle) => circle.id === sugCircle.data.id);
    assert.ok(row, "the joinable Circle is still suggested");
    assert.equal(typeof row.member_count, "number");
    assert.ok(row.post_count >= 1, "post_count is still priced for shortlisted rows");
  });
}


// ── Platform audit fixes (2027-01-02): three gaps found by tracing
// operations end to end. (1) Comments had no idempotency key — posts and
// chat messages dedupe retries by client_id, comments did not, so a lost
// response + manual retry double-posted. (2) Community member_count was
// computed per row on the directory's hot path; it is now a maintained
// column like follower_count. (3) Profile counts ran two COUNT(*) queries
// per load; following_count joins follower_count as a maintained column.
{
  const cidViewer = makeUser("cid_viewer");
  const cidOwner = makeUser("cid_owner");
  const cidPost = await createPost(cidOwner, `cid post ${suffix}`, null, undefined);
  const cidPayload = { content: `retry-safe ${suffix}`, client_id: `cidreplay${suffix}` };
  const firstComment = await api(`/api/posts/${cidPost.data.id}/comments`, { method: "POST", body: cidPayload }, cidViewer.cookie);
  if (firstComment.data.comment?.id) created.comments.push(firstComment.data.comment.id);
  const replayComment = await api(`/api/posts/${cidPost.data.id}/comments`, { method: "POST", body: cidPayload }, cidViewer.cookie);
  const cidList = await api(`/api/posts/${cidPost.data.id}/comments`, {}, cidViewer.cookie);
  check("a retried comment submission dedupes by client_id (no double-post on a lost response)", () => {
    assert.equal(firstComment.status, 201, JSON.stringify(firstComment.data));
    assert.equal(replayComment.status, 201, JSON.stringify(replayComment.data));
    assert.equal(replayComment.data.comment?.id, firstComment.data.comment?.id, "the replay returns the original comment");
    const copies = (cidList.data.comments || []).filter((comment) => comment.id === firstComment.data.comment?.id);
    assert.equal(copies.length, 1, "exactly one comment row exists");
  });
  check("the comments sheet sends a stable client_id per draft", () => {
    const sheet = readFileSync(new URL("../src/components/CommentsSheet.tsx", import.meta.url), "utf8");
    assert.ok(sheet.includes("client_id"), "the sheet attaches the idempotency key to sends");
  });

  const mcOwner = makeUser("mc_owner");
  const mcMember = makeUser("mc_member");
  const mcCircle = await createCircle(mcOwner, `Mc-${suffix}`, "public", "open");
  const mcId = mcCircle.data.id;
  const mcCountOf = () => {
    const d = db();
    try {
      return d.prepare("SELECT member_count FROM communities WHERE id = ?").get(mcId)?.member_count;
    } finally {
      d.close();
    }
  };
  check("community member_count is maintained from creation (owner row counts)", () => {
    assert.equal(mcCountOf(), 1);
  });
  await api(`/api/communities/${mcId}/join`, { method: "POST", body: { action: "join" } }, mcMember.cookie);
  check("...and on join", () => {
    assert.equal(mcCountOf(), 2);
  });
  const mcDirectory = await api(`/api/communities?scope=mine`, {}, mcOwner.cookie);
  check("the directory serves the maintained column", () => {
    const row = (mcDirectory.data.communities || []).find((circle) => circle.id === mcId);
    assert.equal(row?.member_count, 2);
  });
  await api(`/api/communities/${mcId}/join`, { method: "POST", body: { action: "leave" } }, mcMember.cookie);
  check("...and on leave", () => {
    assert.equal(mcCountOf(), 1);
  });

  const pfFan = makeUser("pf_fan");
  const pfTarget = makeUser("pf_target");
  await api(`/api/users/${pfTarget.username}/follow`, { method: "POST" }, pfFan.cookie);
  const pfCounts = () => {
    const d = db();
    try {
      return {
        following: d.prepare("SELECT following_count FROM users WHERE id = ?").get(pfFan.id)?.following_count,
        followers: d.prepare("SELECT follower_count FROM users WHERE id = ?").get(pfTarget.id)?.follower_count,
      };
    } finally {
      d.close();
    }
  };
  check("following_count is maintained alongside follower_count", () => {
    const counts = pfCounts();
    assert.equal(counts.following, 1);
    assert.equal(counts.followers, 1);
  });
  const pfTargetProfile = await api(`/api/users/${pfTarget.username}`, {}, pfFan.cookie);
  const pfFanProfile = await api(`/api/users/${pfFan.username}`, {}, pfFan.cookie);
  check("profile counts read the maintained columns", () => {
    assert.equal(pfTargetProfile.data.profile?.followers_count, 1);
    assert.equal(pfFanProfile.data.profile?.following_count, 1);
  });
}

console.log(`\n${checks - failures}/${checks} Circle checks passed`);
if (failures) process.exitCode = 1;
