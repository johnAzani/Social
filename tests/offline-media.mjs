/**
 * Offline media: the bytes have a home on the phone.
 *
 * Elsku shipped an outbox that could carry text and nothing else. A photo or a
 * voice note tapped send while offline was refused out loud — honest, but a
 * refusal is not a feature, and WhatsApp-grade offline-first means the picture
 * you took in a tunnel is still there in the tunnel, on the train, and after a
 * phone restart. The missing piece was never the queue; it was a place to keep
 * the bytes. localStorage holds kilobytes. This is what IndexedDB is for.
 *
 * What was wrong, measured against the rules this product holds itself to:
 *
 *   1. NO BLOB STORE. Media bytes lived in a React state object. A refresh, a
 *      browser restart, or the OS reclaiming the tab destroyed them, so queueing
 *      media was not merely unimplemented — it was impossible without losing the
 *      person's photo the first time the screen went away.
 *   2. THE QUEUE WAS NOT SCOPED TO AN ACCOUNT. A queued item carried no owner.
 *      Queue offline, sign out, let somebody else sign in on the same phone, and
 *      the drain fires with THEIR session: your words arrive in your friend's
 *      chat attributed to them. With media attached, that is your photo sent by
 *      somebody else. This suite pins the owner guard.
 *   3. A PARTIAL SEND RE-PAID FOR THE BYTES. Upload succeeds, the response dies,
 *      the retry uploads again: two assets, twice the mobile data, and on a
 *      capped plan a real cost. The resolved asset URL is now persisted before
 *      the send that follows it, so a crash between the two resumes instead of
 *      repeating.
 *   4. NOTHING DETECTED BYTES THE BROWSER DROPPED. Safari and Chrome evict blob
 *      data under storage pressure while leaving the record behind. Reading such
 *      a record and uploading it sends an empty message. A record whose payload
 *      is missing or whose size no longer matches is now reported as gone, in
 *      words, and never sent.
 *   5. QUOTA WAS A COIN FLIP. Writing until the browser throws is how a phone
 *      ends up with a queue it cannot drain and no explanation. The store now
 *      measures its own budget before it writes, frees orphans when it must, and
 *      refuses with the free space named — while never freeing bytes a queued
 *      item still needs, because that would be losing content in silence.
 *
 * Layers: a real IndexedDB (fake-indexeddb) for the store's behaviour, the live
 * API for the post idempotency contract, and source pins for the components a
 * headless test cannot tap.
 *
 * Run: npm run test:offline-media   (needs the server on :3000)
 */

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { register } from "node:module";

register("./lib/tsx-loader.mjs", import.meta.url);
await import("fake-indexeddb/auto");

import { openTestDb } from "./lib/testdb.mjs";

const BASE = process.env.KORA_BASE || "http://127.0.0.1:3000";
const DAY = 24 * 60 * 60 * 1000;
const rand = (n = 6) => Math.random().toString(36).slice(2, 2 + n);
const created = { users: [], posts: [] };

function db() {
  return openTestDb();
}

process.on("exit", () => {
  try {
    const d = db();
    for (const id of created.posts) d.prepare("DELETE FROM posts WHERE id = ?").run(id);
    for (const id of created.users) {
      d.prepare("DELETE FROM sessions WHERE user_id = ?").run(id);
      d.prepare("DELETE FROM users WHERE id = ?").run(id);
    }
    d.close();
  } catch {
    /* prefix-matched litter is reset-test-data.mjs's job */
  }
});

