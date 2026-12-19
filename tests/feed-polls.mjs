/**
 * The feed's poll payloads: three round trips per page, not three per poll.
 *
 * The home feed's enrichment used to run, for every served row of type `poll`,
 * three queries inside `Promise.all(rows.map(enrichRow))`: the poll row, its
 * options with per-option vote counts, and the reader's own vote. SQLite
 * charges microseconds per query, so nothing local ever flinched; D1 charges a
 * network hop per query, so a For You page carrying four polls paid twelve
 * extra hops per load — and the home page prefetches BOTH ranked tabs shortly
 * after paint, which doubles it. Same family as the chat list's 1+2N defect
 * (§35), on the page the reader opens first.
 *
 * A latency defect whose cost only exists against a remote database cannot be
 * timed locally (§28.4); its MECHANISM can — the round-trip count, and that it
 * no longer grows with the number of poll posts. So this suite hands the real
 * loader a COUNTING querier (counting `get` as well as `all`: the original
 * defect lived in per-row `get`s, and a counter blind to `get` watched that
 * mutation come back and said nothing) and pins the count constant in P.
 *
 * Run: npm run test:feed-polls   (no server needed)
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";

register("./lib/tsx-loader.mjs", import.meta.url);

const { loadPollsForPosts } = await import("../src/lib/feedPolls.ts");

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

const ME = "reader1";

/** posts: P poll rows first, then `texts` plain rows. */
const page = (P, texts = 3, orphan = false) => {
  const rows = [];
  for (let i = 1; i <= P; i++) rows.push({ id: `post_p${i}`, post_type: "poll" });
  if (orphan) rows.push({ id: "post_orphan", post_type: "poll" });
  for (let i = 1; i <= texts; i++) rows.push({ id: `post_t${i}`, post_type: "text" });
  return rows;
};

/** The fixture world: every poll post post_pN owns poll plN with two options. */
const POLL_FIX = (postId) => ({
  id: `pl${postId.slice(6)}`,
  post_id: postId,
  question: `Question ${postId.slice(6)}?`,
  expires_at: 1797700000000 + Number(postId.slice(6)),
});
const OPTS_FIX = (pollId) => {
  const n = Number(pollId.slice(2));
  return [
    { poll_id: pollId, id: `${pollId}_o1`, label: `Yes ${n}`, position: 0, votes: 3 },
    { poll_id: pollId, id: `${pollId}_o2`, label: `No ${n}`, position: 1, votes: 4 },
  ];
};
/** The reader voted on the first option of poll 2 only. */
const VOTES_FIX = [{ poll_id: "pl2", option_id: "pl2_o1", user_id: ME }];

const flat = (sql) => sql.replace(/\s+/g, " ").trim();

/**
 * Counts BOTH verbs. The chat-list suite learned this the hard way: a counter
 * that only sees `all` is blind to the per-row `get`, which is exactly the
 * shape of the defect this family exists to catch.
 */
function countingDb() {
  const calls = [];
  const dispatch = (kind, sql, args) => {
    const f = flat(sql);
    calls.push({ kind, sql: f, args: [...args] });
    let m = /FROM polls WHERE post_id IN \(([^)]*)\)/.exec(f);
    if (m) {
      assert.equal(m[1].split(",").length, args.length, "polls batch: placeholders must equal args");
      return args.map((id) => POLL_FIX(String(id))).filter((p) => String(p.post_id) !== "post_orphan");
    }
    m = /FROM poll_options po WHERE po\.poll_id IN \(([^)]*)\)/.exec(f);
    if (m) {
      assert.equal(m[1].split(",").length, args.length, "options batch: placeholders must equal args");
      return args.flatMap((pid) => OPTS_FIX(String(pid)));
    }
    m = /FROM poll_votes WHERE poll_id IN \(([^)]*)\) AND user_id = \?/.exec(f);
    if (m) {
      assert.equal(m[1].split(",").length + 1, args.length, "votes batch: placeholders plus the reader must equal args");
      const ids = new Set(args.slice(0, -1).map(String));
      const me = String(args[args.length - 1]);
      return VOTES_FIX.filter((v) => ids.has(v.poll_id) && v.user_id === me).map(({ user_id, ...rest }) => rest);
    }
    throw new Error(`countingDb was asked a query it does not know — the loader changed shape: ${f.slice(0, 90)}`);
  };
  return {
    calls,
    get: async (sql, ...args) => {
      const rows = dispatch("get", sql, args);
      return rows[0];
    },
    all: async (sql, ...args) => dispatch("all", sql, args),
  };
}

