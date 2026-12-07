/**
 * Pre-flight checks for the three areas that were previously "shipped but thin":
 *
 *   1. Legal: pages render anonymously, /api/auth/me advertises the current
 *      policy version, acceptance is refused without a session and is recorded
 *      (and audited) with it.
 *   2. Errors: browser crashes reach the admin feed, near-identical crashes
 *      collapse into one row, only admins can read it, resolving removes a row
 *      from the open list and a repeat reopens it.
 *   3. Analytics: unknown events are rejected, only signed-in users can track,
 *      and the server records post/comment/story/report/pro events itself.
 *
 * Run against a dev server started with KORA_SEED_DEMO=1:
 *   npm run dev   (in another terminal)
 *   node tests/analytics-legal-errors.mjs
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
const BASE = "http://127.0.0.1:3000";
const sfx = Date.now().toString().slice(-6);
const { DatabaseSync } = await import("node:sqlite");
const { readdirSync } = await import("node:fs");
const dir = ".wrangler/state/v3/d1/miniflare-D1DatabaseObject";
const dbFile = () => readdirSync(dir).find((f) => f.endsWith(".sqlite") && f !== "metadata.sqlite");
const open = () => new DatabaseSync(`${dir}/${dbFile()}`);
async function mkUser(name, role = "user", accepted = "") {
  const db = open(); const now = Date.now(), id = `usr_${crypto.randomBytes(9).toString("hex")}`;
  const salt = crypto.randomBytes(16).toString("hex");
  db.prepare(`INSERT INTO users (id, username, email, password_hash, display_name, role, policy_accepted_version, policy_accepted_at, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)`)
    .run(id, name, `${name}@kora.social`, `${salt}:${crypto.scryptSync("x", salt, 64).toString("hex")}`, name, role, accepted, accepted ? now : 0, now, now);
  const token = crypto.randomBytes(32).toString("hex");
  db.prepare(`INSERT INTO sessions (id, user_id, token_hash, user_agent, expires_at, created_at) VALUES (?,?,?,?,?,?)`)
    .run(`ses_${crypto.randomBytes(9).toString("hex")}`, id, crypto.createHash("sha256").update(token).digest("hex"), "f", now + 864e5, now);
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)"); db.close();
  return { id, name, cookie: `kora_session=${token}` };
}
const api = async (p, o = {}, c = "") => {
  const h = { ...(o.headers || {}), ...(c ? { cookie: c } : {}) };
  if (o.body) h["content-type"] = "application/json";
  const r = await fetch(`${BASE}${p}`, { ...o, headers: h });
  const t = await r.text(); let d = {}; try { d = JSON.parse(t); } catch {}
  return { status: r.status, data: d, raw: t };
};
await fetch(`${BASE}/api/health`);

/* ============ 2. LEGAL / CONSENT ============ */
console.log("\n== legal ==");
for (const path of ["/legal/terms", "/legal/privacy"]) {
  const r = await fetch(`${BASE}${path}`);
  const html = await r.text();
  console.log(`${path} →`, r.status, "|", html.length, "bytes");
  assert.equal(r.status, 200);
}
// anonymous must be told the current policy version
const anon = await api("/api/auth/me");
console.log("anon me → policy_version:", anon.data.policy_version, "| user:", anon.data.user);
assert.equal(anon.status, 200);
assert.match(anon.data.policy_version, /^terms:\d{4}-\d{2}-\d{2}\+privacy:\d{4}-\d{2}-\d{2}$/);

// unauthenticated acceptance is refused
const anonAccept = await api("/api/legal/accept", { method: "POST" });
console.log("anon accept →", anonAccept.status);
assert.equal(anonAccept.status, 401);

// a fresh account has accepted nothing
const fresh = await mkUser(`legal_${sfx}`);
const me1 = await api("/api/auth/me", {}, fresh.cookie);
console.log("fresh user accepted_version:", JSON.stringify(me1.data.user.policy_accepted_version));
assert.equal(me1.data.user.policy_accepted_version, "");
assert.notEqual(me1.data.user.policy_accepted_version, me1.data.policy_version, "must be gated until accepted");

// accept, then the gate opens
const acc = await api("/api/legal/accept", { method: "POST" }, fresh.cookie);
console.log("accept →", acc.status, JSON.stringify(acc.data));
assert.equal(acc.status, 200);
assert.equal(acc.data.version, me1.data.policy_version);