async function api(path, opts = {}, cookie = "") {
  const headers = { ...(opts.headers || {}) };
  if (cookie) headers["cookie"] = cookie;
  if (opts.body !== undefined) {
    headers["content-type"] = "application/json";
    opts = { ...opts, body: JSON.stringify(opts.body) };
  }
  const res = await fetch(`${BASE}${path}`, { ...opts, headers });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

function makeUser(prefix) {
  const d = db();
  const now = Date.now();
  const id = `usr_${prefix}_${rand()}`;
  const username = `${prefix}_${String(Math.floor(Math.random() * 1e6)).padStart(6, "0")}`;
  try {
    d.prepare(
      `INSERT INTO users (id, username, email, password_hash, display_name, role, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'user', ?, ?)`
    ).run(id, username, `${username}@example.test`, "x", `${prefix} Tester`, now, now);
    const raw = `tok_${rand(12)}${rand(12)}`;
    d.prepare(`INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?)`).run(
      `ses_${prefix}_${rand()}`,
      id,
      createHash("sha256").update(raw).digest("hex"),
      now,
      now + DAY
    );
    created.users.push(id);
    return { id, username, cookie: `kora_session=${raw}` };
  } finally {
    d.close();
  }
}

function postRows(userId) {
  const d = db();
  try {
    return d.prepare("SELECT id, content, client_id FROM posts WHERE author_id = ?").all(userId);
  } finally {
    d.close();
  }
}

let passed = 0;
let failed = 0;
async function check(label, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ok  ${label}`);
  } catch (err) {
    failed += 1;
    console.log(`  FAIL  ${label}\n        ${String(err && err.message ? err.message : err).split("\n")[0]}`);
  }
}

const readIf = (rel) => {
  try {
    return readFileSync(new URL(rel, import.meta.url), "utf8");
  } catch {
    return "";
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// The store, against a real IndexedDB implementation.
// ─────────────────────────────────────────────────────────────────────────────

let store = null;
let storeError = null;
try {
  store = await import("../src/lib/mediaBlobStore.ts");
} catch (err) {
  storeError = err;
}

/** A byte pattern big enough to be unmistakable, small enough to be quick. */
function pngBytes(n = 4096, seed = 7) {
  const head = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
  const body = new Uint8Array(n);
  for (let i = 0; i < n; i++) body[i] = (i * seed) % 251;
  const out = new Uint8Array(head.length + body.length);
  out.set(head, 0);
  out.set(body, head.length);
  return out;
}

/**
 * Write fields straight onto a stored record, the way a browser that reclaimed
 * blob data would leave it: record present, payload not.
 */
async function rawPatch(id, patch) {
  const dbp = await new Promise((resolve, reject) => {
    const req = indexedDB.open(store.MEDIA_DB_NAME);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  try {
    const tx = dbp.transaction(store.MEDIA_STORE_NAME, "readwrite");
    const os = tx.objectStore(store.MEDIA_STORE_NAME);
    const rec = await new Promise((resolve, reject) => {
      const g = os.get(id);
      g.onsuccess = () => resolve(g.result);
      g.onerror = () => reject(g.error);
    });
    assert.ok(rec, `record ${id} must exist to be corrupted`);
    await new Promise((resolve, reject) => {
      const p = os.put({ ...rec, ...patch });
      p.onsuccess = () => resolve();
      p.onerror = () => reject(p.error);
    });
    await new Promise((resolve) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => resolve();
    });
  } finally {
    dbp.close();
  }
}

/**
 * Node 22 ships a `navigator` global with only a getter, so assignment throws.
 * defineProperty is how a test stands in for the browser's storage estimate.
 */
const setNav = (value) => {
  Object.defineProperty(globalThis, "navigator", { value, configurable: true, writable: true });
};

const stamp = (usage, quota) => {
  setNav({
    onLine: true,
    storage: {
      estimate: async () => ({ usage, quota }),
      persist: async () => true,
    },
  });
};

console.log("\nThe blob store: bytes that outlive the tab");

await check("the store module loads", () => {
  assert.equal(storeError, null, `src/lib/mediaBlobStore.ts did not load: ${storeError?.message}`);
  assert.equal(typeof store.storeMediaBlob, "function", "storeMediaBlob is the whole point");
  assert.equal(typeof store.readMediaBytes, "function");
});

await check("bytes survive a full close and reopen of the database", async () => {
  stamp(0, 1e9);
  const bytes = pngBytes(8192, 11);
  const saved = await store.storeMediaBlob({
    blob: new Blob([bytes], { type: "image/png" }),
    mime: "image/png",
    name: "tunnel.png",
    purpose: "chat",
    w: 900,
    h: 1600,
    bg: "1a2b3c",
    lqip: "",
    ownerId: "usr_owner_1",
    ref: "oq_item_1",
  });
  assert.equal(saved.ok, true, `storing refused: ${saved.reason}`);
  assert.match(saved.id, /^blb_/, "an id must be namespaced like every other local row");

  // A refresh, a browser restart, the OS reclaiming the tab: the connection is
  // gone and a later one must find the same bytes.
  store.closeMediaDb?.();
  const back = await store.readMediaBytes(saved.id);
  assert.equal(back.ok, true, `reading back failed: ${back.reason}`);
  const round = new Uint8Array(await back.file.arrayBuffer());
  assert.equal(round.length, bytes.length, "a byte was lost");
  assert.deepEqual(Array.from(round.slice(0, 4)), [0x89, 0x50, 0x4e, 0x47], "the magic bytes must come back intact");
  assert.equal(back.file.type, "image/png", "the mime must survive or the server refuses the upload");
  assert.equal(back.file.name, "tunnel.png");
  const meta = await store.getMediaMeta(saved.id);
  assert.equal(meta.w, 900, "the measured geometry is what reserves the box in the feed");
  assert.equal(meta.h, 1600);
  assert.equal(meta.bg, "1a2b3c");
  assert.equal(meta.ownerId, "usr_owner_1");
  assert.equal(meta.ref, "oq_item_1");
  assert.equal(meta.size, bytes.length);
  await store.deleteMediaBlob(saved.id);
});

await check("a type the server would refuse never reaches the phone's storage", async () => {
  stamp(0, 1e9);
  const before = await store.mediaStoreUsage();
  const res = await store.storeMediaBlob({
    blob: new Blob([new Uint8Array(64)], { type: "application/x-msdownload" }),
    mime: "application/x-msdownload",
    name: "setup.exe",
    purpose: "chat",
  });
  assert.equal(res.ok, false, "an unsupported type must be refused before it is written");
  assert.equal(res.failure, "unsupported");
  assert.match(res.reason, /Unsupported file type/, "the sentence must be the server's, not a paraphrase");
  const after = await store.mediaStoreUsage();
  assert.equal(after.count, before.count, "a refused byte must not be stored");
});

await check("an over-cap photo is refused before it occupies storage", async () => {
  stamp(0, 1e9);
  const before = await store.mediaStoreUsage();
  const cap = 5 * 1024 * 1024;
  const res = await store.storeMediaBlob({
    blob: { size: cap + 1, type: "image/jpeg" }, // a claim, not 5MB of memory
    mime: "image/jpeg",
    name: "huge.jpg",
    purpose: "post",
  });
  assert.equal(res.ok, false);
  assert.equal(res.failure, "too-large");
  assert.match(res.reason, /between 1 byte and 5MB/, "the cap must be named in the refusal");
  const after = await store.mediaStoreUsage();
  assert.equal(after.count, before.count);
});

await check("a full phone refuses with the free space named, not a shrug", async () => {
  const bytes = pngBytes(2048, 3);
  const size = bytes.length; // 2052 with its PNG header
  // Quota 10MB with 500 bytes left: room for nothing, and the photo is 2052.
  stamp(10_000_000 - 500, 10_000_000);
  const res = await store.storeMediaBlob({
    blob: new Blob([bytes], { type: "image/png" }),
    mime: "image/png",
    name: "nomeroom.png",
    purpose: "chat",
  });
  assert.equal(res.ok, false, "a phone with 100KB free must not be told the photo is queued");
  assert.equal(res.failure, "quota");
  assert.match(res.reason, /storage|space|full/i, "the reason must be about storage");
  assert.equal(res.freeBytes, 500, "the free space must be the device's own number, not a guess");
  assert.ok(size > 500, "the fixture must actually be bigger than the room left");
});

await check("eviction frees orphans oldest first and never touches queued bytes", async () => {
  // Each record is 1028 bytes. With a quota of 8000 the budget is 4000, so
  // three records plus a 1024-byte request do not fit (4108) but two do (3080):
  // exactly one orphan must be freed, the oldest, and the queued one is not the
  // store's to free no matter how old it is.
  stamp(0, 8000);
  const mk = async (name, ageMs, ref) => {
    const r = await store.storeMediaBlob({
      blob: new Blob([pngBytes(1024, 5)], { type: "image/png" }),
      mime: "image/png",
      name,
      purpose: "chat",
      ref,
      createdAt: Date.now() - ageMs,
    });
    assert.equal(r.ok, true, r.reason);
    return r.id;
  };
  const oldOrphan = await mk("old-orphan.png", 3 * DAY, "");
  const newOrphan = await mk("new-orphan.png", 1000, "");
  const queued = await mk("queued.png", 4 * DAY, "oq_keep_me");

  const freed = await store.evictOrphanMedia(1024);
  assert.ok(freed.freedCount >= 1, "orphans must be reclaimable");
  assert.equal(await store.getMediaMeta(oldOrphan), null, "the oldest orphan goes first");
  assert.ok(await store.getMediaMeta(queued), "bytes a queued item needs are not the store's to free");
  assert.ok(await store.getMediaMeta(newOrphan), "eviction stops as soon as it has enough");
  await store.deleteMediaBlob(newOrphan);
  await store.deleteMediaBlob(queued);
});

await check("bytes the browser dropped are reported gone, never sent empty", async () => {
  stamp(0, 1e9);
  const saved = await store.storeMediaBlob({
    blob: new Blob([pngBytes(3000, 13)], { type: "image/png" }),
    mime: "image/png",
    name: "evicted.png",
    purpose: "chat",
  });
  assert.equal(saved.ok, true, saved.reason);
  // Simulate the browser reclaiming the payload behind our back: the record
  // stays, the bytes and the size no longer agree. Written straight into the
  // same database — no production seam, because a test hook that mutates
  // somebody's photos is a bug waiting for a caller.
  await rawPatch(saved.id, { payload: null });
  const gone = await store.readMediaBytes(saved.id);
  assert.equal(gone.ok, false, "a record with no payload must not be uploaded");
  assert.equal(gone.failure, "gone");
  assert.match(gone.reason, /no longer|gone|re-?attach|again/i, "the person must be told to attach it again");
  await store.deleteMediaBlob(saved.id);

  const saved2 = await store.storeMediaBlob({
    blob: new Blob([pngBytes(2000, 17)], { type: "image/png" }),
    mime: "image/png",
    name: "shrunk.png",
    purpose: "chat",
  });
  await rawPatch(saved2.id, { size: 999_999 });
  const mismatch = await store.readMediaBytes(saved2.id);
  assert.equal(mismatch.ok, false, "a size that no longer matches is a dropped payload");
  assert.equal(mismatch.failure, "gone");
  await store.deleteMediaBlob(saved2.id);
});

await check("a resolved upload is persisted so a crash never pays twice", async () => {
  stamp(0, 1e9);
  const saved = await store.storeMediaBlob({
    blob: new Blob([pngBytes(1500, 19)], { type: "image/png" }),
    mime: "image/png",
    name: "resume.png",
    purpose: "post",
    ref: "pq_1",
  });
  assert.equal(saved.ok, true, saved.reason);
  const ok = await store.markMediaUploaded(saved.id, "/api/media/med_abc123");
  assert.equal(ok, true);
  store.closeMediaDb?.();
  const meta = await store.getMediaMeta(saved.id);
  assert.equal(meta.uploadedUrl, "/api/media/med_abc123", "the ack must survive a reopen");
  await store.deleteMediaBlob(saved.id);
});

await check("deleting frees the bytes and the preview URL with them", async () => {
  stamp(0, 1e9);
  const saved = await store.storeMediaBlob({
    blob: new Blob([pngBytes(1200, 23)], { type: "image/png" }),
    mime: "image/png",
    name: "delete-me.png",
    purpose: "chat",
  });
  assert.equal(saved.ok, true, saved.reason);
  const before = await store.mediaStoreUsage();
  assert.ok(before.count >= 1 && before.bytes >= 1200, "usage must count what is stored");
  const gone = await store.deleteMediaBlob(saved.id);
  assert.equal(gone, true);
  assert.equal(await store.getMediaMeta(saved.id), null);
  const after = await store.mediaStoreUsage();
  assert.equal(after.count, before.count - 1);
  assert.ok(after.bytes < before.bytes, "the bytes must be reclaimed, not orphaned");
});

await check("listing metadata never drags the bytes along", async () => {
  stamp(0, 1e9);
  const saved = await store.storeMediaBlob({
    blob: new Blob([pngBytes(4096, 29)], { type: "image/png" }),
    mime: "image/png",
    name: "list.png",
    purpose: "chat",
  });
  const list = await store.listMediaMeta();
  assert.ok(list.length >= 1, "the stored record must be listed");
  const mine = list.find((m) => m.id === saved.id);
  assert.ok(mine, "listed by id");
  assert.equal(mine.payload, undefined, "a settings screen must not read every photo to count them");
  assert.equal(mine.blob, undefined);
  await store.deleteMediaBlob(saved.id);
});

await check("a browser without IndexedDB is told, not thrown at", async () => {
  const savedIdb = globalThis.indexedDB;
  delete globalThis.indexedDB;
  store.closeMediaDb?.();
  try {
    assert.equal(store.blobStoreAvailable(), false, "availability must be askable up front");
    const res = await store.storeMediaBlob({
      blob: new Blob([pngBytes(64, 31)], { type: "image/png" }),
      mime: "image/png",
      name: "private.png",
      purpose: "chat",
    });
    assert.equal(res.ok, false);
    assert.equal(res.failure, "unavailable");
    assert.match(res.reason, /browser|private|storage/i, "the refusal must name the reason a person can act on");
    const back = await store.readMediaBytes("blb_nonsense");
    assert.equal(back.ok, false, "reading with no store must answer, not throw");
  } finally {
    globalThis.indexedDB = savedIdb;
    store.closeMediaDb?.();
  }
});

await check("persistent storage is asked for, because eviction is the enemy", async () => {
  let asked = 0;
  setNav({
    onLine: true,
    storage: {
      estimate: async () => ({ usage: 0, quota: 1e9 }),
      persist: async () => {
        asked += 1;
        return true;
      },
    },
  });
  store.closeMediaDb?.();
  const usage = await store.mediaStoreUsage();
  assert.ok(asked >= 1, "navigator.storage.persist() must be requested");
  assert.equal(usage.persisted, true, "the answer must be reported, not assumed");
  stamp(0, 1e9);
});

await check("the store refuses to grow without limit", () => {
  assert.ok(typeof store.STORE_SHARE_OF_QUOTA === "number" && store.STORE_SHARE_OF_QUOTA > 0 && store.STORE_SHARE_OF_QUOTA <= 1, "a share of the origin quota must be declared");
  assert.ok(store.STORE_HARD_CAP_BYTES > 0, "and a hard ceiling above it");
  const src = readIf("../src/lib/mediaBlobStore.ts");
  assert.match(src, /QuotaExceededError/, "the write itself can still throw; that path must exist");
});

// ─────────────────────────────────────────────────────────────────────────────
// The queue: whose bytes are these?
// ─────────────────────────────────────────────────────────────────────────────

const offlineCache = await import("../src/lib/offlineCache.ts");

console.log("\nThe queue: an account's bytes stay that account's");

await check("queueing media is possible at all", () => {
  assert.equal(typeof offlineCache.queueOfflineMessage, "function");
  const src = readIf("../src/lib/offlineCache.ts");
  assert.match(src, /mediaBlobId/, "a queued message must be able to carry stored bytes");
  assert.match(src, /readMediaBytes|mediaBlobStore/, "the flush must read those bytes back");
});

await check("a drain only sends what the signed-in account queued", () => {
  assert.equal(typeof offlineCache.drainableItems, "function", "the owner guard must be a pure, testable decision");
  const list = [
    { id: "a", ownerId: "usr_alice", status: "pending" },
    { id: "b", ownerId: "usr_bob", status: "pending" },
    { id: "c", ownerId: "", status: "pending" }, // written by an older build
  ];
  const asAlice = offlineCache.drainableItems(list, "usr_alice").map((i) => i.id);
  assert.deepEqual(asAlice, ["a", "c"], "another member's queue must be skipped, not sent");
  const anonymous = offlineCache.drainableItems(list, "").map((i) => i.id);
  assert.deepEqual(anonymous, ["c"], "signed out, nothing attributed to anybody may drain");
  assert.deepEqual(
    offlineCache.drainableItems(list, "usr_bob").map((i) => i.id),
    ["b", "c"],
    "and the owner's own items still drain"
  );
});

await check("a media-only message is still a message", () => {
  const src = readIf("../src/lib/offlineCache.ts");
  const normalizeFn = src.slice(src.indexOf("function normalize"), src.indexOf("export function getOfflineOutbox"));
  assert.ok(normalizeFn.length > 100, "normalize() must still exist to upgrade older rows");
  assert.match(normalizeFn, /mediaBlobId|mediaUrl/, "a photo with no caption must survive normalization");
  assert.ok(
    !/if \(!conversationId \|\| !content\) return null;/.test(normalizeFn),
    "the old 'content required' rule drops every media-only message"
  );
});

// ─────────────────────────────────────────────────────────────────────────────
// The live API: a post queued offline must not publish twice.
// ─────────────────────────────────────────────────────────────────────────────

const alice = makeUser("obm");

console.log("\nThe idempotency contract for posts");

await check("replaying a post client_id returns the post already written", async () => {
  const clientId = `obm_${rand(10)}`;
  const first = await api("/api/posts", { method: "POST", body: { content: "queued offline once", client_id: clientId } }, alice.cookie);
  assert.equal(first.status, 201, `first publish: ${first.status} ${JSON.stringify(first.data).slice(0, 200)}`);
  const id1 = String(first.data.id || "");
  assert.ok(id1, "the response must name the post");
  created.posts.push(id1);

  const replay = await api("/api/posts", { method: "POST", body: { content: "queued offline once", client_id: clientId } }, alice.cookie);
  assert.equal(replay.status, 200, `a replay must answer 200, got ${replay.status}`);
  assert.equal(replay.data.deduped, true, "and say that it was a replay");
  assert.equal(String(replay.data.id || replay.data.post?.id || ""), id1, "the same post, not a twin");

  const rows = postRows(alice.id).filter((r) => r.content === "queued offline once");
  assert.equal(rows.length, 1, `the ledger holds one post, found ${rows.length}`);
});

await check("a different key is a different post, and no key is never deduped", async () => {
  const a = await api("/api/posts", { method: "POST", body: { content: "two keys", client_id: `obm_${rand(10)}` } }, alice.cookie);
  const b = await api("/api/posts", { method: "POST", body: { content: "two keys", client_id: `obm_${rand(10)}` } }, alice.cookie);
  assert.equal(a.status, 201);
  assert.equal(b.status, 201);
  assert.notEqual(String(a.data.id), String(b.data.id), "distinct keys are distinct posts");
  created.posts.push(String(a.data.id), String(b.data.id));

  const c = await api("/api/posts", { method: "POST", body: { content: "no key at all" } }, alice.cookie);
  const d = await api("/api/posts", { method: "POST", body: { content: "no key at all" } }, alice.cookie);
  assert.equal(c.status, 201);
  assert.equal(d.status, 201);
  assert.notEqual(String(c.data.id), String(d.data.id), "a request without a key must never be swallowed as a replay");
  created.posts.push(String(c.data.id), String(d.data.id));
});

await check("the dedup key is scoped to the member who sent it", async () => {
  const bob = makeUser("obm");
  const clientId = `obm_shared_${rand(8)}`;
  const a = await api("/api/posts", { method: "POST", body: { content: "same key, different people", client_id: clientId } }, alice.cookie);
  const b = await api("/api/posts", { method: "POST", body: { content: "same key, different people", client_id: clientId } }, bob.cookie);
  assert.equal(a.status, 201);
  assert.equal(b.status, 201, "one member's key must not collide with another's");
  assert.notEqual(String(a.data.id), String(b.data.id));
  created.posts.push(String(a.data.id), String(b.data.id));
});

await check("the unique index exists and the column is additive", () => {
  const d = db();
  try {
    const cols = d.prepare("PRAGMA table_info(posts)").all().map((c) => c.name);
    assert.ok(cols.includes("client_id"), "posts.client_id must exist on a database that has booted");
    const idx = d.prepare("PRAGMA index_list(posts)").all().map((i) => i.name);
    assert.ok(idx.includes("idx_posts_client_id"), "the dedup index must exist");
  } finally {
    d.close();
  }
  const dbSrc = readIf("../src/lib/db.ts");
  const alterAt = dbSrc.indexOf("ALTER TABLE posts ADD COLUMN client_id");
  const indexAt = dbSrc.indexOf("idx_posts_client_id");
  assert.ok(alterAt > -1 && indexAt > -1, "both statements must be in the additive migrations");
  assert.ok(alterAt < indexAt, "the index must come AFTER the column or boot dies on every database");
});

// ─────────────────────────────────────────────────────────────────────────────
// The components: what a person sees.
// ─────────────────────────────────────────────────────────────────────────────

const chatSrc = readIf("../src/components/WhatsAppChat.tsx");
const appSrc = readIf("../src/components/ElskuApp.tsx");
const cacheSrc = readIf("../src/lib/offlineCache.ts");
const postsSrc = readIf("../src/lib/offlinePosts.ts");

console.log("\nThe surfaces");

await check("chat no longer refuses media offline — it keeps the bytes", () => {
  assert.ok(!/can't queue yet/.test(chatSrc), "the refusal must be gone, not softened");
  assert.match(chatSrc, /storeMediaBlob/, "the bytes go to the store");
  assert.match(chatSrc, /queueOfflineMessage\(\{[\s\S]{0,400}media:/, "and the queue carries them");
  assert.match(chatSrc, /Saved offline|queued/i, "the person is told, in words");
});

await check("a queued photo appears in the thread with its own preview", () => {
  const bubbles = chatSrc.slice(chatSrc.indexOf("outboxItems.map"));
  assert.ok(bubbles.length > 200, "the outbox bubbles must still render");
  assert.match(bubbles, /mediaBlobId/, "a bubble must know it carries media");
  assert.match(bubbles, /<QueuedMediaThumb/, "and show it");
  assert.match(bubbles, /waiting for connection/, "still wearing the waiting state");

  const thumb = chatSrc.slice(chatSrc.indexOf("function QueuedMediaThumb"), chatSrc.indexOf("export default function WhatsAppChat"));
  assert.ok(thumb.length > 300, "the preview must be a real component, not a class name");
  assert.match(thumb, /mediaObjectUrl/, "read back out of the store, so it survives a refresh and a reboot");
  assert.match(thumb, /<img/, "an image shows as an image");
  assert.match(thumb, /<audio/, "a voice note shows as a player");
  assert.match(thumb, /<video/, "a video shows as a video");
  assert.match(thumb, /kindNoun/, "and while the bytes resolve, the box says what it is");
});

await check("a voice note recorded offline is kept, not refused", () => {
  assert.match(chatSrc, /queueMediaOffline/, "one helper for photos and voice alike, so the rules cannot differ");
  const rec = chatSrc.slice(chatSrc.indexOf("mr.onstop"));
  const queueAt = rec.indexOf("queueMediaOffline");
  const uploadAt = rec.indexOf("/api/media/upload");
  assert.ok(queueAt > -1 && uploadAt > -1, "the recorder must both queue and upload");
  assert.ok(queueAt < uploadAt, "offline it stores before it ever tries the network");
});

await check("a refusal to store keeps the photo staged, and frees nothing it owes", () => {
  const branch = chatSrc.slice(chatSrc.indexOf("Offline, the commit point"), chatSrc.indexOf("const text = msgText.trim()"));
  assert.ok(branch.length > 400, "the offline attach path must exist");
  assert.match(branch, /stillStaged\.push\(\.\.\.items\.slice\(i\)\)/, "whatever was not queued stays staged");
  assert.match(branch, /setPendingMedia\(stillStaged\)/, "and the strip is rebuilt from what is left");
  assert.match(chatSrc, /deleteMediaBlob\(stored\.id\)/, "bytes stored for a queue row that failed to write are freed, not orphaned");
});

await check("a storage refusal is still said out loud", () => {
  assert.match(chatSrc, /storage is full|couldn't be saved|won't let|no room/i, "a phone that cannot keep the bytes must say so");
  assert.match(chatSrc, /draft is kept|kept here|re-?attach/i, "and must not pretend the draft vanished");
});

await check("the flush uploads bytes, persists the URL, then sends", () => {
  const region = cacheSrc.slice(cacheSrc.indexOf("export async function flushOfflineOutbox"));
  const helperAt = region.indexOf("async function uploadQueuedBytes");
  assert.ok(helperAt > -1, "the byte stage must live beside the flush that calls it");
  const body = region.slice(0, helperAt);
  const helper = region.slice(helperAt);

  // Inside the byte stage: read the record, then upload what it held.
  assert.ok(helper.indexOf("readMediaBytes") > -1, "the bytes are read back from the store");
  assert.ok(helper.indexOf("readMediaBytes") < helper.indexOf("/api/media/upload"), "before they are uploaded");
  assert.match(helper, /new AbortController/, "a hung upload must not hold the queue for ever");
  assert.match(helper, /MEDIA_UPLOAD_TIMEOUT_MS/, "and must have a stated limit");
  assert.match(helper, /kind: "permanent"/, "a policy refusal is permanent, not retryable");

  // Inside the flush: bytes first, the resolved URL persisted, then the send.
  const uploadStage = body.indexOf("uploadQueuedBytes(item)");
  const sendStage = body.indexOf("/messages`");
  assert.ok(uploadStage > -1 && sendStage > -1, "both stages must be in the drain");
  assert.ok(uploadStage < sendStage, "the bytes go up before the message that points at them");
  const markAt = body.indexOf("item.mediaUrl = up.url");
  assert.ok(markAt > uploadStage && markAt < sendStage, "the asset URL is taken off the upload");
  assert.ok(body.indexOf("markMediaUploaded") > markAt, "and recorded against the stored bytes");
  const persistAt = body.indexOf("writeOutbox([...kept, ...mine.slice(i), ...foreign])");
  assert.ok(persistAt > markAt && persistAt < sendStage, "persisted BEFORE the send, so a crash resumes instead of re-uploading");
  assert.match(body, /!item\.mediaUrl/, "an item that already holds an asset URL must not upload again");
});

