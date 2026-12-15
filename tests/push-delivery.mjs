// End-to-end proof that a chat message actually produces a deliverable Web Push.
//
// Why this exists: every push path is best-effort and silent — `sendWebPush`
// swallows its own exceptions, `sendPhoneNotification` no-ops without permission,
// and an unset VAPID key makes the whole thing a no-op. "Configured" was never
// the same as "works", and nothing exercised the RFC 8291 encryption or the
// RFC 8292 authentication. This suite stands up a local stub push service and
// checks the bytes that arrive:
//
//   1. a fresh VAPID pair + a subscriber key pair, both generated here
//   2. the app's own /api/push/subscribe stores the subscription
//   3. one user messages another → the real sendWebPush path runs
//   4. the stub receives POST + aes128gcm body, validates the VAPID JWT against
//      the advertised key, and decrypts the payload back to the message text
//   5. /api/push/status reports the attempt, and 410 on a stale endpoint deletes it
//
// The stub lives in THIS process; the app under test runs on :3000 and is handed
// VAPID keys through the dev server's environment.
import assert from "node:assert/strict";
import http from "node:http";
import crypto from "node:crypto";
import { openTestDb } from "./lib/testdb.mjs";
import {
  generateSubscriberKeys,
  verifyVapidAuthorization,
  inspectAes128gcm,
  decryptAes128gcm,
} from "./lib/vapid.mjs";

const BASE = process.env.KORA_BASE || "http://127.0.0.1:3000";
const deliveries = [];
let stubPort = 0;

// ── Stub push service ────────────────────────────────────────────────────────
const stub = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", async () => {
    const body = Buffer.concat(chunks);
    const record = {
      method: req.method,
      path: req.url,
      headers: req.headers,
      body,
      // 410 = "this subscription is gone", which the app must act on
      reply: req.url.includes("gone") ? 410 : 201,
    };
    deliveries.push(record);
    res.writeHead(record.reply, { "content-type": "text/plain" });
    res.end(record.reply === 410 ? "gone" : "created");
  });
});
await new Promise((resolve) => stub.listen(0, "127.0.0.1", resolve));
stubPort = stub.address().port;
const stubOrigin = `http://127.0.0.1:${stubPort}`;

// ── Fixtures ─────────────────────────────────────────────────────────────────
// The VAPID public key is taken from the server, not generated here: a browser
// verifies the push against the key the app advertises, so that is the honest
// thing to check. (`k=` in the Authorization header must be signed by the
// matching private key, and must equal this value.)

async function api(path, opts = {}, cookie = "") {
  const headers = { ...(opts.headers || {}) };
  if (cookie) headers["cookie"] = cookie;
  if (opts.body && typeof opts.body !== "string") {
    headers["content-type"] = "application/json";
    opts = { ...opts, body: JSON.stringify(opts.body) };
  }
  const res = await fetch(`${BASE}${path}`, { ...opts, headers });
  const text = await res.text();
  let data = {};
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }
  const setCookie = res.headers.get("set-cookie");
  return { status: res.status, data, cookie: setCookie ? setCookie.split(";")[0] : "" };
}

