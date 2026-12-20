/**
 * The chat list's rows: enriched in a constant number of round trips.
 *
 * The first stamped pulse window (§34.1) said the slow lines were ours —
 * `srv=73af12f…` on `GET /api/conversations 15487ms` and `12523ms`, on a page
 * that polls every 4s. The route's shape explained it: after one good main
 * SELECT, enrichment ran TWO queries per 1:1 conversation (the peer's row, then
 * their unviewed-status count) inside a map. SQLite charges microseconds per
 * query, so no local test ever flinched; D1 charges a network hop per query, so
 * thirty-one hops per poll is what twelve to fifteen seconds looks like from a
 * phone.
 *
 * A latency defect whose cost only exists against a remote database cannot be
 * timed locally (§28.4). What CAN be proven locally is its mechanism: the number
 * of round trips, and that it no longer grows with the number of open chats. So
 * this suite hands the real enrichment a COUNTING querier and pins the count —
 * the same discipline as pinning a policy rather than a string (§28.6).
 *
 * Run: npm run test:conversation-rows   (no server needed)
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";

register("./lib/tsx-loader.mjs", import.meta.url);

const { enrichConversationRows } = await import("../src/lib/conversationRows.ts");
const { ONLINE_WINDOW_MS } = await import("../src/lib/presence.ts");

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

const ME = "me1";
const NOW = Date.UTC(2026, 11, 19, 20, 0, 0);

const row = (id, over = {}) => ({
  id,
  is_group: 0,
  title: "",
  updated_at: NOW,
  last_read_at: NOW - 5000,
  member_count: 2,
  last_message: "hello",
  last_message_mime: null,
  last_message_at: NOW - 1000,
  last_message_sender: "peer1",
  others_read_at: null,
  others_seen_at: null,
  others_online: 0,
  typing_names: null,
  last_message_duration_ms: null,
  unread_count: 0,
  store_id: "",
  store_handle: null,
  store_name: null,
  ...over,
});

const peer = (conversation_id, id, over = {}) => ({
  conversation_id,
  id,
  username: `u_${id}`,
  display_name: `Peer ${id}`,
  avatar_url: "",
  last_seen_at: NOW - 60_000,
  ...over,
});

/** A querier that counts every round trip and answers from fixtures. */
const countingDb = (peerRows = [], ringRows = []) => {
  const calls = [];
  return {
    calls,
    // get is counted too: the ORIGINAL defect was a db.get per row, so a counter
    // blind to get would have watched the whole bug come back and said nothing.
    get: async (sql, ...args) => {
      calls.push({ sql: sql.replace(/\s+/g, " ").trim(), args, kind: "get" });
      return undefined;
    },
    all: async (sql, ...args) => {
      // Flatten BEFORE matching: the library's SQL is written across lines for
      // readers, and a dispatch regex that only matches the flattened form would
      // silently answer nothing — a fake that lies by omission.
      const flat = sql.replace(/\s+/g, " ").trim();
      calls.push({ sql: flat, args });
      if (/FROM conversation_members cm JOIN users u/.test(flat)) return peerRows;
      if (/FROM stories s/.test(flat)) return ringRows;
      return [];
    },
  };
};

const oneOnOne = (n) => Array.from({ length: n }, (_, i) => row(`c${i}`, { last_message_sender: `peer${i}` }));

// ------------------------------------------------------------ round trips

await check("one chat or nine: the list costs the same two round trips", async () => {
  for (const n of [1, 3, 9]) {
    const db = countingDb(oneOnOne(n).map((c, i) => peer(c.id, `peer${i}`)), []);
    await enrichConversationRows(db, oneOnOne(n), ME, NOW);
    assert.equal(db.calls.length, 2, `N=${n}: got ${db.calls.length} round trips; the old code cost 1+2N here, and N polls per minute made that the page's latency`);
  }
});