await check("failed sends keep the bytes; only an ack or the author frees them", () => {
  const region = cacheSrc.slice(cacheSrc.indexOf("export async function flushOfflineOutbox"));
  const body = region.slice(0, region.indexOf("async function uploadQueuedBytes"));
  const ackAt = body.indexOf("if (res.ok)");
  assert.ok(ackAt > -1, "the ack branch must exist");
  assert.match(body.slice(ackAt, ackAt + 400), /deleteMediaBlob/, "an acknowledged send frees the bytes it carried");
  const refusals = body.slice(body.indexOf("if (res.status === 401)"));
  assert.ok(refusals.length > 300, "the refusal branches must still be there");
  assert.ok(!/deleteMediaBlob/.test(refusals), "no refusal, rate limit or dropped link may free somebody's photo");
  const byteStage = body.slice(body.indexOf("stage one"), body.indexOf("stage two"));
  assert.ok(!/deleteMediaBlob/.test(byteStage), "nor may a failed upload");
  const removeFn = cacheSrc.slice(cacheSrc.indexOf("export function removeOutboxItem"), cacheSrc.indexOf("export interface FlushResult"));
  assert.match(removeFn, /deleteMediaBlob/, "deleting a queued item must free its bytes");
});

await check("posts queue offline too, media and all", () => {
  assert.equal(storeError, null);
  assert.ok(postsSrc.length > 500, "src/lib/offlinePosts.ts must exist");
  assert.match(postsSrc, /queueOfflinePost/);
  assert.match(postsSrc, /flushOfflinePosts/);
  assert.match(postsSrc, /backoffMs/, "the post queue reuses the shipped backoff, it does not invent one");
  assert.match(postsSrc, /client_id|clientId/, "and the shipped idempotency contract");
  assert.match(postsSrc, /media_urls/, "a carousel queued offline must publish as a carousel");
  assert.match(postsSrc, /ownerId/, "scoped to the account that queued it");
});

