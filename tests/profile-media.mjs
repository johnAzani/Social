// "See all my uploaded media" — the profile gallery, proven end to end.
//
// The ledger already existed (`media_assets`: uploader, surface, mime, size,
// duration, timestamp) and the only reader was the admin storage monitor. So
// the feature is mostly a question of WHO MAY SEE WHAT, and that is the part
// worth testing hard: a gallery is a new door onto old bytes, and the doors it
// must not open are the interesting ones.
//
// The line this suite holds:
//   * your own profile lists EVERYTHING you uploaded, and says which items only
//     you can see — chat attachments, store deliverables, and (the sharp one)
//     voice notes recorded in a chat, which carry `purpose='voice'` that the
//     byte gate at /api/media/:id does NOT gate. Nothing but this query stands
//     between a chat voice note and the open web;
//   * everybody else sees only what is publicly on the platform RIGHT NOW — a
//     live post, an unexpired story, the current profile images. Not deleted
//     posts, not expired stories, not superseded avatars, not ad creatives;
//   * a private account's gallery is for accepted followers, mirroring the rule
//     the feed applies to its posts; a blocked viewer and a suspended account
//     are told why, rather than shown an empty grid that reads as "no uploads";
//   * a video carries its validated tiny frame into the gallery, including Data
//     Saver, without making the grid download the full clip.
//
// Layers: the pure formatters as units, the route against the live server with
// fixtures written to the database the server is actually using, the real
// MediaGallery mounted in a real DOM (rule 9 — the layer a finger meets), and
// source pins for the wiring.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { register } from "node:module";
import { readFile } from "node:fs/promises";

register("./lib/tsx-loader.mjs", import.meta.url);

const BASE = process.env.KORA_BASE || "http://127.0.0.1:3000";
const { openTestDb } = await import("./lib/testdb.mjs");
const { createDom } = await import("./lib/dom.mjs");
const { formatBytes, formatDuration, formatAgo, kindOfMime, surfaceLabel } = await import(
  "../src/lib/media-format.ts"
);

let checks = 0;
let failures = 0;
const check = async (label, fn) => {
  checks += 1;
  try {
    await fn();
    console.log(`  ok  ${label}`);
  } catch (err) {
    failures += 1;
    console.log(`  FAIL  ${label}\n        ${String(err.message).split("\n").slice(0, 14).join("\n        ")}`);
  }
};

// ── Fixtures, in the database the running server reads ──────────────────────
const created = {
  users: [], assets: [], posts: [], stories: [], conversations: [], messages: [],
  follows: [], blocks: [], closeFriends: [], stores: [], products: [], campaigns: [],
};
const rid = (prefix) => `${prefix}_${crypto.randomBytes(9).toString("hex")}`;
const db = () => openTestDb();

function makeUser(prefix, { isPrivate = 0 } = {}) {
  const d = db();
  try {
    const now = Date.now();
    const id = rid("usr");
    const username = `${prefix}_${crypto.randomBytes(3).toString("hex")}`;
    const salt = crypto.randomBytes(16).toString("hex");
    const hash = `${salt}:${crypto.scryptSync(crypto.randomBytes(24).toString("hex"), salt, 64).toString("hex")}`;
    d.prepare(
      `INSERT INTO users (id, username, email, password_hash, display_name, role, is_private, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'user', ?, ?, ?)`
    ).run(id, username, `${username}@example.test`, hash, username, isPrivate, now, now);
    const rawToken = crypto.randomBytes(32).toString("hex");
    d.prepare(
      `INSERT INTO sessions (id, user_id, token_hash, user_agent, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)`
    ).run(rid("ses"), id, crypto.createHash("sha256").update(rawToken).digest("hex"), "profile-media-test", now + 86_400_000, now);
    created.users.push(id);
    return { id, username, cookie: `kora_session=${rawToken}` };
  } finally {
    d.close();
  }
}