await check("groups alone cost nothing extra, and an empty list costs nothing at all", async () => {
  const groups = [row("g1", { is_group: 1, title: "Legos life" }), row("g2", { is_group: 1, title: "Family" })];
  const db = countingDb([], []);
  await enrichConversationRows(db, groups, ME, NOW);
  assert.equal(db.calls.length, 0, "a group row needs no peer and no ring: querying for either would be a round trip spent on nothing");
  const empty = countingDb([], []);
  await enrichConversationRows(empty, [], ME, NOW);
  assert.equal(empty.calls.length, 0);
});

await check("the batched queries carry exactly the ids they promise, in order", async () => {
  const convs = oneOnOne(4);
  const db = countingDb(convs.map((c, i) => peer(c.id, `peer${i}`)), []);
  await enrichConversationRows(db, convs, ME, NOW);
  const [peersCall, ringsCall] = db.calls;
  const marks = (peersCall.sql.match(/\?/g) || []).length;
  assert.equal(marks, 5, "four conversation ids plus me: a placeholder list that disagrees with its args is an injection or a mis-bind, never a slow query");
  assert.deepEqual(peersCall.args, ["c0", "c1", "c2", "c3", ME], "the ids in list order, me last as the exclusion");
  assert.match(peersCall.sql, /WHERE cm\.conversation_id IN \(\?,\?,\?,\?\) AND cm\.user_id != \?$/, "one IN list, one exclusion — not a loop");
  assert.match(ringsCall.sql, /GROUP BY s\.author_id/, "rings are grouped, so nine faces cost one round trip, not nine");
  assert.equal(
    ringsCall.args.length,
    8,
    "four peer ids, the clock, and me three times (view exclusion, audience author, close-friends member): anything else means the IN list and its args disagree"
  );
  assert.match(
    ringsCall.sql,
    /close_friends/,
    "the rings must count only the statuses this reader is allowed to see — an 'all'-only ring over a hidden close status is a green dot that lies"
  );
  assert.equal((ringsCall.sql.match(/\?/g) || []).length, 8, "and one placeholder per arg — a batched query whose marks disagree with its args binds the clock into a peer slot");
});

// -------------------------------------------------------------- the contract

await check("a peer's face, name and online truth land on the row exactly as before", async () => {
  const convs = [row("c1", { last_message_sender: "peer1" })];
  const db = countingDb([peer("c1", "peer1", { display_name: "Pastor BM", username: "pastor_bm", avatar_url: "/u/p.jpg" })], []);
  const [out] = await enrichConversationRows(db, convs, ME, NOW);
  assert.equal(out.peer_id, "peer1");
  assert.equal(out.peer_name, "Pastor BM");
  assert.equal(out.peer_username, "pastor_bm");
  assert.equal(out.peer_avatar, "/u/p.jpg");
  assert.equal(out.peer_online, 1, "seen 60s ago is inside the online window, and the server's clock says so — not the phone's");
  assert.equal(out.peer_last_seen, NOW - 60_000);
  assert.equal(out.peer_status_unviewed, 0, "no ring row, no ring");
});

await check("online is the server's window, and an old heartbeat is offline, not absent", async () => {
  const convs = [row("c1", { last_message_sender: "peer1" })];
  const stale = NOW - ONLINE_WINDOW_MS - 1000;
  const db = countingDb([peer("c1", "peer1", { last_seen_at: stale })], []);
  const [out] = await enrichConversationRows(db, convs, ME, NOW);
  assert.equal(out.peer_online, 0, `a heartbeat older than ${ONLINE_WINDOW_MS}ms is offline`);
  assert.equal(out.peer_last_seen, stale, "and last_seen still travels, so the row can say 'last seen Nm ago'");
});