await check("the composer hands the draft to the queue instead of losing it", () => {
  assert.match(appSrc, /queueOfflinePost/, "the composer must be able to queue a post");
  const submit = appSrc.slice(appSrc.indexOf("const handleCreatePost"));
  assert.ok(submit.length > 500);
  assert.match(submit, /storeMediaBlob/, "staged bytes are persisted before the sheet clears");
  assert.match(submit, /navigator\.onLine|isOffline/, "the offline branch must be reachable");
  assert.match(submit, /Saved offline|will publish|queued/i, "and announced");
});

await check("queued posts are visible, retryable and deletable", () => {
  assert.match(appSrc, /getOfflinePosts/, "the composer reads its own queue");
  assert.match(appSrc, /OFFLINE_POSTS_EVENT|elsku:offline-posts/, "and re-renders when it changes");
  assert.match(appSrc, /retryOfflinePost/, "a refused post must offer the way forward");
  assert.match(appSrc, /removeOfflinePost/, "and the only deletion is the author's");
  assert.match(appSrc, /flushOfflinePosts/, "the existing drain must carry posts too");
  assert.match(appSrc, /queued to publish/i, "the sheet must say what the row is");
  assert.match(appSrc, /queuedPosts\.length > 0[\s\S]{0,1200}failedReason/, "and a failed draft must show why it failed");
});

