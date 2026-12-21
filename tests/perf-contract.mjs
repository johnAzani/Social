// The performance contract: the shapes the 2026-12 perf pass fixed, pinned so
// none of them can silently regress into a scan or a needless re-render.
//
// scripts/perf-bench.mjs MEASURES these shapes (feed like/repost counts went
// 24.8ms -> 0.2ms per page; the list's member join 1.1ms -> 0.0ms per 4s poll;
// the head-message fetch 2.5ms -> 1.6ms). This suite pins the SOURCE facts the
// measurements depend on, because a benchmark nobody runs cannot stop a
// regression, and a poll that re-renders byte-identical payloads cannot be
// seen in any benchmark at all:
//
//   * every hot-path index the pass added is still created by the schema;
//   * the chat list descends the messages index ONCE per row (the LEFT JOIN),
//     never once per column, and fetches media duration by primary-key seek
//     instead of joining on a concatenated string no index can serve;
//   * the presence heartbeat is a conditional UPDATE, so a 4s poll does not
//     write a row every tick;
//   * the client skips setState when a poll's payload is byte-identical to
//     the last one it committed — list, messages and typing alike.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const dbSource = await readFile(new URL("../src/lib/db.ts", import.meta.url), "utf8");
const listRoute = await readFile(new URL("../src/app/api/conversations/route.ts", import.meta.url), "utf8");
const appSource = await readFile(new URL("../src/components/ElskuApp.tsx", import.meta.url), "utf8");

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

check("the hot-path indexes are all created by the schema", () => {
  for (const idx of [
    "idx_likes_post ON likes(post_id, user_id)",
    "idx_reposts_post ON reposts(post_id, user_id)",
    "idx_follows_following ON follows(following_id, follower_id)",
    "idx_conv_members_user ON conversation_members(user_id, conversation_id)",
    "idx_community_members_user ON community_members(user_id, community_id)",
    "idx_post_hashtags_tag ON post_hashtags(hashtag_id, post_id)",
    "idx_push_tokens_user ON push_tokens(user_id)",
  ]) {
    assert.ok(dbSource.includes(idx), `schema no longer creates ${idx}`);
  }
});

check("the chat list descends the messages index once per row, not once per column", () => {
  const descents =
    (listRoute.match(/FROM messages m\d?\s+WHERE m\d?\.conversation_id = c\.id\s+ORDER BY m\d?\.created_at DESC,\s*m\d?\.rowid DESC LIMIT 1/g) || [])
      .length;
  assert.equal(descents, 1, `expected exactly one head-message descent, found ${descents}`);
  assert.match(listRoute, /LEFT JOIN messages lm/, "the head message is no longer a single joined row");
  for (const col of ["last_message", "last_message_mime", "last_message_at", "last_message_sender"]) {
    assert.match(listRoute, new RegExp(`as ${col}(,|$|\\s)`, "m"), `column ${col} is missing from the list select`);
  }
});

check("media duration is a primary-key seek, never a concatenated-string join", () => {
  assert.ok(!/"\/api\/media\/" \|\| ma\.id|'\/api\/media\/' \|\| ma\.id/.test(listRoute), "the unservable concat join is back");
  assert.match(listRoute, /ma\.id = substr\(lm\.media_url, 12\)/, "duration must seek media_assets by parsed id");
});

check("the presence heartbeat writes only when it actually moves", () => {
  assert.match(
    listRoute,
    /UPDATE users SET last_seen_at = \? WHERE id = \? AND COALESCE\(last_seen_at, 0\) < \?/,
    "the heartbeat UPDATE lost its freshness guard"
  );
});

check("unchanged poll payloads never reach setState", () => {
  for (const [ref, guard] of [
    ["convsJsonRef", /const json = JSON\.stringify\(fresh\);\s*if \(json !== convsJsonRef\.current\)/],
    ["msgsJsonRef", /if \(json !== msgsJsonRef\.current\)/],
    ["typingJsonRef", /if \(tj !== typingJsonRef\.current\)/],
  ]) {
    assert.match(appSource, guard, `${ref} no longer gates its setState`);
  }
  assert.match(appSource, /const convsJson = JSON\.stringify\(convs\);/, "the notification poll commits without the skip");
});

console.log(`\n${checks - failures}/${checks} perf-contract checks passed`);
if (failures > 0) process.exit(1);