/** Create a user + session exactly as the Google callback would, then return their cookie. */
function makeUser(prefix) {
  const db = openTestDb();
  const now = Date.now();
  const id = `usr_${crypto.randomBytes(9).toString("hex")}`;
  const username = `${prefix}_${crypto.randomBytes(3).toString("hex")}`;
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = `${salt}:${crypto.scryptSync(crypto.randomBytes(24).toString("hex"), salt, 64).toString("hex")}`;
  db.prepare(
    `INSERT INTO users (id, username, email, password_hash, display_name, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(id, username, `${username}@example.test`, hash, username, now, now);
  const rawToken = crypto.randomBytes(32).toString("hex");
  const tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");
  db.prepare(
    `INSERT INTO sessions (id, user_id, token_hash, user_agent, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(`ses_${crypto.randomBytes(9).toString("hex")}`, id, tokenHash, "push-test", now + 86_400_000, now);
  db.close();
  return { id, username, cookie: `kora_session=${rawToken}` };
}

function readDeliveryLog(userId) {
  const db = openTestDb();
  try {
    return db
      .prepare("SELECT kind, status, detail, created_at FROM push_delivery_log WHERE user_id = ? ORDER BY created_at ASC")
      .all(userId);
  } catch {
    return [];
  } finally {
    db.close();
  }
}

function countSubscriptions(userId) {
  const db = openTestDb();
  try {
    return db.prepare("SELECT COUNT(*) c FROM push_subscriptions WHERE user_id = ?").get(userId).c;
  } catch {
    return 0;
  } finally {
    db.close();
  }
}

// ── Run ──────────────────────────────────────────────────────────────────────
const created = [];
/** Fixtures must never outlive the run, including a failed one. */
function cleanup() {
  if (created.length === 0) return;
  const db = openTestDb();
  try {
    const ids = created.map((u) => u.id);
    const marks = ids.map(() => "?").join(", ");
    for (const table of ["push_subscriptions", "push_delivery_log", "conversation_members", "sessions"]) {
      try {
        db.prepare(`DELETE FROM ${table} WHERE user_id IN (${marks})`).run(...ids);
      } catch {
        // table may not exist yet
      }
    }
    try {
      db.prepare(`DELETE FROM messages WHERE sender_id IN (${marks})`).run(...ids);
    } catch {
      // table may not exist yet
    }
    try {
      db.prepare(`DELETE FROM users WHERE id IN (${marks})`).run(...ids);
    } catch {
      // table may not exist yet
    }
  } finally {
    db.close();
  }
}

const makeTrackedUser = (prefix) => {
  const u = makeUser(prefix);
  created.push(u);
  return u;
};

let recipient;
let sender;
let failures = 0;
const check = (label, fn) => {
  try {
    fn();
    console.log(`  ok  ${label}`);
  } catch (err) {
    failures += 1;
    console.log(`  FAIL  ${label}\n        ${err.message}`);
  }
};

try {
  // 0. The app must be reachable and honest about its VAPID configuration.
  //    Checked before any fixture is written, so a server that cannot deliver
  //    push leaves no trace behind.
  // /api/push/status requires a session, so this one probe needs a user — and
  // it is the only thing written before the server proves it can deliver.
  recipient = makeTrackedUser("push");
  sender = makeTrackedUser("sndr");
  const status0 = await api("/api/push/status", {}, recipient.cookie);
  assert.equal(status0.status, 200, `push status failed: ${JSON.stringify(status0.data)}`);
  console.log(`VAPID on the server: ${status0.data.vapid}`);
  if (status0.data.vapid !== "configured") {
    throw new Error(
      `The app has no usable VAPID keys (status: ${status0.data.vapid}). ` +
        `Start it with VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY (the private key is the JSON JWK) — ` +
        `this suite refuses to "pass" against a server that cannot deliver push at all.`
    );
  }

  // 1. The advertised key must be a usable P-256 point (65 bytes, 0x04 prefix).
  const advertised = await api("/api/push/subscribe");
  const advertisedRaw = Buffer.from(
    String(advertised.data.vapidPublicKey || "").replace(/-/g, "+").replace(/_/g, "/"),
    "base64"
  );
  assert.equal(advertisedRaw.length, 65, `advertised VAPID key is ${advertisedRaw.length} bytes, expected 65`);
  assert.equal(advertisedRaw[0], 0x04, "advertised VAPID key is not an uncompressed P-256 point");

  // 2. Subscribe this user's "browser" to the stub push service.
  const subscriber = await generateSubscriberKeys();
  const endpoint = `${stubOrigin}/push/good/${crypto.randomBytes(6).toString("hex")}`;
  const subRes = await api(
    "/api/push/subscribe",
    { method: "POST", body: { endpoint, keys: { p256dh: subscriber.p256dh, auth: subscriber.auth } } },
    recipient.cookie
  );
  assert.equal(subRes.status, 200, `subscribe failed: ${JSON.stringify(subRes.data)}`);
  check("subscription stored", () => assert.equal(countSubscriptions(recipient.id), 1));

  // 3. A real chat message from another account — this is the actual trigger.
  const conv = await api(
    "/api/conversations",
    // 1-on-1 DMs are addressed by username; only group creation takes ids.
    { method: "POST", body: { username: recipient.username } },
    sender.cookie
  );
  assert.equal(conv.status, 201, `conversation failed: ${JSON.stringify(conv.data)}`);
  const convId = conv.data.id;

  const msg = await api(
    `/api/conversations/${convId}/messages`,
    { method: "POST", body: { content: "Push suite says hello" } },
    sender.cookie
  );
  assert.equal(msg.status, 201, `message failed: ${JSON.stringify(msg.data)}`);

  // 4. The stub must have received exactly one push, and it must be well formed.
  assert.equal(deliveries.length, 1, `expected 1 push delivery, got ${deliveries.length}`);
  const d = deliveries[0];

  check("delivered as POST", () => assert.equal(d.method, "POST"));
  check("Content-Encoding is aes128gcm", () => assert.equal(d.headers["content-encoding"], "aes128gcm"));
  check("TTL header present", () => assert.ok(Number(d.headers.ttl) > 0, "missing TTL"));

  const auth = await verifyVapidAuthorization(d.headers.authorization, { publicRaw: advertisedRaw });
  check("VAPID JWT signature verifies against the advertised key", () => assert.equal(auth.ok, true, auth.reason));
  check("advertised k= matches the key the server publishes", () =>
    assert.equal(auth.k, advertised.data.vapidPublicKey)
  );
  check("VAPID audience is the push service origin", () => assert.equal(auth.claims.aud, stubOrigin));
  check("VAPID sub is a contact URI", () => assert.match(String(auth.claims.sub), /^(mailto:|https?:)/));

  const shape = inspectAes128gcm(d.body);
  check("body is a valid aes128gcm record (rs=4096, 65-byte keyid)", () => assert.equal(shape.ok, true, shape.reason));

  // The decisive check: the bytes are not just "something", they decrypt with
  // the subscriber's private key back to the message that was sent.
  const plaintext = await decryptAes128gcm(d.body, subscriber);
  let payload = null;
  check("payload decrypts to readable JSON", () => {
    payload = JSON.parse(plaintext);
    assert.ok(payload && typeof payload === "object", "not an object");
  });
  check("payload carries the sender and the message text", () => {
    assert.match(payload.title, new RegExp(sender.username), `title was ${JSON.stringify(payload.title)}`);
    assert.match(payload.body, /Push suite says hello/, `body was ${JSON.stringify(payload.body)}`);
  });
  check("payload routes the tap back into the app", () => {
    // Per-MESSAGE tag: the tray replaces notifications sharing a tag, so a
    // per-conversation tag collapsed a burst of messages into one alert.
    assert.equal(payload.tag, `elsku-chat-${convId}-${msg.data.message.id}`);
  });
  check("payload deep-links the tap into the conversation", () => {
    assert.equal(payload.url, `/?chat=${convId}`, `url was ${JSON.stringify(payload.url)}`);
  });

  // 6½. Social pushes: deep link to the post, and a per-EVENT tag. A per-type
  //     tag (`elsku-act-like`) used to make consecutive likes replace each
  //     other in the tray, and never matched the per-id tag the client's
  //     activity poll alerts with — so one like rang twice.
  const post = await api("/api/posts", { method: "POST", body: { content: "Push suite post" } }, recipient.cookie);
  assert.equal(post.status, 201, `post create failed: ${JSON.stringify(post.data)}`);
  const beforeLike = deliveries.length;
  const like = await api(
    `/api/posts/${post.data.id}/interact`,
    { method: "POST", body: { action: "like" } },
    sender.cookie
  );
  assert.equal(like.status, 200, `like failed: ${JSON.stringify(like.data)}`);
  assert.equal(deliveries.length, beforeLike + 1, "a like must push the post's author");
  const likePayload = JSON.parse(await decryptAes128gcm(deliveries[deliveries.length - 1].body, subscriber));
  check("like push deep-links to the post", () =>
    assert.equal(likePayload.url, `/?post=${post.data.id}`, `url was ${JSON.stringify(likePayload.url)}`));
  check("like push tag is per event, not per type", () =>
    assert.match(likePayload.tag, /^elsku-act-ntf_/));

  // 5. The server-side diagnostics must agree that an attempt happened.
  const status1 = await api("/api/push/status", {}, recipient.cookie);
  check("push status lists the subscription", () => assert.equal(status1.data.webPushSubscriptions, 1));
  check("push status logs the attempt with the push service's status", () => {
    const attempt = status1.data.lastAttempts.find((a) => a.kind === "web");
    assert.ok(attempt, `no web attempt in ${JSON.stringify(status1.data.lastAttempts)}`);
    assert.equal(attempt.status, 201);
  });

  // 6. A dead subscription (410) must be deleted, not retried forever.
  const goneSub = await generateSubscriberKeys();
  const goneEndpoint = `${stubOrigin}/push/gone/${crypto.randomBytes(6).toString("hex")}`;
  await api(
    "/api/push/subscribe",
    { method: "POST", body: { endpoint: goneEndpoint, keys: { p256dh: goneSub.p256dh, auth: goneSub.auth } } },
    recipient.cookie
  );
  check("second subscription stored", () => assert.equal(countSubscriptions(recipient.id), 2));

  // Relative, not absolute: earlier sections (chat + like pushes) already
  // delivered to the healthy subscription, and this check is about the dead
  // endpoint's 410 not taking the healthy one down with it.
  const healthy201Before = readDeliveryLog(recipient.id).filter((r) => r.status === 201).length;
  const goneBefore = deliveries.filter((r) => r.path.includes("/push/gone/")).length;
  await api(
    `/api/conversations/${convId}/messages`,
    { method: "POST", body: { content: "Second message, one endpoint is dead" } },
    sender.cookie
  );
  const goneDelivered = deliveries.filter((r) => r.path.includes("/push/gone/"));
  check("the dead endpoint was attempted", () => assert.equal(goneDelivered.length, goneBefore + 1));
  check("410 removed the subscription", () => assert.equal(countSubscriptions(recipient.id), 1));
  check("the healthy subscription survived", () =>
    assert.equal(readDeliveryLog(recipient.id).filter((r) => r.status === 201).length, healthy201Before + 1));

  // 7. Conversations/messages are cleaned here; the users themselves go in the
  //    finally block below, so an earlier failure still tidies up.
  const db = openTestDb();
  db.prepare("DELETE FROM conversation_members WHERE conversation_id = ?").run(convId);
  db.prepare("DELETE FROM messages WHERE conversation_id = ?").run(convId);
  db.prepare("DELETE FROM conversations WHERE id = ?").run(convId);
  db.close();

  if (failures > 0) throw new Error(`${failures} push check(s) failed`);
  console.log("\nWEB PUSH DELIVERY VERIFIED");
} finally {
  cleanup();
  stub.close();
}