await check("the drain is scoped to the signed-in member, in both queues", () => {
  assert.match(appSrc, /flushOfflineOutbox\(meId\(\)\)/, "messages drain as the member who queued them");
  assert.match(appSrc, /flushOfflinePosts\(meId\(\)\)/, "and posts do too");
  assert.match(appSrc, /meRef\.current\?\.id/, "the id must be read at drain time, not captured at mount");
  assert.match(chatSrc, /ownerId: me\?\.id/, "chat stamps the owner on everything it queues");
  assert.match(appSrc, /ownerId: me\?\.id/, "and so does the composer");
});

await check("the offline banner names the queue it is holding", () => {
  const banner = appSrc.slice(appSrc.indexOf("Connection banner"), appSrc.indexOf("needsPolicyAcceptance &&"));
  assert.ok(banner.length > 200, "the banner must still be there");
  assert.match(banner, /queuedPosts\.length/, "a person offline must be told a post is waiting, not just that messages sync");
  assert.match(banner, /kept on this phone/i, "and where the photos are");
});

await check("the two size tables cannot drift apart", async () => {
  const { MAX_MEDIA_BYTES } = await import("../src/lib/media-limits.ts");
  const mediaSrc = readIf("../src/lib/media.ts");
  assert.match(mediaSrc, /from "\.\/media-limits"/, "the server must take its caps from the shared table");
  for (const mime of Object.keys(MAX_MEDIA_BYTES)) {
    assert.ok(mediaSrc.includes(`"${mime}"`), `${mime} is capped in one table and unknown to the other`);
  }
});

