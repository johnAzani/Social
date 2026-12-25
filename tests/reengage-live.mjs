/**
 * The re-engagement nudge, against a real production server.
 *
 * "Send notification to inactive users, maybe of a post that is trending or they
 * might like — you know, now big brands do it." They do, and most of it is a
 * dark pattern: a push that implies somebody is talking to you when what
 * actually happened is a growth team needed a reason to interrupt you. This
 * suite pins the version that can be defended out loud, one rule per check:
 *
 *   - away means MEASURED away: every signal the app has must be old, because
 *     believing somebody left when they did not is the failure that ends in an
 *     uninstall and is invisible from the server;
 *   - one nudge per fortnight per person, and the cap is a bell row they can see;
 *   - a post from somebody they FOLLOW rides the social switch; a stranger's
 *     trending post rides marketing, which is OFF unless they turned it on;
 *   - never about somebody they blocked or muted, never a private account's post,
 *     never a post they already saw, never their own;
 *   - no channel, no nudge — a person who cannot be reached is not a person we
 *     reached, and counting them would make every report a lie;
 *   - one run is bounded, so a bad query cannot become a mass-send.
 *
 * Run against a dev/production server with a database:
 *   npm run test:reengage
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { register } from "node:module";

register("./lib/tsx-loader.mjs", import.meta.url);

const BASE = process.env.KORA_BASE || "http://127.0.0.1:3000";
/** The same cleartext key the courier carries; the doors only ever see its hash. */
const READ_KEY = "cfb4286e7aa95b8aafe2152a86a874241e138c563ddbf2552138902ac1f43b5c";
const sfx = Date.now().toString(36).slice(-6);
const now = Date.now();
const AWAY = now - 30 * 86_400_000; // thirty days: comfortably past the week that counts as away
const { openTestDb } = await import("./lib/testdb.mjs");