function makeAsset({ uploader, purpose, mime, size = 120_000, createdAt = Date.now(), duration = 0, lqip = "" }) {
  const d = db();
  try {
    const id = rid("med");
    d.prepare(
      `INSERT INTO media_assets (id, uploader_id, filename, mime_type, size_bytes, storage_path, purpose, content_hash, duration_ms, lqip, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, uploader, `${id}.${mime.split("/")[1] || "bin"}`, mime, size, `uploads/${id}`, purpose, "", duration, lqip, createdAt);
    created.assets.push(id);
    return id;
  } finally {
    d.close();
  }
}

function attachToPost(authorId, assetId, mime) {
  const d = db();
  try {
    const id = rid("pst");
    const now = Date.now();
    d.prepare(
      `INSERT INTO posts (id, author_id, content, post_type, media_url, media_mime, media_alt, created_at, updated_at)
       VALUES (?, ?, 'fixture', 'photo', ?, ?, '', ?, ?)`
    ).run(id, authorId, `/api/media/${assetId}`, mime, now, now);
    created.posts.push(id);
    return id;
  } finally {
    d.close();
  }
}

function attachToStory(authorId, assetId, mime, expiresAt, audience = "all") {
  const d = db();
  try {
    const id = rid("sty");
    d.prepare(
      `INSERT INTO stories (id, author_id, content, media_url, media_mime, bg_color, audience, expires_at, created_at)
       VALUES (?, ?, '', ?, ?, '#6366f1', ?, ?, ?)`
    ).run(id, authorId, `/api/media/${assetId}`, mime, audience, expiresAt, Date.now());
    created.stories.push(id);
    return id;
  } finally {
    d.close();
  }
}

function attachToChat(senderId, assetId, mime) {
  const d = db();
  try {
    const conv = rid("cnv");
    const now = Date.now();
    d.prepare(`INSERT INTO conversations (id, created_at, updated_at) VALUES (?, ?, ?)`).run(conv, now, now);
    d.prepare(`INSERT INTO conversation_members (conversation_id, user_id, last_read_at) VALUES (?, ?, 0)`).run(conv, senderId);
    const msg = rid("msg");
    d.prepare(
      `INSERT INTO messages (id, conversation_id, sender_id, content, media_url, media_mime, created_at)
       VALUES (?, ?, ?, '', ?, ?, ?)`
    ).run(msg, conv, senderId, `/api/media/${assetId}`, mime, now);
    created.conversations.push(conv);
    created.messages.push(msg);
    return msg;
  } finally {
    d.close();
  }
}

function setProfileImage(userId, field, assetId) {
  const d = db();
  try {
    d.prepare(`UPDATE users SET ${field} = ? WHERE id = ?`).run(`/api/media/${assetId}`, userId);
  } finally {
    d.close();
  }
}

function attachToStore(ownerId, assetId) {
  const d = db();
  try {
    const now = Date.now();
    const store = rid("sto");
    d.prepare(
      `INSERT INTO stores (id, owner_id, handle, name, description, created_at, updated_at) VALUES (?, ?, ?, 'Fixture', '', ?, ?)`
    ).run(store, ownerId, `h_${crypto.randomBytes(4).toString("hex")}`, now, now);
    const product = rid("prd");
    d.prepare(
      `INSERT INTO store_products (id, store_id, seller_id, title, description, price_cents, delivery_type, file_media_id, delivery_link, active, created_at, updated_at)
       VALUES (?, ?, ?, 'Fixture', '', 500, 'file', ?, '', 1, ?, ?)`
    ).run(product, store, ownerId, assetId, now, now);
    created.stores.push(store);
    created.products.push(product);
  } finally {
    d.close();
  }
}

function attachToAd(assetId) {
  const d = db();
  try {
    const id = rid("cmp");
    const now = Date.now();
    d.prepare(
      `INSERT INTO ad_campaigns (id, advertiser_name, format, creative_type, creative_url, created_at, updated_at)
       VALUES (?, 'Fixture', 'video_preroll', 'video', ?, ?, ?)`
    ).run(id, `/api/media/${assetId}`, now, now);
    created.campaigns.push(id);
  } finally {
    d.close();
  }
}

function follow(followerId, followingId) {
  const d = db();
  try {
    d.prepare(`INSERT INTO follows (follower_id, following_id, created_at) VALUES (?, ?, ?)`).run(followerId, followingId, Date.now());
    created.follows.push([followerId, followingId]);
  } finally {
    d.close();
  }
}

function addCloseFriend(authorId, friendId) {
  const d = db();
  try {
    d.prepare("INSERT INTO close_friends (user_id, friend_id, created_at) VALUES (?, ?, ?)").run(authorId, friendId, Date.now());
    created.closeFriends.push([authorId, friendId]);
  } finally {
    d.close();
  }
}

function block(blockerId, blockedId) {
  const d = db();
  try {
    d.prepare(`INSERT INTO blocked_users (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)`).run(blockerId, blockedId, Date.now());
    created.blocks.push([blockerId, blockedId]);
  } finally {
    d.close();
  }
}

async function api(path, cookie = "") {
  const res = await fetch(`${BASE}${path}`, { headers: cookie ? { cookie } : {} });
  const text = await res.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text.slice(0, 200) };
  }
  return { status: res.status, data };
}

const media = (username, qs = "", cookie = "") =>
  api(`/api/users/${encodeURIComponent(username)}/media${qs}`, cookie);
const ids = (body) => (body.items || []).map((i) => i.id);

// ── The world this suite asks questions about ───────────────────────────────
const owner = makeUser("ada");
const stranger = makeUser("bob");
const privateOwner = makeUser("dee", { isPrivate: 1 });
const follower = makeUser("cid");
const blockedViewer = makeUser("eve");
const ownerBlockedViewer = makeUser("frank");
const storyFollower = makeUser("storyfollow");
const closeFriend = makeUser("closefriend");
follow(follower.id, privateOwner.id);
follow(storyFollower.id, owner.id);
follow(closeFriend.id, owner.id);
addCloseFriend(owner.id, closeFriend.id);
block(owner.id, blockedViewer.id);
block(ownerBlockedViewer.id, owner.id);

const now = Date.now();
const VIDEO_FRAME = "data:image/jpeg;base64,QUJDREVGR0g=";
const A = {};
// Public: attached to something the whole platform can already see.
A.postPhoto = makeAsset({ uploader: owner.id, purpose: "post", mime: "image/jpeg", size: 200_000, createdAt: now - 60_000 });
attachToPost(owner.id, A.postPhoto, "image/jpeg");
A.postVideo = makeAsset({ uploader: owner.id, purpose: "post", mime: "video/mp4", size: 4_000_000, duration: 15_000, lqip: VIDEO_FRAME, createdAt: now - 120_000 });
attachToPost(owner.id, A.postVideo, "video/mp4");
// The screenshot state: the media asset has been uploaded from the status
// picker, but the author has not tapped Publish, so there is no stories row.
A.selectedStoryVideo = makeAsset({ uploader: owner.id, purpose: "story", mime: "video/mp4", size: 1_200_000, duration: 64_000, lqip: VIDEO_FRAME, createdAt: now - 90_000 });
A.postVoice = makeAsset({ uploader: owner.id, purpose: "voice", mime: "audio/mpeg", size: 90_000, duration: 22_000, createdAt: now - 180_000 });
attachToPost(owner.id, A.postVoice, "audio/mpeg");
A.liveStory = makeAsset({ uploader: owner.id, purpose: "story", mime: "image/jpeg", size: 150_000, createdAt: now - 240_000 });
attachToStory(owner.id, A.liveStory, "image/jpeg", now + 3_600_000, "all");
A.closeStory = makeAsset({ uploader: owner.id, purpose: "story", mime: "image/jpeg", size: 140_000, createdAt: now - 250_000 });
attachToStory(owner.id, A.closeStory, "image/jpeg", now + 3_600_000, "close");
A.currentAvatar = makeAsset({ uploader: owner.id, purpose: "avatar", mime: "image/jpeg", size: 80_000, createdAt: now - 300_000 });
setProfileImage(owner.id, "avatar_url", A.currentAvatar);
A.coverPhoto = makeAsset({ uploader: owner.id, purpose: "cover", mime: "image/jpeg", size: 320_000, createdAt: now - 360_000 });
setProfileImage(owner.id, "cover_url", A.coverPhoto);

// Owner-only: private surfaces, and public surfaces that are no longer public.
A.chatPhoto = makeAsset({ uploader: owner.id, purpose: "chat", mime: "image/jpeg", size: 110_000, createdAt: now - 420_000 });
attachToChat(owner.id, A.chatPhoto, "image/jpeg");
A.chatVoice = makeAsset({ uploader: owner.id, purpose: "voice", mime: "audio/webm", size: 40_000, duration: 8_000, createdAt: now - 480_000 });
attachToChat(owner.id, A.chatVoice, "audio/webm");
A.storeFile = makeAsset({ uploader: owner.id, purpose: "store", mime: "application/pdf", size: 900_000, createdAt: now - 540_000 });
attachToStore(owner.id, A.storeFile);
A.expiredStory = makeAsset({ uploader: owner.id, purpose: "story", mime: "image/jpeg", size: 130_000, createdAt: now - 600_000 });
attachToStory(owner.id, A.expiredStory, "image/jpeg", now - 1_000);
A.oldAvatar = makeAsset({ uploader: owner.id, purpose: "avatar", mime: "image/jpeg", size: 70_000, createdAt: now - 660_000 });
A.orphanPost = makeAsset({ uploader: owner.id, purpose: "post", mime: "image/png", size: 250_000, createdAt: now - 720_000 });
A.adCreative = makeAsset({ uploader: owner.id, purpose: "ad", mime: "video/mp4", size: 2_500_000, duration: 20_000, lqip: "data:image/svg+xml;base64,PHN2Zy8+", createdAt: now - 780_000 });
attachToAd(A.adCreative);

const OWNER_ALL = Object.values(A);
const PUBLIC_NOW = [A.postPhoto, A.postVideo, A.postVoice, A.currentAvatar, A.coverPhoto];
const STORY_FOLLOWER_NOW = [...PUBLIC_NOW, A.liveStory];
const CLOSE_FRIEND_NOW = [...STORY_FOLLOWER_NOW, A.closeStory];
const PRIVATE_ONLY = [A.chatPhoto, A.chatVoice, A.storeFile];

const privatePostAsset = makeAsset({ uploader: privateOwner.id, purpose: "post", mime: "image/jpeg", createdAt: now - 30_000 });
attachToPost(privateOwner.id, privatePostAsset, "image/jpeg");

// The edge that makes the gated-surface clause load-bearing: an upload whose
// BYTES /api/media/:id refuses to serve to anybody but its owner (and a chat
// participant), sitting in a place the public query counts as "on show" — here,
// the account's own cover photo. Listed publicly it would be a tile that cannot
// load: a broken square where a person expects their photo.
const edgeOwner = makeUser("fay");
const E = {};
E.postPhoto = makeAsset({ uploader: edgeOwner.id, purpose: "post", mime: "image/jpeg", createdAt: now - 20_000 });
attachToPost(edgeOwner.id, E.postPhoto, "image/jpeg");
E.gatedCover = makeAsset({ uploader: edgeOwner.id, purpose: "chat", mime: "image/jpeg", createdAt: now - 25_000 });
setProfileImage(edgeOwner.id, "cover_url", E.gatedCover);

try {
  // ══ The formatters, as units ══════════════════════════════════════════════
  await check("sizes and lengths are said in words a person recognises", () => {
    assert.equal(formatBytes(0), "0 B");
    assert.equal(formatBytes(512), "512 B");
    assert.equal(formatBytes(1536), "1.5 KB");
    assert.equal(formatBytes(839_680), "820 KB");
    assert.equal(formatBytes(431_932_416), "412 MB");
    assert.equal(formatDuration(0), "");
    assert.equal(formatDuration(14_000), "0:14");
    assert.equal(formatDuration(185_000), "3:05");
    assert.equal(formatDuration(3_723_000), "1:02:03");
    assert.equal(kindOfMime("image/jpeg"), "image");
    assert.equal(kindOfMime("video/mp4"), "video");
    assert.equal(kindOfMime("audio/webm"), "audio");
    assert.equal(kindOfMime("application/pdf"), "file");
    assert.equal(kindOfMime(""), "file");
    assert.equal(surfaceLabel("avatar"), "Profile photo");
    assert.equal(surfaceLabel(""), "Upload");
    assert.match(formatAgo(now - 5 * 60_000, now), /^5m$/);
    assert.match(formatAgo(now - 3 * 3_600_000, now), /^3h$/);
    assert.match(formatAgo(now - 40 * 86_400_000, now), /\d{4}/); // old enough to be a date
  });

  // ══ The route, against the live server ════════════════════════════════════
  let mine = null;
  await check("your own profile lists every upload you have ever made", async () => {
    const res = await media(owner.username, "", owner.cookie);
    assert.equal(res.status, 200, JSON.stringify(res.data).slice(0, 200));
    mine = res.data;
    assert.equal(mine.scope, "self");
    assert.equal(mine.restricted, null);
    assert.deepEqual(ids(mine).sort(), [...OWNER_ALL].sort(), "the owner's grid is missing uploads");
    assert.equal(mine.totals.items, OWNER_ALL.length);
    const selectedStatusVideo = mine.items.find((item) => item.id === A.selectedStoryVideo);
    assert.equal(selectedStatusVideo?.lqip, VIDEO_FRAME, "the owner gallery needs the selected status video's saved frame before a story row exists");
    assert.equal(selectedStatusVideo?.surface, "Story");
    assert.equal(selectedStatusVideo?.detached, true, "an uploaded-but-unpublished status asset is correctly marked Not in use");
    assert.equal(mine.items.find((item) => item.id === A.postPhoto)?.lqip, "", "unused image placeholders should not bloat the gallery response");
    assert.equal(mine.items.find((item) => item.id === A.adCreative)?.lqip, "", "an unsafe legacy thumbnail must be normalized before it reaches an img/poster");
    const expectedBytes = mine.items.reduce((sum, i) => sum + i.size_bytes, 0);
    assert.equal(mine.totals.bytes, expectedBytes, "the storage figure must be the sum of what is listed");
    assert.equal(
      mine.totals.by_kind.reduce((s, k) => s + k.items, 0),
      mine.totals.items,
      "the per-kind counts must add up to the total"
    );
  });

  await check("private uploads are flagged on your own profile, not hidden from you", () => {
    const byId = new Map(mine.items.map((i) => [i.id, i]));
    for (const id of PRIVATE_ONLY) {
      assert.equal(byId.get(id)?.private, true, `${id} should be marked only-you`);
    }
    for (const id of PUBLIC_NOW) {
      assert.equal(byId.get(id)?.private, false, `${id} is public and must not be badged private`);
    }
  });

  await check("a voice note recorded in a chat is private even though its bytes are not gated", async () => {
    // /api/media/:id gates `chat` and `store` only. A chat voice note is
    // uploaded with purpose='voice', so the byte gate waves it through: this
    // query is the only thing keeping it off somebody else's screen.
    const byId = new Map(mine.items.map((i) => [i.id, i]));
    assert.equal(byId.get(A.chatVoice)?.purpose, "voice");
    assert.equal(byId.get(A.chatVoice)?.private, true, "the owner must see it marked only-you");
    const res = await media(owner.username, "", stranger.cookie);
    assert.ok(!ids(res.data).includes(A.chatVoice), "a chat voice note leaked into a stranger's view");
    assert.ok(ids(res.data).includes(A.postVoice), "a voice note attached to a POST is public and must stay visible");
  });

  let theirs = null;
  await check("a stranger sees only what is publicly on the platform right now", async () => {
    const res = await media(owner.username, "", stranger.cookie);
    assert.equal(res.status, 200);
    theirs = res.data;
    assert.equal(theirs.scope, "public");
    assert.deepEqual(ids(theirs).sort(), [...PUBLIC_NOW].sort());
    assert.equal(theirs.items.find((item) => item.id === A.postVideo)?.lqip, VIDEO_FRAME, "a visible video keeps its safe thumbnail in public galleries too");
    assert.ok(theirs.items.every((i) => i.private === false), "nothing in a public view may be badged private");
    assert.equal(theirs.totals.items, PUBLIC_NOW.length, "the public total must count only what is listed");
  });

  await check("anonymous sees the same public set, and no more", async () => {
    const res = await media(owner.username);
    assert.equal(res.status, 200);
    assert.deepEqual(ids(res.data).sort(), [...PUBLIC_NOW].sort());
  });

  await check("story media in a profile gallery follows follower and close-friends audiences", async () => {
    const followerGallery = await media(owner.username, "", storyFollower.cookie);
    assert.deepEqual(ids(followerGallery.data).sort(), [...STORY_FOLLOWER_NOW].sort());
    const closeGallery = await media(owner.username, "", closeFriend.cookie);
    assert.deepEqual(ids(closeGallery.data).sort(), [...CLOSE_FRIEND_NOW].sort());
    assert.ok(!ids(theirs).includes(A.liveStory), "a non-follower must not get an all-audience story through the gallery");
    assert.ok(!ids(followerGallery.data).includes(A.closeStory), "following alone must not reveal a close-friends story");
  });

  await check("deleted posts, expired stories, replaced photos and ad creatives stay with their owner", async () => {
    const publicIds = ids(theirs);
    for (const [label, id] of [
      ["a post that was deleted", A.orphanPost],
      ["a story that expired", A.expiredStory],
      ["a profile photo that was replaced", A.oldAvatar],
      ["an ad creative", A.adCreative],
    ]) {
      assert.ok(!publicIds.includes(id), `${label} is visible on a public profile`);
      assert.ok(ids(mine).includes(id), `${label} vanished from the owner's own gallery`);
    }
  });

  await check("the owner is told why an item is no longer on show", () => {
    const byId = new Map(mine.items.map((i) => [i.id, i]));
    assert.equal(byId.get(A.expiredStory)?.expired_story, true);
    assert.equal(byId.get(A.expiredStory)?.detached, false, "an expired story already says so; it need not also say 'not in use'");
    assert.equal(byId.get(A.oldAvatar)?.detached, true);
    assert.equal(byId.get(A.orphanPost)?.detached, true);
    assert.equal(byId.get(A.adCreative)?.detached, false, "a creative still attached to a campaign is in use");
    assert.equal(byId.get(A.storeFile)?.surface, "Store product");
    assert.equal(byId.get(A.postVideo)?.duration_ms, 15_000);
    assert.equal(byId.get(A.postPhoto)?.url, `/api/media/${A.postPhoto}`, "each item must carry the gated byte URL");
    assert.equal(byId.get(A.postPhoto)?.kind, "image");
  });

  await check("a private account's gallery is for its accepted followers", async () => {
    const asStranger = await media(privateOwner.username, "", stranger.cookie);
    assert.equal(asStranger.data.restricted, "private", "a private account must say so, not show an empty grid");
    assert.deepEqual(ids(asStranger.data), []);
    const asAnon = await media(privateOwner.username);
    assert.equal(asAnon.data.restricted, "private");
    const asFollower = await media(privateOwner.username, "", follower.cookie);
    assert.equal(asFollower.data.restricted, null);
    assert.deepEqual(ids(asFollower.data), [privatePostAsset]);
    const asSelf = await media(privateOwner.username, "", privateOwner.cookie);
    assert.equal(asSelf.data.scope, "self");
    assert.deepEqual(ids(asSelf.data), [privatePostAsset]);
  });

  await check("a block in either direction hides the profile gallery", async () => {
    const blockedByOwner = await media(owner.username, "", blockedViewer.cookie);
    assert.equal(blockedByOwner.data.restricted, "blocked");
    assert.deepEqual(ids(blockedByOwner.data), []);
    const ownerBlockedByViewer = await media(owner.username, "", ownerBlockedViewer.cookie);
    assert.equal(ownerBlockedByViewer.data.restricted, "blocked");
    assert.deepEqual(ids(ownerBlockedByViewer.data), []);
  });

  await check("an upload whose bytes are gated is never listed publicly, even as the profile's own cover", async () => {
    const asSelf = await media(edgeOwner.username, "", edgeOwner.cookie);
    assert.deepEqual(ids(asSelf.data).sort(), [E.postPhoto, E.gatedCover].sort(), "the owner must see both");
    const gated = asSelf.data.items.find((i) => i.id === E.gatedCover);
    assert.equal(gated.private, true, "a chat-surface upload is only-yours even while it is the cover");
    assert.equal(gated.surface, "Chat attachment");

    const asStranger = await media(edgeOwner.username, "", stranger.cookie);
    assert.deepEqual(ids(asStranger.data), [E.postPhoto], "a gated upload was listed for somebody who cannot load its bytes");
  });

  await check("filters narrow the grid without moving the totals above it", async () => {
    const images = await media(owner.username, "?kind=image", owner.cookie);
    assert.ok(images.data.items.length > 0);
    assert.ok(images.data.items.every((i) => i.kind === "image"), "kind=image returned something else");
    assert.equal(images.data.totals.items, OWNER_ALL.length, "the header must keep describing the whole collection");

    const files = await media(owner.username, "?kind=file", owner.cookie);
    assert.deepEqual(ids(files.data), [A.storeFile]);

    const posts = await media(owner.username, "?surface=post", owner.cookie);
    assert.deepEqual(ids(posts.data).sort(), [A.postPhoto, A.postVideo, A.orphanPost].sort());

    const privates = await media(owner.username, "?visibility=private", owner.cookie);
    assert.deepEqual(ids(privates.data).sort(), [...PRIVATE_ONLY].sort());

    // A stranger asking for somebody else's private uploads gets exactly what
    // they would have got without asking: the parameter is not a lever on
    // another account, and the answer does not change shape because of it.
    const snooped = await media(owner.username, "?visibility=private", stranger.cookie);
    assert.deepEqual(ids(snooped.data).sort(), [...PUBLIC_NOW].sort(), "visibility=private changed what a stranger sees");
    assert.equal(snooped.data.scope, "public");
  });

  await check("pages are cursor-stable when a new upload lands mid-scroll", async () => {
    const pager = makeUser("pag");
    const stamps = [];
    for (let i = 0; i < 30; i += 1) {
      const at = now - (i + 1) * 60_000;
      stamps.push(at);
      makeAsset({ uploader: pager.id, purpose: "post", mime: "image/jpeg", createdAt: at });
    }
    const page1 = await media(pager.username, "", pager.cookie);
    assert.equal(page1.data.items.length, 24, "a page should hold 24 tiles");
    assert.ok(page1.data.next_cursor, "there are more uploads, so there must be a cursor");

    // Somebody uploads while the reader is mid-scroll.
    const fresh = makeAsset({ uploader: pager.id, purpose: "post", mime: "image/jpeg", createdAt: now + 5_000 });
    const page2 = await media(pager.username, `?cursor=${encodeURIComponent(page1.data.next_cursor)}`, pager.cookie);
    assert.equal(page2.data.items.length, 6, "page two must hold the six that were left");
    assert.equal(page2.data.next_cursor, null);
    const seen = new Set(ids(page1.data));
    for (const id of ids(page2.data)) {
      assert.ok(!seen.has(id), `${id} appeared on both pages`);
    }
    assert.ok(!ids(page2.data).includes(fresh), "a newer upload must not be appended to an older page");
    assert.equal(page2.data.totals.items, 31, "the total counts the new upload even though the page does not");
  });

  await check("a profile that does not exist is a 404, not an empty gallery", async () => {
    const res = await media("nobody_here_at_all");
    assert.equal(res.status, 404);
  });

  // ══ The real component, in a real DOM ═════════════════════════════════════
  const dom = await createDom();
  const { React } = dom;
  const { default: MediaGallery } = await import("../src/components/MediaGallery.tsx");

  const item = (over = {}) => ({
    id: "m1", url: "/api/media/m1", kind: "image", mime_type: "image/jpeg", lqip: "", filename: "beach.jpg",
    size_bytes: 1_500_000, duration_ms: 0, purpose: "post", surface: "Post", created_at: now - 3_600_000,
    private: false, expired_story: false, detached: false, ...over,
  });
  const DOM_ITEMS = [
    item(),
    item({ id: "m2", url: "/api/media/m2", kind: "video", mime_type: "video/mp4", lqip: VIDEO_FRAME, filename: "clip.mp4", size_bytes: 4_000_000, duration_ms: 64_000, purpose: "story", surface: "Story", detached: true }),
    item({ id: "m3", url: "/api/media/m3", kind: "audio", mime_type: "audio/webm", filename: "note.weba", size_bytes: 40_000, duration_ms: 8_000, purpose: "chat", surface: "Chat attachment", private: true }),
    item({ id: "m4", url: "/api/media/m4", kind: "file", mime_type: "application/pdf", filename: "guide.pdf", size_bytes: 900_000, purpose: "store", surface: "Store product", private: true }),
    item({ id: "m5", url: "/api/media/m5", purpose: "avatar", surface: "Profile photo", size_bytes: 70_000, detached: true }),
  ];
  const DOM_TOTALS = {
    items: DOM_ITEMS.length,
    bytes: DOM_ITEMS.reduce((s, i) => s + i.size_bytes, 0),
    by_kind: [
      { kind: "image", items: 2, bytes: 1_570_000 },
      { kind: "video", items: 1, bytes: 4_000_000 },
      { kind: "audio", items: 1, bytes: 40_000 },
      { kind: "file", items: 1, bytes: 900_000 },
    ],
  };
  const baseProps = {
    items: DOM_ITEMS, totals: DOM_TOTALS, scope: "self", restricted: null, loading: false,
    loadingMore: false, failed: null, nextCursor: null, filter: "", visibility: "",
    dataSaver: true, ownerName: "Ada", onFilter: () => {}, onVisibility: () => {},
    onLoadMore: () => {}, onRetry: () => {},
  };
  const mountGallery = async (over = {}) => dom.mount(React.createElement(MediaGallery, { ...baseProps, ...over }));

  await check("the grid renders one tile per upload, shaped by what it is", async () => {
    const view = await mountGallery();
    const tiles = view.qa("[data-media-tile]");
    assert.equal(tiles.length, DOM_ITEMS.length);
    assert.deepEqual(tiles.map((t) => t.getAttribute("data-kind")), ["image", "video", "audio", "file", "image"]);
    assert.ok(view.q('[data-media-tile="m1"] img'), "a photo tile must draw the photo");
    assert.equal(view.q('[data-media-tile="m1"] img').getAttribute("loading"), "lazy", "a grid of eager full-size uploads would eat a phone's data budget");
    const videoTile = view.q('[data-media-tile="m2"]');
    const videoFrame = videoTile.querySelector("img[data-media-video-preview]");
    assert.ok(videoFrame, "Data Saver should still show a video's tiny saved frame");
    assert.equal(videoFrame.getAttribute("src"), VIDEO_FRAME, "the gallery should use the uploaded video's own thumbnail");
    assert.match(videoTile.textContent, /Not in use/, "an uploaded but unpublished status video keeps its honest label");
    assert.equal(videoTile.querySelector("video"), null, "Data Saver must not fetch the full clip just to paint a tile");
    assert.match(videoTile.textContent, /1:04/, "a video tile shows its length");
    assert.match(view.q("[data-media-storage]").textContent, /5 items/);
    assert.match(view.q("[data-media-storage]").textContent, new RegExp(formatBytes(DOM_TOTALS.bytes).replace(".", "\\.")));
    await view.unmount();
  });

  await check("regular video tiles use the saved frame as their poster while loading metadata", async () => {
    const view = await mountGallery({ dataSaver: false });
    const video = view.q('[data-media-tile="m2"] video');
    assert.ok(video, "non-data-saver users keep the inline video tile");
    assert.equal(video.getAttribute("poster"), VIDEO_FRAME, "the still preview should appear before the video element paints");
    assert.equal(video.getAttribute("preload"), "metadata", "the gallery should not change to eagerly loading full video bytes");
    await view.unmount();
  });

  await check("a private upload says Only you — and only on your own profile", async () => {
    const mine2 = await mountGallery();
    assert.match(mine2.q('[data-media-tile="m3"]').textContent, /You/, "the chat voice note must be badged");
    assert.match(mine2.q('[data-media-tile="m5"]').textContent, /Not in use/, "an orphan must be labelled, not left mysterious");
    assert.ok(mine2.q('[data-media-chip="private"]'), "your own profile offers the only-you filter");
    await mine2.unmount();

    const publicItems = DOM_ITEMS.filter((i) => !i.private).map((i) => ({ ...i, private: false, detached: false }));
    const theirs2 = await mountGallery({
      scope: "public",
      items: publicItems,
      totals: { ...DOM_TOTALS, items: publicItems.length },
      ownerName: "Ada",
    });
    assert.ok(!theirs2.q('[data-media-chip="private"]'), "a public profile must not offer a private filter");
    assert.ok(!/Only you/i.test(theirs2.text), "a public gallery must not talk about only-you items");
    await theirs2.unmount();
  });

  await check("tapping a tile opens the viewer; the photo holds it open; the backdrop closes it", async () => {
    const view = await mountGallery();
    await dom.tap(view.q('[data-media-tile="m1"]'));
    const viewer = view.q("[data-media-viewer]");
    assert.ok(viewer, "tapping a tile must open the viewer");
    const img = viewer.querySelector("img");
    assert.ok(img, "the viewer must show the photo");
    assert.equal(img.getAttribute("src"), "/api/media/m1");
    await dom.tap(img);
    assert.ok(view.q("[data-media-viewer]"), "a tap on the photo itself must not close the viewer");
    await dom.tap(view.q("[data-media-viewer]"));
    assert.ok(!view.q("[data-media-viewer]"), "a tap on the backdrop must close it");
    await view.unmount();
  });

  await check("audio and files open into something you can actually use", async () => {
    const view = await mountGallery();
    await dom.tap(view.q('[data-media-tile="m3"]'));
    const audio = view.q("[data-media-viewer] audio");
    assert.ok(audio, "a voice note must open into a player");
    assert.equal(audio.getAttribute("src"), "/api/media/m3");
    assert.match(view.q("[data-media-viewer]").textContent, /Only you can see this/);
    await dom.tap(view.q('[data-media-viewer] button[aria-label="Close media"]'));
    assert.ok(!view.q("[data-media-viewer]"), "the close button must close it");

    await dom.tap(view.q('[data-media-tile="m4"]'));
    const link = view.q('[data-media-viewer] a[download]');
    assert.ok(link, "a store file must offer a download");
    assert.equal(link.getAttribute("href"), "/api/media/m4");
    await view.unmount();
  });

  await check("the chips ask for a filter instead of filtering in the browser", async () => {
    const asked = [];
    const view = await mountGallery({ onFilter: (k) => asked.push(k) });
    await dom.tap(view.q('[data-media-chip="video"]'));
    assert.deepEqual(asked, ["video"], "the chip must hand the filter to the shell, which owns the fetch");
    const privacyAsked = [];
    await view.unmount();
    const view2 = await mountGallery({ onVisibility: (v) => privacyAsked.push(v) });
    await dom.tap(view2.q('[data-media-chip="private"]'));
    assert.deepEqual(privacyAsked, ["private"]);
    await view2.unmount();
  });

  await check("a gallery that is not allowed says why, instead of showing nothing", async () => {
    const view = await mountGallery({ items: [], restricted: "private", totals: { items: 0, bytes: 0, by_kind: [] } });
    assert.ok(!view.q("[data-media-grid]"), "a restricted profile must not render a grid");
    assert.match(view.q("[data-media-empty]").textContent, /private/i);
    await view.unmount();
    const blocked = await mountGallery({ items: [], restricted: "blocked", totals: { items: 0, bytes: 0, by_kind: [] } });
    assert.match(blocked.q("[data-media-empty]").textContent, /can't see/i);
    await blocked.unmount();
  });

  await check("an empty gallery says what would appear there", async () => {
    const view = await mountGallery({ items: [], totals: { items: 0, bytes: 0, by_kind: [] } });
    assert.match(view.q("[data-media-empty]").textContent, /Nothing uploaded yet/);
    assert.match(view.q("[data-media-empty]").textContent, /only you can see/, "the empty state should promise the private surfaces too");
    await view.unmount();
    const filtered = await mountGallery({ items: [], filter: "video", totals: { items: 4, bytes: 10, by_kind: [] } });
    assert.match(filtered.q("[data-media-empty]").textContent, /matches that filter/);
    await filtered.unmount();
  });

  await check("a failed load offers a retry, and a cursor offers more", async () => {
    const retried = [];
    const view = await mountGallery({ items: [], failed: "network", onRetry: () => retried.push(1), totals: { items: 0, bytes: 0, by_kind: [] } });
    assert.match(view.text, /couldn't reach|didn't load|not loaded/i, "a failed load must say it failed");
    assert.match(view.q("[data-media-storage]").textContent, /Not loaded/, "a failed load must not claim a count it never received");
    const retry = [...view.qa("button")].find((b) => /retry|try again/i.test(b.textContent));
    assert.ok(retry, "a failed gallery must offer a way out");
    await dom.tap(retry);
    assert.deepEqual(retried, [1]);
    await view.unmount();

    const more = [];
    const view2 = await mountGallery({ nextCursor: "123|m9", onLoadMore: () => more.push(1) });
    await dom.tap(view2.q("[data-media-more]"));
    assert.deepEqual(more, [1]);
    await view2.unmount();

    const end = await mountGallery({ nextCursor: null });
    assert.ok(!end.q("[data-media-more]"), "with no cursor there must be no Load more");
    assert.match(end.text, /That's everything/);
    await end.unmount();
  });

  // ══ Wiring ════════════════════════════════════════════════════════════════
  const appSource = await readFile(new URL("../src/components/ElskuApp.tsx", import.meta.url), "utf8");
  const dbSource = await readFile(new URL("../src/lib/db.ts", import.meta.url), "utf8");

  await check("the profile offers Media to every viewer, and feeds it from its own endpoint", () => {
    assert.match(appSource, /\["posts", "reposts", "bookmarks", "media"\]/, "your own profile must offer the Media tab");
    assert.match(appSource, /\["posts", "reposts", "media"\]/, "everybody else's profile must offer it too");
    assert.match(appSource, /\/api\/users\/\$\{encodeURIComponent\(username\)\}\/media/, "the gallery must be fed by the media endpoint");
    assert.match(appSource, /if \(profileTab === "media"\) void loadProfileMedia/, "the Media tab must not be fetched as a feed tab");
    assert.match(appSource, /<MediaGallery/, "the profile view must render the gallery");
  });

  await check("the ledger is indexed for a per-owner, newest-first scan", () => {
    assert.match(dbSource, /idx_media_assets_uploader ON media_assets\(uploader_id, created_at DESC\)/);
  });
} finally {
  const d = db();
  try {
    for (const id of created.messages) d.prepare("DELETE FROM messages WHERE id = ?").run(id);
    for (const id of created.conversations) {
      d.prepare("DELETE FROM conversation_members WHERE conversation_id = ?").run(id);
      d.prepare("DELETE FROM conversations WHERE id = ?").run(id);
    }
    for (const id of created.products) d.prepare("DELETE FROM store_products WHERE id = ?").run(id);
    for (const id of created.stores) d.prepare("DELETE FROM stores WHERE id = ?").run(id);
    for (const id of created.campaigns) d.prepare("DELETE FROM ad_campaigns WHERE id = ?").run(id);
    for (const id of created.posts) d.prepare("DELETE FROM posts WHERE id = ?").run(id);
    for (const id of created.stories) d.prepare("DELETE FROM story_views WHERE story_id = ?").run(id);
    for (const id of created.stories) d.prepare("DELETE FROM stories WHERE id = ?").run(id);
    for (const [a, b] of created.follows) d.prepare("DELETE FROM follows WHERE follower_id = ? AND following_id = ?").run(a, b);
    for (const [a, b] of created.closeFriends) d.prepare("DELETE FROM close_friends WHERE user_id = ? AND friend_id = ?").run(a, b);
    for (const [a, b] of created.blocks) d.prepare("DELETE FROM blocked_users WHERE blocker_id = ? AND blocked_id = ?").run(a, b);
    for (const id of created.assets) d.prepare("DELETE FROM media_assets WHERE id = ?").run(id);
    for (const id of created.users) {
      for (const table of ["sessions", "post_seen"]) {
        try {
          d.prepare(`DELETE FROM ${table} WHERE user_id = ?`).run(id);
        } catch {
          // table may not exist on an older schema
        }
      }
      d.prepare("DELETE FROM users WHERE id = ?").run(id);
    }
  } finally {
    d.close();
  }
}

console.log(`\n${checks - failures}/${checks} profile-media checks passed`);
if (failures > 0) process.exit(1);