console.log("\nThe shared phone, the claim window, and the voice note");

await check("a claim in flight is protected; a claim from a dead tab is not", async () => {
  // Budget 4000 bytes (quota 8000, half). Two records of 1028 each fit; asking
  // for 3000 more does not, so eviction must choose — and the one it may take is
  // the claim a crashed tab never finished, not the one being written now.
  stamp(0, 8000);
  const fresh = await store.storeMediaBlob({
    blob: new Blob([pngBytes(1024, 37)], { type: "image/png" }),
    mime: "image/png",
    name: "claiming.png",
    purpose: "chat",
    ref: store.PENDING_CLAIM,
  });
  assert.equal(fresh.ok, true, fresh.reason);
  const wreck = await store.storeMediaBlob({
    blob: new Blob([pngBytes(1024, 41)], { type: "image/png" }),
    mime: "image/png",
    name: "wrecked-claim.png",
    purpose: "chat",
    ref: store.PENDING_CLAIM,
    createdAt: Date.now() - store.STALE_CLAIM_MS - 60_000,
  });
  assert.equal(wreck.ok, true, wreck.reason);

  const freed = await store.evictOrphanMedia(3000);
  assert.equal(freed.freedCount, 1, "exactly the abandoned claim is reclaimable");
  assert.equal(await store.getMediaMeta(wreck.id), null, "a claim no queue row ever collected must not strand megabytes for good");
  assert.ok(await store.getMediaMeta(fresh.id), "bytes being claimed this instant are not orphans, whatever another tab thinks");
  await store.deleteMediaBlob(fresh.id);
});