const kinds = (db) => db.calls.map((c) => c.kind);

await check("a page of poll posts costs three round trips, whatever P is", async () => {
  for (const P of [1, 3, 9]) {
    const db = countingDb();
    const map = await loadPollsForPosts(db, page(P), ME);
    assert.equal(db.calls.length, 3, `P=${P}: expected polls+options+votes, saw ${db.calls.length} calls`);
    assert.deepEqual(kinds(db), ["all", "all", "all"], `P=${P}: the batch must not fall back to per-row gets`);
    assert.equal(map.size, P, `P=${P}: every poll post on the page must come back with its payload`);
  }
});

await check("a page with no poll costs nothing at all", async () => {
  const db = countingDb();
  const map = await loadPollsForPosts(db, page(0, 6), ME);
  assert.equal(db.calls.length, 0, "no poll on the page means no poll query, not an empty batch");
  assert.equal(map.size, 0);
});

await check("a signed-out reader skips the vote hop: two queries, not three", async () => {
  const db = countingDb();
  const map = await loadPollsForPosts(db, page(3), null);
  assert.equal(db.calls.length, 2, "no reader, no vote query");
  assert.equal(map.size, 3);
  for (const poll of map.values()) assert.equal(poll.my_vote, null, "nobody's vote is null for everybody");
});

await check("the payload contract is the old per-row payload, field for field", async () => {
  const db = countingDb();
  const map = await loadPollsForPosts(db, page(3), ME);
  const p2 = map.get("post_p2");
  assert.ok(p2, "the voted poll must be present");
  assert.equal(p2.id, "pl2");
  assert.equal(p2.question, "Question 2?");
  assert.equal(p2.expires_at, 1797700000002);
  assert.deepEqual(
    p2.options.map((o) => [o.label, o.position, o.votes]),
    [["Yes 2", 0, 3], ["No 2", 1, 4]],
    "options keep their order and their counted votes"
  );
  assert.equal(p2.my_vote, "pl2_o1", "the reader's own vote rides alongside, as it did per-row");
  assert.equal(p2.total_votes, 7, "total_votes is the sum of the option counts");
  const p1 = map.get("post_p1");
  assert.equal(p1.my_vote, null, "a poll the reader skipped carries no vote, not a wrong one");
});

await check("a poll post whose poll row is gone is absent, not invented", async () => {
  const db = countingDb();
  const map = await loadPollsForPosts(db, page(2, 1, true), ME);
  assert.equal(map.size, 2, "the orphan poll post must come back without a payload");
  assert.equal(map.has("post_orphan"), false);
});

await check("one poll's options and votes never leak into another's payload", async () => {
  const db = countingDb();
  const map = await loadPollsForPosts(db, page(4), ME);
  for (const [postId, poll] of map) {
    const n = postId.slice(6);
    assert.ok(
      poll.options.every((o) => o.id.startsWith(`pl${n}_`)),
      `${postId} carried a foreign option`
    );
    assert.equal(poll.my_vote === null ? null : poll.my_vote.startsWith(`pl${n}_`), poll.my_vote === null ? null : true, `${postId} carried a foreign vote`);
  }
});

await check("the feed route asks the lib, and no longer asks per row", async () => {
  const src = readFileSync(new URL("../src/app/api/feed/route.ts", import.meta.url), "utf8");
  assert.equal(
    src.match(/loadPollsForPosts\(/g)?.length,
    2, // main page batch + discovery batch (the import carries no parenthesis)
    "both enriched pages must go through the batched loader"
  );
  assert.ok(!src.includes("SELECT * FROM polls WHERE post_id = ?"), "the per-row poll get is gone");
  assert.ok(
    !src.includes("SELECT option_id FROM poll_votes WHERE poll_id = ? AND user_id = ?"),
    "the per-row vote get is gone"
  );
  const body = src.slice(src.indexOf("const enrichRow"), src.indexOf("const pollsByPost"));
  assert.ok(!/await db\./.test(body), "enrichRow must not await the database any more");
  assert.ok(/pollsByPost\.get\(postId\)/.test(body), "enrichRow reads the batched map");
});

console.log(`\n${passed}/${passed + failed} feed poll batch checks passed`);
if (failed > 0) {
  console.log("FEED POLLS BROKEN");
  process.exit(1);
}
console.log("FEED POLLS VERIFIED");