await check("receipts keep their two truths: sent, read — and never a third", async () => {
  const mine = NOW - 1000;
  const cases = [
    [{ last_message_sender: "peer1", others_read_at: NOW, others_seen_at: NOW }, { mine: 0, read: 0, delivered: 0 }, "a peer's message carries no tick at all"],
    [{ last_message_sender: ME, last_message_at: mine, others_read_at: mine, others_seen_at: mine }, { mine: 1, read: 1, delivered: 0 }, "their read cursor past it: read"],
    [{ last_message_sender: ME, last_message_at: mine, others_read_at: mine - 500, others_seen_at: mine }, { mine: 1, read: 0, delivered: 1 }, "seen but not read: delivered"],
    [{ last_message_sender: ME, last_message_at: mine, others_read_at: null, others_seen_at: null }, { mine: 1, read: 0, delivered: 0 }, "neither cursor past it: sent"],
  ];
  for (const [over, want, why] of cases) {
    const db = countingDb([peer("c1", "peer1")], []);
    const [out] = await enrichConversationRows(db, [row("c1", over)], ME, NOW);
    assert.equal(out.last_message_mine, want.mine, why);
    assert.equal(out.last_message_read, want.read, why);
    assert.equal(out.last_message_delivered, want.delivered, why);
  }
});

await check("the ring is 'there is something new on their face', counted per peer and grouped", async () => {
  const convs = [row("c1", { last_message_sender: "peer1" }), row("c2", { last_message_sender: "peer2" })];
  const db = countingDb([peer("c1", "peer1"), peer("c2", "peer2")], [{ author_id: "peer2", n: 3 }]);
  const out = await enrichConversationRows(db, convs, ME, NOW);
  assert.equal(out[0].peer_status_unviewed, 0, "no unviewed story, no ring");
  assert.equal(out[1].peer_status_unviewed, 1, "three unviewed stories ring exactly as loud as one: the list says 'something new', the rail keeps the count");
});

await check("a group row is a group row: title, no peer, no ring, stores defaulted", async () => {
  const convs = [row("g1", { is_group: 1, title: "Legos life", store_handle: null, store_name: null })];
  const db = countingDb([], []);
  const [out] = await enrichConversationRows(db, convs, ME, NOW);
  assert.equal(out.peer_name, "Legos life");
  assert.equal(out.peer_id, "");
  assert.equal(out.peer_avatar, "");
  assert.equal(out.peer_status_unviewed, 0);
  assert.equal(out.store_handle, "");
  assert.equal(out.store_name, "");
  const untitled = await enrichConversationRows(countingDb([], []), [row("g2", { is_group: 1, title: "" })], ME, NOW);
  assert.equal(untitled[0].peer_name, "Group Chat", "an untitled group still needs a name to render");
});

await check("a legacy 1:1 row carrying a third member keeps the old first-peer semantics", async () => {
  const convs = [row("c1", { last_message_sender: "peer1" })];
  const db = countingDb([peer("c1", "peerA"), peer("c1", "peerB")], []);
  const [out] = await enrichConversationRows(db, convs, ME, NOW);
  assert.equal(out.peer_id, "peerA", "first-wins, matching the LIMIT 1 this replaced — silently picking the second would rename somebody's chat");
});

// --------------------------------------------------- the route renders this

await check("the list route asks the library, and no longer loops a query per chat", async () => {
  const src = readFileSync("src/app/api/conversations/route.ts", "utf8");
  assert.match(src, /import \{ enrichConversationRows, type ListRow \} from "@\/lib\/conversationRows";/, "the enrichment is imported, not inlined: two copies would drift, and the drift would be back to 2N");
  assert.match(src, /const enriched = await enrichConversationRows\(db, convs, user\.id, now\);/, "and the route hands it the db, the rows, the reader and the server clock");
  const get = src.slice(src.indexOf("export async function GET"), src.indexOf("export async function POST"));
  assert.ok(!/convs\.map\(async/.test(get), "the per-row async map is gone: that map was the 2N");
  const afterSelect = get.slice(get.indexOf("const enriched"));
  assert.ok(!/await db\.(get|all)\(/.test(afterSelect), "and nothing queries after the main SELECT except through the library");
});

console.log(
  failed
    ? `\n${passed}/${passed + failed} conversation-rows checks passed\nCONVERSATION ROWS BROKEN`
    : `\n${passed}/${passed + failed} conversation-rows checks passed\nCONVERSATION ROWS VERIFIED`
);
process.exit(failed ? 1 : 0);
