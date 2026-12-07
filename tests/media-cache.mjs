/**
 * Media caching contract.
 *
 * Two things matter here and they pull in opposite directions:
 *  - a data-saver app must not re-download the same image on every scroll;
 *  - gated files (paid store deliverables, chat media) must not be readable by
 *    someone who is not entitled to them — including via a conditional request.
 *
 * So: public media is immutable and cached for a year; gated media is private,
 * revalidatable via a strong ETag, and access is checked *before* any 304 is
 * produced.
 *
 * Run against a dev server started with KORA_SEED_DEMO=1:
 *   npm run dev   (in another terminal)
 *   npm run test:media
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";

const BASE = "http://127.0.0.1:3000";
const sfx = Date.now().toString().slice(-6);
const { openTestDb } = await import("./lib/testdb.mjs");

async function mkUser(name) {
  const now = Date.now(), id = `usr_${crypto.randomBytes(9).toString("hex")}`;
  const db = openTestDb();
  const salt = crypto.randomBytes(16).toString("hex");
  db.prepare(
    `INSERT INTO users (id, username, email, password_hash, display_name, role, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?)`
  ).run(id, name, `${name}@kora.social`, `${salt}:${crypto.scryptSync("x", salt, 64).toString("hex")}`, name, "user", now, now);
  const token = crypto.randomBytes(32).toString("hex");
  db.prepare(
    `INSERT INTO sessions (id, user_id, token_hash, user_agent, expires_at, created_at) VALUES (?,?,?,?,?,?)`
  ).run(`ses_${crypto.randomBytes(9).toString("hex")}`, id, crypto.createHash("sha256").update(token).digest("hex"), "t", now + 864e5, now);
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  db.close();
  return { id, name, cookie: `kora_session=${token}` };
}

const api = async (p, o = {}, c = "") => {
  const h = { ...(o.headers || {}), ...(c ? { cookie: c } : {}) };
  if (o.body) h["content-type"] = "application/json";
  const r = await fetch(`${BASE}${p}`, { ...o, headers: h });
  const t = await r.text(); let d = {}; try { d = JSON.parse(t); } catch {}
  return { status: r.status, data: d, headers: r.headers };
};

// A real 1x1 PNG, so magic-byte validation passes.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
);

async function upload(cookie, purpose) {
  const fd = new FormData();
  fd.append("file", new Blob([PNG], { type: "image/png" }), "px.png");
  if (purpose) fd.append("purpose", purpose);
  const r = await fetch(`${BASE}/api/media/upload`, { method: "POST", body: fd, headers: { cookie } });
  const d = await r.json().catch(() => ({}));
  return { status: r.status, asset: d.asset, error: d.error };
}

await fetch(`${BASE}/api/health`);

console.log("\n== public media ==");
const owner = await mkUser(`med_${sfx}`);
const pub = await upload(owner.cookie, "post");
console.log("upload →", pub.status, pub.asset?.url || pub.error);
assert.equal(pub.status, 201);
const pubUrl = pub.asset.url;

// The hash is stored at upload time, not computed per request.
{
  const db = openTestDb();
  const row = db.prepare("SELECT content_hash FROM media_assets WHERE id = ?").get(pub.asset.id);
  db.close();
  console.log("stored content_hash:", (row?.content_hash || "").slice(0, 16) + "…");
  assert.equal(row.content_hash.length, 64, "sha-256 hex must be stored at upload");
}

const first = await fetch(`${BASE}${pubUrl}`);
assert.equal(first.status, 200);
const cc = first.headers.get("cache-control");
const etag = first.headers.get("etag");
const body = Buffer.from(await first.arrayBuffer());
console.log("cache-control:", cc, "| etag:", etag);
assert.match(cc, /public/, "public content must be publicly cacheable");
assert.match(cc, /immutable/, "public content is content-addressed and immutable");
assert.ok(etag && etag.startsWith('"'));
assert.equal(etag, `"${crypto.createHash("sha256").update(PNG).digest("hex")}"`, "ETag is the sha-256 of the bytes");

// Revalidation: the browser sends If-None-Match and gets no body back.
const reval = await fetch(`${BASE}${pubUrl}`, { headers: { "if-none-match": etag } });
console.log("revalidation →", reval.status);
assert.equal(reval.status, 304, "a matching ETag must produce a 304 with no body");
assert.equal(Number(reval.headers.get("content-length") || 0), 0);
const assert304Body = await reval.text();
assert.equal(assert304Body, "");
console.log("304 carried", assert304Body.length, "bytes of body (must be 0)");

console.log("\n== gated media ==");
const seller = await mkUser(`sel_${sfx}`);
const gated = await upload(seller.cookie, "store");
console.log("store upload →", gated.status);
assert.equal(gated.status, 201);
const gatedUrl = gated.asset.url;

// A signed-in stranger is refused, and gets no useful cache headers.
const stranger = await mkUser(`str_${sfx}`);
const refused = await fetch(`${BASE}${gatedUrl}`, { headers: { cookie: stranger.cookie } });
console.log("stranger →", refused.status);
assert.equal(refused.status, 403);
const refusedCc = refused.headers.get("cache-control") || "";
assert.ok(!/public/.test(refusedCc), "a refused gated file must never be publicly cacheable");

// Signed out is a 401, not a 403 (so the client knows to offer sign-in).
const anon = await fetch(`${BASE}${gatedUrl}`);
console.log("signed out →", anon.status);
assert.equal(anon.status, 401);

// The owner may read it, and the response is private + revalidatable.
const owned = await fetch(`${BASE}${gatedUrl}`, { headers: { cookie: seller.cookie } });
assert.equal(owned.status, 200);
const ownedCc = owned.headers.get("cache-control");
const ownedEtag = owned.headers.get("etag");
console.log("owner cache-control:", ownedCc);
assert.match(ownedCc, /private/, "gated content must be private, never a shared cache");
assert.ok(!/no-store/.test(ownedCc), "gated content should revalidate, not be re-downloaded every time");
assert.ok(ownedEtag && ownedEtag.startsWith('"'), "gated content needs an ETag to revalidate");

// The owner's 304 works...
const owned304 = await fetch(`${BASE}${gatedUrl}`, {
  headers: { cookie: seller.cookie, "if-none-match": ownedEtag },
});
console.log("owner revalidation →", owned304.status);
assert.equal(owned304.status, 304);

// ...but a stranger presenting the same ETag gets 403, NOT 304. Access is
// decided before the conditional is honoured, so a validator can't be used to
// confirm/obtain a file you are not entitled to.
const stranger304 = await fetch(`${BASE}${gatedUrl}`, {
  headers: { cookie: stranger.cookie, "if-none-match": ownedEtag },
});
console.log("stranger with the owner's ETag →", stranger304.status);
assert.equal(stranger304.status, 403, "a 304 must never be reachable without entitlement");

// A wrong ETag still returns the bytes.
const stale = await fetch(`${BASE}${gatedUrl}`, {
  headers: { cookie: seller.cookie, "if-none-match": '"nope"' },
});
console.log("stale ETag →", stale.status);
assert.equal(stale.status, 200);

console.log("\nMEDIA CACHE VERIFIED");