await check("one member's unsent drafts are not another's to read on a shared phone", () => {
  assert.match(chatSrc, /drainableItems\(getOfflineOutbox\(\)/, "chat bubbles are owner-scoped, not just conversation-scoped");
  assert.match(appSrc, /drainableItems\(getOfflinePosts\(\)/, "and so is the composer's queued-drafts row");
  assert.match(chatSrc, /ref: PENDING_CLAIM/, "chat claims bytes at store time");
  assert.match(appSrc, /ref: PENDING_CLAIM/, "and so does the composer");
});

await check("a phone that cannot save the queue back says so", () => {
  const reporters = appSrc.slice(appSrc.indexOf("const reportOutbox"), appSrc.indexOf("const onOnline"));
  assert.ok(reporters.length > 200, "both reporters must be there");
  assert.match(reporters, /storageError/, "a drain that could not persist its own state is not a clean drain");
  assert.match(reporters, /storage is full/i, "and it is told in the words a person can act on");
  const posts = appSrc.slice(appSrc.indexOf("const reportPosts"), appSrc.indexOf("const onOnline"));
  assert.match(posts, /storageError/, "for posts as well as messages");
});

await check("a voice note recorded offline is staged as bytes, not refused at the upload", () => {
  const confirm = appSrc.slice(appSrc.indexOf("const confirmVoiceNote"), appSrc.indexOf("const deleteVoiceNote"));
  assert.ok(confirm.length > 300, "the voice confirm path must exist");
  const offlineAt = confirm.indexOf("!navigator.onLine");
  const uploadAt = confirm.indexOf("uploadVoicePreview()");
  assert.ok(offlineAt > -1 && uploadAt > -1, "it must both branch offline and upload online");
  assert.ok(offlineAt < uploadAt, "offline it stages before it ever attempts a network upload");
  assert.match(confirm, /file,/, "the staged item carries the File, so the one submit path queues it");
  assert.match(confirm, /publishes when you're back online/i, "and the person is told what will happen");
});

console.log(`\n  ${passed} passed, ${failed} failed\n`);
if (failed > 0) {
  console.error("OFFLINE MEDIA BROKEN");
  process.exit(1);
}
console.log("OFFLINE MEDIA VERIFIED");