const hex = (n = 9) => crypto.randomBytes(n).toString("hex");
/** Writes go through their own connection, then are checkpointed so the server sees them. */
function write(fn) {
  const db = openTestDb();
  try {
    fn(db);
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  } finally {
    db.close();
  }
}
function read(fn) {
  const db = openTestDb();
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

const made = { users: [], posts: [], follows: [], blocks: [], mutes: [], views: [], bells: [], subs: [], circles: [] };

function mkUser(name, opts = {}) {
  const id = `usr_${hex()}`;
  write((db) =>
    db
      .prepare(
        `INSERT INTO users
           (id, username, email, password_hash, display_name, role, created_at, updated_at,
            last_seen_at, is_private, is_suspended, notify_enabled, notify_social, notify_marketing)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
      )
      .run(
        id,
        `${name}_${sfx}`,
        `${name}_${sfx}@elsku.test`,
        "x:not-a-password",
        opts.displayName || `${name} ${sfx}`,
        "user",
        AWAY,
        AWAY,
        Number(opts.lastSeen ?? 0),
        opts.isPrivate ? 1 : 0,
        opts.isSuspended ? 1 : 0,
        opts.notifyEnabled === false ? 0 : 1,
        opts.notifySocial === false ? 0 : 1,
        opts.notifyMarketing ? 1 : 0
      )
  );
  const u = { id, name, username: `${name}_${sfx}`, displayName: opts.displayName || `${name} ${sfx}` };
  made.users.push(u);
  return u;
}

function mkPost(author, opts = {}) {
  const id = `pst_${hex()}`;
  write((db) =>
    db.prepare(
      `INSERT INTO posts (id, author_id, community_id, community_visibility, content, post_type,
                          circle_hidden_at, flagged_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'text', ?, ?, ?, ?)`
    ).run(
      id,
      author.id,
      opts.communityId || null,
      opts.communityVisibility || "public",
      opts.content || `reengage fixture ${sfx}`,
      Number(opts.circleHiddenAt || 0),
      Number(opts.flaggedAt || 0),
      opts.createdAt ?? now - 3_600_000,
      now
    )
  );
  made.posts.push({ id, authorId: author.id });
  return { id };
}

function mkCircle(owner, visibility = "private") {
  const id = `cir_${hex()}`;
  const slug = `reengage-${sfx}-${hex(3)}`;
  write((db) => {
    db.prepare(
      `INSERT INTO communities (id, slug, name, description, category, rules, owner_id, is_private, visibility, join_policy, created_at)
       VALUES (?, ?, ?, '', 'Test', '', ?, ?, ?, ?, ?)`
    ).run(id, slug, slug, owner.id, visibility === "private" ? 1 : 0, visibility, visibility === "private" ? "invite" : "open", now);
    db.prepare("INSERT INTO community_members (community_id, user_id, role, joined_at) VALUES (?, ?, 'owner', ?)")
      .run(id, owner.id, now);
  });
  made.circles.push(id);
  return id;
}

function addCircleMember(circleId, userId) {
  write((db) =>
    db.prepare("INSERT INTO community_members (community_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)")
      .run(circleId, userId, now)
  );
}

function follow(a, b) {
  write((db) => db.prepare("INSERT INTO follows (follower_id, following_id, created_at) VALUES (?,?,?)").run(a.id, b.id, AWAY));
  made.follows.push([a.id, b.id]);
}
function block(a, b) {
  write((db) => db.prepare("INSERT INTO blocked_users (blocker_id, blocked_id, created_at) VALUES (?,?,?)").run(a.id, b.id, AWAY));
  made.blocks.push([a.id, b.id]);
}
function mute(a, b) {
  write((db) => db.prepare("INSERT INTO muted_users (muter_id, muted_id, created_at) VALUES (?,?,?)").run(a.id, b.id, AWAY));
  made.mutes.push([a.id, b.id]);
}
/** "They already read this" — the row the feed writes when a post is served. */
function markSeen(user, postId, at = AWAY + 1000) {
  write((db) =>
    db
      .prepare("INSERT INTO post_views (post_id, user_id, first_seen_at, last_seen_at) VALUES (?,?,?,?)")
      .run(postId, user.id, at, at)
  );
  made.views.push([postId, user.id]);
}
/** A reachable person: one web push subscription, pointed somewhere that refuses instantly. */
function giveChannel(user) {
  const id = `psub_${hex()}`;
  write((db) =>
    db
      .prepare("INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, created_at) VALUES (?,?,?,?,?,?)")
      .run(id, user.id, `http://127.0.0.1:9/push/${hex(6)}`, "x".repeat(87), "y".repeat(22), AWAY)
  );
  made.subs.push(id);
}
/** A nudge this person already received — the cooldown's own record. */
function nudgeAlready(user, at) {
  const id = `ntf_${hex()}`;
  write((db) =>
    db
      .prepare("INSERT INTO notifications (id, user_id, actor_id, type, entity_id, message, created_at, request_status) VALUES (?,?,?,?,?,?,?,?)")
      .run(id, user.id, null, "comeback_follow", "pst_whatever", "earlier nudge", at, "")
  );
  made.bells.push(id);
}
const bellsOf = (user) =>
  read((db) =>
    db
      .prepare("SELECT type, entity_id, actor_id, message FROM notifications WHERE user_id = ? AND type LIKE 'comeback%'")
      .all(user.id)
  );

async function runDoor(params = "") {
  const res = await fetch(`${BASE}/api/tasks/reengage?key=${READ_KEY}${params}`, { method: "POST" });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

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

// ── fixtures ────────────────────────────────────────────────────────────────
// Seeded INSIDE the try below, so a suite that crashes half way through still
// deletes what it made: a fixture left in a shared database is a candidate in
// the next run, and the next run's assertions are about who gets picked.
//
// Every "away" person here has last_seen_at = 0 and no session, no feed view and
// no analytics event: the four signals the job takes a MAX over.
let poster, followedPost, awayFan, awayStranger, awayMutedMarketing, activeFan,
    noChannelFan, seenFan, blockedFan, mutedFan, privatePoster, privatePost,
    privateFan, selfPoster, selfPost, nudgedFan, suspendedFan,
    awaySocialOff, awayBothOff, circlePoster, circlePost, hiddenCirclePost, flaggedCirclePost,
    circleId, circleMemberFan, circleOutsideFan;

try {
    poster = mkUser("poster", { lastSeen: now - 60_000, displayName: `Ama ${sfx}` });
  followedPost = mkPost(poster);

  awayFan = mkUser("awayfan");
  giveChannel(awayFan);
  follow(awayFan, poster);

  awayStranger = mkUser("awaystranger", { notifyMarketing: true });
  giveChannel(awayStranger);

  awayMutedMarketing = mkUser("awaynomkt");
  giveChannel(awayMutedMarketing);

  // Social OFF, marketing ON: the switch that would carry a follow-post nudge is
  // the one they closed. Picking the follow post anyway is the worst of the three
  // outcomes — the bell row is written, the fortnight is spent, the push is
  // refused, and the report calls them told.
  awaySocialOff = mkUser("socialoff", { notifySocial: false, notifyMarketing: true });
  giveChannel(awaySocialOff);
  follow(awaySocialOff, poster);

  // Both switches closed: not a candidate at all, so never even counted as reached.
  awayBothOff = mkUser("bothoff", { notifySocial: false });
  giveChannel(awayBothOff);
  follow(awayBothOff, poster);

  activeFan = mkUser("activefan", { lastSeen: now - 60_000 });
  giveChannel(activeFan);
  follow(activeFan, poster);

  noChannelFan = mkUser("nochannel");
  follow(noChannelFan, poster);

  seenFan = mkUser("seenfan");
  giveChannel(seenFan);
  follow(seenFan, poster);
  markSeen(seenFan, followedPost.id);

  blockedFan = mkUser("blockedfan");
  giveChannel(blockedFan);
  follow(blockedFan, poster);
  block(blockedFan, poster);

  mutedFan = mkUser("mutedfan");
  giveChannel(mutedFan);
  follow(mutedFan, poster);
  mute(mutedFan, poster);

  privatePoster = mkUser("privpost", { isPrivate: true, lastSeen: now - 60_000 });
  privatePost = mkPost(privatePoster);
  privateFan = mkUser("privfan");
  giveChannel(privateFan);
  follow(privateFan, privatePoster);
  markSeen(privateFan, privatePost.id, AWAY); // seen it or not, a private post is not ours to broadcast

  selfPoster = mkUser("selfpost", { notifyMarketing: true });
  giveChannel(selfPoster);
  selfPost = mkPost(selfPoster);

  nudgedFan = mkUser("nudgedfan");
  giveChannel(nudgedFan);
  follow(nudgedFan, poster);
  nudgeAlready(nudgedFan, now - 2 * 86_400_000); // nudged two days ago: inside the fortnight

  suspendedFan = mkUser("suspended", { isSuspended: true });
  giveChannel(suspendedFan);
  follow(suspendedFan, poster);

  circlePoster = mkUser("circleposter");
  circleId = mkCircle(circlePoster, "private");
  circlePost = mkPost(circlePoster, {
    communityId: circleId,
    communityVisibility: "members",
    content: `member-only Circle post ${sfx}`,
    createdAt: now + 1_000,
  });
  hiddenCirclePost = mkPost(circlePoster, {
    communityId: circleId,
    communityVisibility: "members",
    content: `soft-hidden Circle post ${sfx}`,
    circleHiddenAt: now,
    createdAt: now + 2_000,
  });
  flaggedCirclePost = mkPost(circlePoster, {
    communityId: circleId,
    communityVisibility: "members",
    content: `flagged Circle post ${sfx}`,
    flaggedAt: now,
    createdAt: now + 3_000,
  });
  circleMemberFan = mkUser("circlememberfan");
  giveChannel(circleMemberFan);
  follow(circleMemberFan, circlePoster);
  addCircleMember(circleId, circleMemberFan.id);

  circleOutsideFan = mkUser("circleoutsidefan");
  giveChannel(circleOutsideFan);
  follow(circleOutsideFan, circlePoster);

  await fetch(`${BASE}/api/health`);

const pickedIn = (report, user) => (report?.picks || []).find((p) => p.user === user.username) || null;
const allPicks = [];

  await check("the door only opens for the key the scheduled job carries", async () => {
    const none = await fetch(`${BASE}/api/tasks/reengage`, { method: "POST" });
    assert.equal(none.status, 403, "no key, no growth job: this door can interrupt people");
    const wrong = await fetch(`${BASE}/api/tasks/reengage?key=not-the-key`, { method: "POST" });
    assert.equal(wrong.status, 403, "and a wrong key is refused like the diagnostics doors refuse it");
    const get = await fetch(`${BASE}/api/tasks/reengage?key=${READ_KEY}`);
    assert.notEqual(get.status, 200, "a GET must not run it either: only the job's POST does");
  });

  await check("a dry run names who left and what they would be told, and writes nothing", async () => {
    const { status, body } = await runDoor("&dry=1&limit=50");
    assert.equal(status, 200, `the door refused: ${JSON.stringify(body).slice(0, 200)}`);
    assert.equal(body.report.dry, true, "the report says it was a dry run");
    assert.ok(body.report.candidates >= 1, "somebody is away in this fixture set");
    assert.ok(pickedIn(body.report, awayFan), "the person who left and follows somebody is named");
    assert.equal(pickedIn(body.report, awayFan).kind, "comeback_follow", "and told about a person they follow");
    assert.equal(pickedIn(body.report, awayFan).post, followedPost.id, "specifically the post they have not seen");
    assert.equal(pickedIn(body.report, circleMemberFan)?.post, circlePost.id,
      "a Circle member may be nudged about an unhidden post they can read, never the newer hidden or flagged ones");
    assert.equal(pickedIn(body.report, circleOutsideFan), null,
      "a non-member must not get a notification about a private Circle post");
    assert.equal(bellsOf(awayFan).length, 0, "a dry run writes no bell row: it must be safe to look");
  });

  await check("soft-hidden, flagged and archived Circle posts are never re-engagement candidates", async () => {
    write((db) => db.prepare("UPDATE posts SET circle_hidden_at = ? WHERE id = ?").run(now, circlePost.id));
    const hidden = await runDoor("&dry=1&limit=50");
    assert.equal(pickedIn(hidden.body.report, circleMemberFan), null,
      "membership does not make a soft-hidden post eligible for a nudge");

    write((db) => {
      db.prepare("UPDATE posts SET circle_hidden_at = 0 WHERE id = ?").run(circlePost.id);
      db.prepare("UPDATE communities SET archived_at = ? WHERE id = ?").run(now, circleId);
    });
    const archived = await runDoor("&dry=1&limit=50");
    assert.equal(pickedIn(archived.body.report, circleMemberFan), null,
      "an archived Circle has no posts to advertise in a comeback notification");

    const src = (await import("node:fs")).readFileSync("src/lib/reengage.ts", "utf8");
    assert.match(src, /COALESCE\(p\.flagged_at, 0\) = 0/);
    assert.match(src, /COALESCE\(p\.circle_hidden_at, 0\) = 0/);
    assert.match(src, /COALESCE\(circle_scope\.archived_at, 0\) = 0/);
  });

  await check("a person who left is told about somebody they follow, in plain words, and the bell keeps the record", async () => {
    const { body } = await runDoor("&limit=50");
    allPicks.push(...(body.report?.picks || []));
    assert.ok(body.report.sent >= 1, "the run sent something");
    const pick = pickedIn(body.report, awayFan);
    assert.ok(pick, "the away follower was nudged");
    assert.equal(pick.kind, "comeback_follow");
    const [bell] = bellsOf(awayFan);
    assert.ok(bell, "and the nudge is a bell row they can see — the cap is a record, not a hidden counter");
    assert.equal(bell.type, "comeback_follow");
    assert.equal(bell.entity_id, followedPost.id, "pointing at the post");
    assert.equal(bell.actor_id, poster.id, "with the author as the actor, so the push wears their face");
    assert.equal(bell.message, `${poster.displayName} posted something new`,
      `the copy says what happened and nothing more; got "${bell.message}"`);
  });

  await check("the same person is not nudged twice inside the fortnight", async () => {
    const before = bellsOf(awayFan).length;
    const { body } = await runDoor("&limit=50");
    allPicks.push(...(body.report?.picks || []));
    assert.equal(pickedIn(body.report, awayFan), null, "the cooldown is enforced by the query, not by hope");
    assert.equal(bellsOf(awayFan).length, before, "and nothing new was written for them");
  });

  await check("somebody who was here this week is never told they left", async () => {
    assert.equal(allPicks.find((p) => p.user === activeFan.username), undefined,
      "a person whose app talked to us a minute ago is not a candidate");
    assert.equal(bellsOf(activeFan).length, 0, "and got no bell row");
  });

  await check("no channel, no nudge: a person who cannot be reached is not counted as reached", async () => {
    assert.equal(allPicks.find((p) => p.user === noChannelFan.username), undefined);
    assert.equal(bellsOf(noChannelFan).length, 0,
      "with neither a web subscription nor a device token there is nothing to send, and pretending otherwise would inflate every report of how many we woke");
  });

  await check("a stranger's trending post is marketing, and marketing is off unless they turned it on", async () => {
    assert.equal(bellsOf(awayMutedMarketing).length, 0,
      "this person follows nobody, so the only thing to say is a stranger's trending post — and they never opted into marketing");
    const strangerBell = bellsOf(awayStranger);
    assert.equal(strangerBell.length, 1, "the one who DID turn marketing on gets it");
    assert.equal(strangerBell[0].type, "comeback_trending");
    assert.match(strangerBell[0].message, /^Trending: /,
      `and it says "trending" out loud rather than dressing a broadcast up as something personal; got "${strangerBell[0].message}"`);
  });

  await check("a nudge is chosen by the switch that would carry it, not by whichever post came first", async () => {
    const bells = bellsOf(awaySocialOff);
    assert.ok(
      bells.every((b) => b.type !== "comeback_follow"),
      `social is off, so a follow-post nudge would be written, spend the fortnight and never ring; got ${JSON.stringify(bells.map((b) => b.type))}`
    );
    assert.equal(bells.length, 1, "they were away, they left marketing on, and there was something to say — so they were told once");
    assert.equal(bells[0].type, "comeback_trending", "on the one switch they left on");
    assert.ok(
      allPicks.filter((p) => p.user === awaySocialOff.username).every((p) => p.kind === "comeback_trending"),
      "and the report agrees with the bell"
    );
    assert.equal(bellsOf(awayBothOff).length, 0, "both switches closed is no nudge at all");
    assert.equal(allPicks.find((p) => p.user === awayBothOff.username), undefined, "and not counted as reached either");
  });

  await check("a post they already saw is not worth interrupting them for", async () => {
    assert.equal(bellsOf(seenFan).length, 0,
      "the feed already served them this post and wrote the view row; nudging about it teaches them these pushes are noise");
  });

  await check("never about somebody they blocked, and never about somebody they muted", async () => {
    assert.equal(bellsOf(blockedFan).length, 0, "a blocked author is the one person we must not interrupt them about");
    assert.equal(bellsOf(mutedFan).length, 0, "and a muted author is a preference that must actually change something");
  });

  await check("a private account's post is not ours to broadcast", async () => {
    assert.equal(bellsOf(privateFan).length, 0,
      "the author chose a private account; pushing their post to somebody else's lock screen would undo that choice");
  });

  await check("nobody is nudged about their own post, and a suspended account is not nudged at all", async () => {
    // This person turned marketing ON, so being told about somebody else's
    // trending post is allowed and expected — the law is narrower than "they get
    // nothing", and pinning the wide version failed for the right reason: it
    // caught the fixture assuming more than the rule says.
    const bells = bellsOf(selfPoster);
    assert.ok(
      bells.every((b) => b.entity_id !== selfPost.id),
      `their own post is not news to them, but a stranger's may be; got ${JSON.stringify(bells.map((b) => b.entity_id))}`
    );
    assert.equal(bellsOf(suspendedFan).length, 0, "and a suspended account gets nothing at all");
    const { readFileSync } = await import("node:fs");
    assert.match(readFileSync("src/lib/reengage.ts", "utf8"), /AND p\.author_id <> \?/,
      "the exclusion is in the query, not in a filter applied after the fact");
  });

  await check("one run is bounded, so a bad query cannot become a mass-send", async () => {
    const { body } = await runDoor("&limit=1");
    allPicks.push(...(body.report?.picks || []));
    assert.ok((body.report?.picks || []).length <= 1, `limit=1 must pick at most one, got ${(body.report?.picks || []).length}`);
    assert.ok(Number(body.report?.sent || 0) <= 1, "and send at most one");
    const over = await runDoor("&limit=9999");
    assert.ok(over.body.report.limit <= 50, `the door clamps an absurd limit to its own fuse, got ${over.body.report.limit}`);
  });

  await check("the job is a scheduled one, keyed, loud when it fails, and written down where it can be audited", async () => {
    const { readFileSync } = await import("node:fs");
    const wf = readFileSync(".github/workflows/reengagement.yml", "utf8");
    assert.match(wf, /cron: "0 9 \* \* \*"/, "one run a day, at 10:00 in Lagos: a growth job that wakes somebody at 3am ends in an uninstall");
    assert.match(wf, /workflow_dispatch:/, "and it can be run by hand");
    assert.match(wf, /dry:/, "with a dry-run switch, so 'who would this interrupt?' is answerable before anybody is");
    assert.match(wf, /api\/tasks\/reengage\?key=\$DIAG_KEY/, "through the keyed door only");
    assert.match(wf, /while \[ "\$attempt" -lt 3 \]/, "asked three times, because a run that lands during a deploy would otherwise report a race as a refusal");
    assert.match(wf, /::error::reengage door refused/, "and a refusal that survives them fails loudly: a growth job that dies silently looks like a week in which nobody was away");
    assert.match(wf, /Re-engagement diary \(auto-lifted\)/, "every run is lifted into a diary issue, so the record of who was interrupted is public and permanent");
    assert.match(wf, /who was told what:/, "naming each person and each post, not just a count");
  });
} finally {
  write((db) => {
    for (const [postId, userId] of made.views) db.prepare("DELETE FROM post_views WHERE post_id = ? AND user_id = ?").run(postId, userId);
    for (const id of made.bells) db.prepare("DELETE FROM notifications WHERE id = ?").run(id);
    for (const u of made.users) db.prepare("DELETE FROM notifications WHERE user_id = ? AND type LIKE 'comeback%'").run(u.id);
    for (const [a, b] of made.follows) db.prepare("DELETE FROM follows WHERE follower_id = ? AND following_id = ?").run(a, b);
    for (const [a, b] of made.blocks) db.prepare("DELETE FROM blocked_users WHERE blocker_id = ? AND blocked_id = ?").run(a, b);
    for (const [a, b] of made.mutes) db.prepare("DELETE FROM muted_users WHERE muter_id = ? AND muted_id = ?").run(a, b);
    for (const p of made.posts) db.prepare("DELETE FROM posts WHERE id = ?").run(p.id);
    for (const id of made.circles) {
      db.prepare("DELETE FROM community_requests WHERE community_id = ?").run(id);
      db.prepare("DELETE FROM community_bans WHERE community_id = ?").run(id);
      db.prepare("DELETE FROM community_members WHERE community_id = ?").run(id);
      db.prepare("DELETE FROM communities WHERE id = ?").run(id);
    }
    for (const id of made.subs) db.prepare("DELETE FROM push_subscriptions WHERE id = ?").run(id);
    for (const u of made.users) db.prepare("DELETE FROM users WHERE id = ?").run(u.id);
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  });
}

console.log(
  failed
    ? `\n${passed}/${passed + failed} reengage checks passed\nREENGAGE BROKEN`
    : `\n${passed}/${passed + failed} reengage checks passed\nREENGAGE VERIFIED`
);
process.exit(failed ? 1 : 0);
