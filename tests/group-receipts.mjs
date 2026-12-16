// Group read receipts: every message in a group chat shows how many of the
// members who were already there when it was sent have opened the chat past
// it ("seen by N of M"), as an eye + k/n beside the time in the bubble.
//
// Reported from a phone looking at a 2-member group: "each message in the
// group chat I want you to show how many members have seen each message".
// The data already existed in pieces — conversation_members.last_read_at
// advances every time a member's app actually opens the chat — but nothing
// turned it into a per-message count, and one missing column made an honest
// count impossible: a link-joiner's last_read_at starts at JOIN time, so
// without joined_at every message from before they arrived would count as
// "seen by them" forever.
//
// Pinned here:
//   * the messages route returns seen_by / seen_of per message, the audience
//     excluding the sender and anyone who joined after the message;
//   * joined_at exists, migrates, and is stamped on every join path;
//   * the bubble renders the count only in groups, sky-blue when complete;
//   * LIVE: a solo founder's first message has an audience of zero; a
//     link-joiner never inflates it; a message sent after the join reads
//     0/1 then 1/1 once the other member opens the chat.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { openTestDb } from "./lib/testdb.mjs";

const routeSrc = await readFile(new URL("../src/app/api/conversations/[id]/messages/route.ts", import.meta.url), "utf8");
const dbSrc = await readFile(new URL("../src/lib/db.ts", import.meta.url), "utf8");
const joinSrc = await readFile(new URL("../src/app/api/conversations/join/route.ts", import.meta.url), "utf8");
const createSrc = await readFile(new URL("../src/app/api/conversations/route.ts", import.meta.url), "utf8");
const chatSrc = await readFile(new URL("../src/components/WhatsAppChat.tsx", import.meta.url), "utf8");
const typesSrc = await readFile(new URL("../src/components/types.ts", import.meta.url), "utf8");

const BASE = process.env.KORA_BASE || "http://127.0.0.1:3000";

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

check("the messages route counts reads per message, per sender", () => {
  assert.match(routeSrc, /SELECT user_id, last_read_at, COALESCE\(joined_at, 0\) as joined_at FROM conversation_members/, "the route must read every member's read cursor once");
  assert.match(routeSrc, /cm\.user_id !== senderId && Number\(cm\.joined_at \|\| 0\) <= createdAt/, "the audience must exclude the sender and later joiners");
  assert.match(routeSrc, /Number\(cm\.last_read_at \|\| 0\) >= createdAt/, "a member counts as seen only once their cursor passes the message");
  assert.match(routeSrc, /seen_by: seenBy,\n\s*seen_of: audience\.length,/, "each message must carry its seen count and its denominator");
});

check("joined_at exists, migrates, and is stamped on every join path", () => {
  assert.match(dbSrc, /ALTER TABLE conversation_members ADD COLUMN joined_at INTEGER NOT NULL DEFAULT 0/, "the migration must add joined_at");
  assert.match(joinSrc, /last_read_at, is_admin, joined_at\) VALUES \(\?, \?, \?, 0, \?\)/, "a link-join must stamp joined_at");
  assert.equal((createSrc.match(/last_read_at, joined_at\) VALUES/g) || []).length, 3, "group create and direct create must stamp joined_at on every insert");
});

check("the bubble shows the count in groups only", () => {
  assert.match(chatSrc, /data-seen-count/, "the bubble must render a seen-count chip");
  assert.match(chatSrc, /Boolean\(activeConv\?\.is_group\) && Number\(m\.seen_of \|\| 0\) > 0/, "the chip is a group affordance and hides when nobody else was there");
  assert.match(chatSrc, /Number\(m\.seen_by \|\| 0\) >= Number\(m\.seen_of \|\| 0\) \? "text-sky-400"/, "a fully seen message turns the same blue as a read tick");
  assert.match(typesSrc, /seen_by\?: number;\n\s*seen_of\?: number;/, "the Message type must carry the receipt");
});