const me2 = await api("/api/auth/me", {}, fresh.cookie);
assert.equal(me2.data.user.policy_accepted_version, me1.data.policy_version, "acceptance must be recorded");
assert.ok(Number(me2.data.user.policy_accepted_at) > 0);

// the acceptance is audited
{
  const db = open();
  const audit = db.prepare("SELECT action, details FROM audit_logs WHERE actor_id = ? AND action = 'legal.accept'").get(fresh.id);
  db.close();
  console.log("audit row:", JSON.stringify(audit));
  assert.ok(audit, "acceptance must be in the audit log");
}

/* ============ 3. ERROR VISIBILITY ============ */
console.log("\n== errors ==");
const admin = await mkUser(`adm_${sfx}`, "admin");
const normal = await mkUser(`usr_${sfx}`);

const denied = await api("/api/admin/errors", {}, normal.cookie);
console.log("non-admin feed →", denied.status);
assert.equal(denied.status, 403);

// a browser crash is recorded, and grouped with a near-identical one
const crash1 = await fetch(`${BASE}/api/client-errors`, {
  method: "POST",
  headers: { "content-type": "application/json", cookie: fresh.cookie },
  body: JSON.stringify({ message: `Cannot read properties of undefined (reading 'x') usr_9f2a11`, path: "/feed" }),
});
const crash2 = await fetch(`${BASE}/api/client-errors`, {
  method: "POST",
  headers: { "content-type": "application/json", cookie: fresh.cookie },
  body: JSON.stringify({ message: `Cannot read properties of undefined (reading 'x') usr_1c7b42`, path: "/feed" }),
});
console.log("client crash reports →", crash1.status, crash2.status);
assert.equal(crash1.status, 200);
assert.equal(crash2.status, 200);
await new Promise((r) => setTimeout(r, 500));

const feed = await api("/api/admin/errors?limit=50&status=all", {}, admin.cookie);
console.log("admin feed →", feed.status, "| rows:", feed.data.errors?.length, "| open:", feed.data.open_count);
assert.equal(feed.status, 200);
const clientRows = feed.data.errors.filter((e) => e.source === "client");
console.log("client rows:", clientRows.map((r) => `${r.message.slice(0, 45)}… x${r.hits}`));
assert.ok(clientRows.length >= 1, "browser crashes must reach the admin feed");
const groupedRow = clientRows.find((r) => r.hits >= 2);
assert.ok(groupedRow, "two near-identical crashes must collapse into one row with hits>=2");
assert.ok(groupedRow.fingerprint.length > 0, "rows carry a fingerprint");

// resolve it, and confirm it leaves the open list
const resolve = await api("/api/admin/errors", {
  method: "PATCH",
  body: JSON.stringify({ ids: [groupedRow.id], status: "resolved" }),
}, admin.cookie);
console.log("resolve →", resolve.status, JSON.stringify(resolve.data));
assert.equal(resolve.status, 200);

const openOnly = await api("/api/admin/errors?status=open", {}, admin.cookie);
assert.ok(!openOnly.data.errors.some((e) => e.id === groupedRow.id), "resolved errors leave the open list");

const resolvedOnly = await api("/api/admin/errors?status=resolved", {}, admin.cookie);
assert.ok(resolvedOnly.data.errors.some((e) => e.id === groupedRow.id), "resolved errors are still findable");

// a resolved error that happens again is reopened, not duplicated
await fetch(`${BASE}/api/client-errors`, {
  method: "POST",
  headers: { "content-type": "application/json", cookie: fresh.cookie },
  body: JSON.stringify({ message: `Cannot read properties of undefined (reading 'x') usr_555555`, path: "/feed" }),
});
await new Promise((r) => setTimeout(r, 500));
const afterReopen = await api("/api/admin/errors?limit=50&status=open", {}, admin.cookie);
const reopened = afterReopen.data.errors.find((e) => e.id === groupedRow.id);
console.log("reopened after a repeat:", Boolean(reopened), "| hits:", reopened?.hits);
assert.ok(reopened, "a resolved error that happens again must reopen");
assert.equal(reopened.status, "open");

// resolve-all
const all = await api("/api/admin/errors", { method: "PATCH", body: JSON.stringify({ all: true, status: "resolved" }) }, admin.cookie);
console.log("resolve all →", all.status, JSON.stringify(all.data));
assert.equal(all.status, 200);

/* ============ 4. ANALYTICS ============ */
console.log("\n== analytics ==");
const bad = await api("/api/analytics", { method: "POST", body: JSON.stringify({ event: "totally_made_up" }) }, fresh.cookie);
console.log("unknown event →", bad.status, "| whitelist length:", bad.data.allowed?.length);
assert.equal(bad.status, 400);
assert.ok(Array.isArray(bad.data.allowed) && bad.data.allowed.includes("post_created"));

const anonTrack = await api("/api/analytics", { method: "POST", body: JSON.stringify({ event: "app_open" }) });
console.log("anonymous tracking →", anonTrack.status);
assert.equal(anonTrack.status, 401);

const good = await api("/api/analytics", { method: "POST", body: JSON.stringify({ event: "app_open", platform: "android" }) }, fresh.cookie);
console.log("valid event →", good.status);
assert.equal(good.status, 200);

// server-side events fire from the endpoints that do the work
const actor = await mkUser(`an_${sfx}`);
const created = await api("/api/posts", { method: "POST", body: JSON.stringify({ content: `analytics ${sfx}` }) }, actor.cookie);
console.log("post →", created.status, "| id:", created.data.id || created.data.post?.id);
const postId = created.data.id || created.data.post?.id;
assert.ok(postId, "post creation must return an id");
const myPost = { id: postId };
const cmt = await api(`/api/posts/${myPost.id}/comments`, { method: "POST", body: JSON.stringify({ content: "nice" }) }, actor.cookie);
console.log("comment →", cmt.status);
assert.ok([200, 201].includes(cmt.status));
await api("/api/stories", { method: "POST", body: JSON.stringify({ content: "hi", bg_color: "#00a884" }) }, actor.cookie);
const rep = await api("/api/reports", { method: "POST", body: JSON.stringify({ target_type: "post", target_id: myPost.id, reason: "test" }) }, actor.cookie);
console.log("report →", rep.status);
await new Promise((r) => setTimeout(r, 800));

{
  const db = open();
  const rows = db.prepare("SELECT event, COUNT(*) c FROM analytics_events WHERE user_id = ? GROUP BY event ORDER BY event").all(actor.id);
  db.close();
  console.log("events for the actor:", rows.map((r) => `${r.event}×${r.c}`).join(", "));
  const names = new Set(rows.map((r) => r.event));
  for (const required of ["post_created", "comment_created", "story_created", "report_created"]) {
    assert.ok(names.has(required), `${required} must be recorded server-side`);
  }
}

// pro / tip are recorded where the money moves
const buyer = await mkUser(`pro_${sfx}`);
{
  const db = open();
  db.prepare("UPDATE users SET wallet_balance_cents = 5000 WHERE id = ?").run(buyer.id);
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)"); db.close();
}
await api("/api/wallet/spend", { method: "POST", body: JSON.stringify({ type: "pro_subscription" }) }, buyer.cookie);
await new Promise((r) => setTimeout(r, 400));
{
  const db = open();
  const rows = db.prepare("SELECT event FROM analytics_events WHERE user_id = ?").all(buyer.id).map((r) => r.event);
  db.close();
  console.log("buyer events:", rows.join(", "));
  assert.ok(rows.includes("pro_purchased"), "pro purchase recorded server-side");
}

// the funnel tells the truth about its own coverage
const f = await api("/api/admin/funnel?cohort_days=30", {}, admin.cookie);
console.log("funnel →", f.status, JSON.stringify(f.data.funnel?.map((x) => [x.step, x.count])));
console.log("tracking_since:", f.data.tracking_since ? new Date(f.data.tracking_since).toISOString() : "none",
            "| partial_cohort:", f.data.partial_cohort);
assert.equal(f.status, 200);
const byStep = Object.fromEntries(f.data.funnel.map((s) => [s.step, s.count]));
assert.ok(byStep.first_post >= 1 && byStep.signup >= 0);
for (const s of f.data.funnel) assert.ok(s.pct_of_signups <= 100 || s.count === 0);
assert.equal(typeof f.data.partial_cohort, "boolean");

console.log("\nLEGAL + ERRORS + ANALYTICS VERIFIED");