// ---------------------------------------------------------------- live flow
const api = async (path, opts = {}, token) => {
  const res = await fetch(BASE + path, {
    ...opts,
    headers: {
      ...(opts.body ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Cookie: `kora_session=${token}` } : {}),
      ...(opts.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
};

const suffix = Date.now();
const mkUser = (d, tag) => {
  const token = `grtok_${tag}_${suffix}`;
  d.prepare("INSERT INTO users (id, username, email, password_hash, display_name, role, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)").run(
    `usr_${tag}_${suffix}`,
    `${tag}_${suffix}`,
    `${tag}_${suffix}@elsku.test`,
    "",
    `${tag} receipts`,
    "user",
    Date.now(),
    Date.now()
  );
  d.prepare("INSERT INTO sessions (id, user_id, token_hash, user_agent, expires_at, created_at) VALUES (?,?,?,?,?,?)").run(
    `sess_${tag}_${suffix}`,
    `usr_${tag}_${suffix}`,
    createHash("sha256").update(token).digest("hex"),
    "group-receipts",
    Date.now() + 3_600_000,
    Date.now()
  );
  return token;
};

const live = (label, fn) => ({ label, fn });

const planned = [
  live("a founder's first message has an audience of zero", async (ctx) => {
    const m1 = ctx.messages("A").find((m) => m.tag === "m1");
    assert.equal(m1.seen_of, 0, "nobody else was a member when m1 was sent");
    assert.equal(m1.seen_by, 0);
  }),
  live("a link-joiner never inflates messages sent before they joined", async (ctx) => {
    const m1 = ctx.messages("B").find((m) => m.tag === "m1");
    assert.equal(m1.seen_of, 0, "B joined after m1: B is not part of m1's audience");
  }),
  live("a post-join message starts at 0 of 1", async (ctx) => {
    const m2 = ctx.messages("A-before-B-read").find((m) => m.tag === "m2");
    assert.equal(m2.seen_of, 1, "B was a member when m2 was sent");
    assert.equal(m2.seen_by, 0, "B had not opened the chat yet");
  }),
  live("opening the chat moves the count to 1 of 1, for both sides", async (ctx) => {
    for (const view of ["A-after-B-read", "B-after-B-read"]) {
      const m2 = ctx.messages(view).find((m) => m.tag === "m2");
      assert.equal(m2.seen_by, 1, `${view}: B's open must count`);
      assert.equal(m2.seen_of, 1);
    }
  }),
  live("the join system message counts the founder as its audience", async (ctx) => {
    const joined = ctx.messages("A-after-B-read").filter((m) => Number(m.is_system) === 1 && /joined/i.test(m.content || ""));
    assert.ok(joined.length >= 1, "the join event message should exist");
    const j = joined[joined.length - 1];
    assert.equal(j.seen_of, 1, "the founder is the only eligible reader of B's join event");
    assert.equal(j.seen_by, 1, "the founder has the chat open right now");
  }),
];

const run = async () => {
  const health = await fetch(`${BASE}/api/health`).then((r) => r.ok).catch(() => false);
  if (!health) throw new Error(`no live server at ${BASE} — start it (npm run start) so the receipt flow can run`);

  const d = openTestDb();
  const tokenA = mkUser(d, "gra");
  const tokenB = mkUser(d, "grb");
  d.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  d.close();

  let gid = "";
  try {
    // Act 1: A founds a group alone and speaks into an empty room.
    const grp = await api("/api/conversations", { method: "POST", body: JSON.stringify({ is_group: true, title: `Receipts ${suffix}` }) }, tokenA);
    assert.equal(grp.status, 201, `group create: ${JSON.stringify(grp.data)}`);
    gid = grp.data.id;
    const send1 = await api(`/api/conversations/${gid}/messages`, { method: "POST", body: JSON.stringify({ content: "m1 hello empty room" }) }, tokenA);
    assert.equal(send1.status, 201, `send m1: ${JSON.stringify(send1.data)}`);
    const tag = (list, t) => list.map((m) => ({ ...m, tag: m.content === "m1 hello empty room" ? "m1" : m.content === "m2 after join" ? "m2" : m.tag || "" }));
    const viewA1 = await api(`/api/conversations/${gid}/messages`, {}, tokenA);
    assert.equal(viewA1.status, 200);

    // Act 2: B arrives through an invite link AFTER m1 existed.
    const inv = await api(`/api/conversations/${gid}/invite`, { method: "POST", body: JSON.stringify({}) }, tokenA);
    assert.equal(inv.status, 200, `invite: ${JSON.stringify(inv.data)}`);
    const joined = await api("/api/conversations/join", { method: "POST", body: JSON.stringify({ invite_code: inv.data.invite_code }) }, tokenB);
    assert.ok([200, 201].includes(joined.status), `join: ${JSON.stringify(joined.data)}`);
    const viewB1 = await api(`/api/conversations/${gid}/messages`, {}, tokenB);
    assert.equal(viewB1.status, 200);

    // Act 3: A speaks again — now there is somebody to see it. B opens the
    // chat (that GET is B's read), then both sides are asked what they see.
    const send2 = await api(`/api/conversations/${gid}/messages`, { method: "POST", body: JSON.stringify({ content: "m2 after join" }) }, tokenA);
    assert.equal(send2.status, 201, `send m2: ${JSON.stringify(send2.data)}`);
    const viewA2 = await api(`/api/conversations/${gid}/messages`, {}, tokenA);
    const viewB2 = await api(`/api/conversations/${gid}/messages`, {}, tokenB);
    const viewA3 = await api(`/api/conversations/${gid}/messages`, {}, tokenA);

    const ctx = {
      messages: (view) =>
        tag(
          (
            {
              A: viewA1,
              B: viewB1,
              "A-before-B-read": viewA2,
              "B-after-B-read": viewB2,
              "A-after-B-read": viewA3,
            }[view] || { data: { messages: [] } }
          ).data.messages || [],
          view
        ),
    };
    for (const step of planned) {
      checks += 1;
      try {
        await step.fn(ctx);
        console.log(`  ok  ${step.label}`);
      } catch (err) {
        failures += 1;
        console.log(`  FAIL  ${step.label}\n        ${err.message}`);
      }
    }
  } finally {
    const d2 = openTestDb();
    d2.prepare("DELETE FROM sessions WHERE user_id IN (?,?)").run(`usr_gra_${suffix}`, `usr_grb_${suffix}`);
    if (gid) {
      d2.prepare("DELETE FROM messages WHERE conversation_id = ?").run(gid);
      d2.prepare("DELETE FROM conversations WHERE id = ?").run(gid);
    }
    d2.prepare("DELETE FROM users WHERE id IN (?,?)").run(`usr_gra_${suffix}`, `usr_grb_${suffix}`);
    d2.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    d2.close();
  }
};

try {
  await run();
} catch (err) {
  failures += 1;
  console.log(`  FAIL  live receipt flow\n        ${err.message}`);
}

console.log(`\n${checks - failures}/${checks} group-receipt checks passed`);
if (failures > 0) process.exit(1);
