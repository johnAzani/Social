// End-to-end proof that the Android (FCM HTTP v1) push path works.
//
// The web push path got this treatment first; FCM had the same shape of blind
// spot and no equivalent test. Every step is silent on failure — no service
// account means a no-op, a bad OAuth exchange means a `0` in the delivery log,
// and a rejected send is swallowed — so "configured" proved nothing.
//
// The app's two Google endpoints are overridable through FCM_OAUTH_URL and
// FCM_BASE_URL, but only to a loopback address. That is deliberate: it gives this
// suite a stub to point at without handing the Worker an arbitrary outbound URL.
// Outside a loopback value (i.e. in production) both fall back to Google.
//
// What is checked here:
//   1. the service account is well formed and the app reports fcm: configured
//   2. the APK registration token is stored via POST /api/push/subscribe
//   3. a chat message triggers a real sendFcmPush
//   4. the OAuth exchange is an RS256 JWT signed by the service account, with
//      the firebase.messaging scope and the right audience
//   5. the FCM v1 send carries the right project, the bearer token, the device
//      token, a title/body notification and the android high-priority block
//   6. a 404/UNREGISTERED reply deletes the token, while a healthy one survives
import assert from "node:assert/strict";
import http from "node:http";
import crypto from "node:crypto";
import { generateKeyPairSync } from "node:crypto";
import { openTestDb } from "./lib/testdb.mjs";
import { verifyRs256Jwt } from "./lib/gcp-service-account.mjs";

const BASE = process.env.KORA_BASE || "http://127.0.0.1:3000";
// The stub has to exist before the server starts (the server reads its endpoint
// overrides at boot), so it binds a known port rather than a random one.
const STUB_PORT = Number(process.env.FCM_STUB_PORT || 3999);

/** The stub plays both Google roles: token endpoint and FCM v1 send endpoint. */
const calls = { token: [], sends: [] };

const stub = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const body = Buffer.concat(chunks).toString("utf8");
    if (req.url === "/token") {
      const assertion = new URLSearchParams(body).get("assertion") || "";
      calls.token.push({ headers: req.headers, body, assertion });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ access_token: "stub-access-token", expires_in: 3600 }));
      return;
    }
    if (req.url.endsWith("/messages:send")) {
      calls.sends.push({ path: req.url, headers: req.headers, body });
      const payload = (() => {
        try {
          return JSON.parse(body);
        } catch {
          return {};
        }
      })();
      const token = payload?.message?.token || "";
      // A token containing "gone" simulates an uninstalled app.
      if (token.includes("gone")) {
        res.writeHead(404, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { status: "NOT_FOUND", message: "Requested entity was not found." } }));
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ name: `projects/kora-test/messages/${crypto.randomUUID()}` }));
      return;
    }
    res.writeHead(404).end("nope");
  });
});
await new Promise((r, reject) => {
  stub.once("error", reject);
  stub.listen(STUB_PORT, "127.0.0.1", r);
});
const stubOrigin = `http://127.0.0.1:${STUB_PORT}`;
if (!process.env.FCM_SA_PUBLIC_KEY) {
  stub.close();
  throw new Error(
    "FCM_SA_PUBLIC_KEY is not set. The harness generates a service account and must pass its " +
      "public key so this suite can verify the OAuth assertion the app signs."
  );
}

const created = [];
function cleanup() {
  if (created.length === 0) return;
  const db = openTestDb();
  try {
    const ids = created.map((u) => u.id);
    const marks = ids.map(() => "?").join(", ");
    for (const table of ["push_tokens", "push_delivery_log", "conversation_members", "sessions"]) {
      try {
        db.prepare(`DELETE FROM ${table} WHERE user_id IN (${marks})`).run(...ids);
      } catch {
        // table may not exist
      }
    }
    try {
      db.prepare(`DELETE FROM messages WHERE sender_id IN (${marks})`).run(...ids);
    } catch {
      // table may not exist
    }
    try {
      db.prepare(`DELETE FROM conversations WHERE id NOT IN (SELECT conversation_id FROM conversation_members)`).run();
    } catch {
      // table may not exist
    }
    db.prepare(`DELETE FROM users WHERE id IN (${marks})`).run(...ids);
  } finally {
    db.close();
  }
}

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
  db.prepare(
    `INSERT INTO sessions (id, user_id, token_hash, user_agent, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(`ses_${crypto.randomBytes(9).toString("hex")}`, id, crypto.createHash("sha256").update(rawToken).digest("hex"), "fcm-test", now + 86_400_000, now);
  db.close();
  const user = { id, username, cookie: `kora_session=${rawToken}` };
  created.push(user);
  return user;
}

function tokensFor(userId) {
  const db = openTestDb();
  try {
    return db.prepare("SELECT id, token FROM push_tokens WHERE user_id = ?").all(userId);
  } catch {
    return [];
  } finally {
    db.close();
  }
}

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
  // 0. The server must actually be configured for FCM, or nothing below proves anything.
  const recipientProbe = makeUser("fcm");
  const status0 = await api("/api/push/status", {}, recipientProbe.cookie);
  assert.equal(status0.status, 200, `push status failed: ${JSON.stringify(status0.data)}`);
  console.log(`FCM on the server: ${status0.data.fcm}`);
  if (status0.data.fcm !== "configured") {
    throw new Error(
      `The app has no usable FCM service account (status: ${status0.data.fcm}). Start it with ` +
        `FCM_SERVICE_ACCOUNT=<service account JSON> plus FCM_OAUTH_URL and FCM_BASE_URL pointing at a stub — ` +
        `this suite refuses to "pass" against a server that cannot deliver Android push at all.`
    );
  }

  const recipient = recipientProbe;
  const sender = makeUser("sndr2");
  // The sender gets a face BEFORE anything is sent, so the pushes below have an
  // avatar to carry. FCM fetches that URL from Google's own servers with no
  // session and no idea of our origin, so it has to be absolute — which is the
  // reason this is asserted on the wire rather than in a helper's unit test.
  const senderAvatar = `/api/media/med_${crypto.randomBytes(9).toString("hex")}`;
  {
    const db = openTestDb();
    db.prepare("UPDATE users SET avatar_url = ? WHERE id = ?").run(senderAvatar, sender.id);
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    db.close();
  }

  // 1. Store an APK registration token for the recipient.
  const deviceToken = `devTOKEN_${crypto.randomBytes(8).toString("hex")}`;
  const sub = await api("/api/push/subscribe", { method: "POST", body: { fcmToken: deviceToken } }, recipient.cookie);
  assert.equal(sub.status, 200, `fcm token registration failed: ${JSON.stringify(sub.data)}`);
  check("device token stored", () => assert.equal(tokensFor(recipient.id).length, 1));

  // 2. A real chat message — the same trigger the web push suite uses.
  const conv = await api("/api/conversations", { method: "POST", body: { username: recipient.username } }, sender.cookie);
  assert.equal(conv.status, 201, `conversation failed: ${JSON.stringify(conv.data)}`);
  const convId = conv.data.id;
  const msg = await api(
    `/api/conversations/${convId}/messages`,
    { method: "POST", body: { content: "FCM suite says hello" } },
    sender.cookie
  );
  assert.equal(msg.status, 201, `message failed: ${JSON.stringify(msg.data)}`);

  // 3. The OAuth exchange must be a correctly scoped RS256 JWT.
  assert.equal(calls.token.length, 1, `expected 1 token exchange, got ${calls.token.length}`);
  const tokenCall = calls.token[0];
  const jwt = await verifyRs256Jwt(tokenCall.assertion, process.env.FCM_SA_PUBLIC_KEY);
  check("OAuth assertion is signed by the service account key", () => assert.equal(jwt.ok, true, jwt.reason));
  check("OAuth assertion uses RS256", () => assert.equal(jwt.header.alg, "RS256"));
  check("OAuth assertion asks for the messaging scope", () =>
    assert.match(String(jwt.claims.scope), /firebase\.messaging/)
  );
  check("OAuth assertion is addressed to the token endpoint", () => assert.equal(jwt.claims.aud, `${stubOrigin}/token`));

  // 4. The send must target the right project and carry a usable notification.
  assert.equal(calls.sends.length, 1, `expected 1 FCM send, got ${calls.sends.length}`);
  const send = calls.sends[0];
  check("send goes to the v1 messages:send endpoint for the project", () =>
    assert.equal(send.path, "/v1/projects/kora-test/messages:send")
  );
  check("send is authorized with the bearer token from the exchange", () =>
    assert.equal(send.headers.authorization, "Bearer stub-access-token")
  );
  const payload = JSON.parse(send.body).message;
  check("send targets the registered device token", () => assert.equal(payload.token, deviceToken));
  check("notification carries the sender and the message text", () => {
    assert.match(payload.notification.title, new RegExp(sender.username));
    assert.match(payload.notification.body, /FCM suite says hello/);
  });
  check("android block uses the high-importance channel", () => {
    assert.equal(payload.android.priority, "high");
    assert.equal(payload.android.notification.channel_id, "elsku_alerts");
  });
  // A message push deep-links into its conversation; "/" would drop the tap on
  // the home feed and make the reader hunt for the chat they were told about.
  check("data payload routes the tap to the exact message in its conversation", () =>
    assert.equal(payload.data.url, `/?chat=${convId}&message=${msg.data.message.id}`));
  check("android tray tag is the per-message tag", () =>
    assert.match(String(payload.android.notification.tag || ""), new RegExp(`^elsku-chat-${convId}-`)));
  // WHERE the face rides, and why not where a first guess would put it:
  // FCM's `notification.icon` / `android.notification.icon` are the name of a
  // DRAWABLE RESOURCE inside the APK, not a URL — a URL there resolves to
  // nothing and the tray falls back to the app icon. So the sender's face
  // travels in `data.icon` (absolute, because Google's fetcher and our own
  // service both ask for it with no session and no idea of our origin) and the
  // APK's notification builder is what wears it as the large icon. That is
  // pinned in tests/apk-bridge.mjs, against the Java that reads it.
  check("data carries the sender's face, absolutely addressed, and never in the drawable-name fields", () => {
    const icon = String(payload.data.icon || "");
    assert.ok(icon.endsWith(senderAvatar), `data.icon was ${JSON.stringify(payload.data.icon)} — the tray must say WHO knocked`);
    assert.ok(icon.startsWith("https://"), `and it must be absolute (${icon}): Google's fetcher and the phone's own renderer have no session and no origin of ours`);
    assert.ok(!payload.notification.icon && !payload.android.notification.icon,
      "notification.icon must stay empty: FCM resolves it as a drawable RESOURCE NAME, so a URL there silently renders nothing");
    assert.ok(!payload.notification.image, "a chat push carries no big picture: chat photos are gated assets, so a URL we cannot honour is worse than none");
  });

  // 4½. A photo post liked by this sender: the Android tray gets the post's own
  //     picture in BOTH places FCM reads it from (`notification.image` for iOS/
  //     web, `android.notification.image` for the Android tray).
  const photoPost = await api("/api/posts", { method: "POST", body: { content: "FCM suite photo post" } }, recipient.cookie);
  assert.equal(photoPost.status, 201, `photo post failed: ${JSON.stringify(photoPost.data)}`);
  const postImage = `/api/media/med_${crypto.randomBytes(9).toString("hex")}`;
  const postMediaId = `pm_${crypto.randomBytes(6).toString("hex")}`;
  {
    const db = openTestDb();
    db.prepare(
      "INSERT INTO post_media (id, post_id, position, media_url, mime, width, height, bg_color, lqip) VALUES (?,?,?,?,?,?,?,?,?)"
    ).run(postMediaId, photoPost.data.id, 0, postImage, "image/jpeg", 640, 480, "", "");
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    db.close();
  }
  const like = await api(
    `/api/posts/${photoPost.data.id}/interact`,
    { method: "POST", body: { action: "like" } },
    sender.cookie
  );
  assert.equal(like.status, 200, `like failed: ${JSON.stringify(like.data)}`);
  assert.equal(calls.sends.length, 2, `expected a second FCM send for the like, got ${calls.sends.length}`);
  const likePayload = JSON.parse(calls.sends[1].body).message;
  check("a like on a photo post puts the post's picture in the android tray", () => {
    for (const place of [likePayload.notification.image, likePayload.android.notification.image]) {
      assert.ok(String(place || "").endsWith(postImage), `image was ${JSON.stringify(place)} — expected ${postImage}`);
      assert.ok(String(place).startsWith("https://"), `and absolute (${place}): Google's fetcher has no session and no origin of ours`);
    }
    assert.equal(likePayload.data.url, `/?post=${photoPost.data.id}`, "the tap still lands on the post");
  });

  // 5. Server-side diagnostics must record a successful attempt.
  const status1 = await api("/api/push/status", {}, recipient.cookie);
  check("push status lists the device token", () => assert.equal(status1.data.fcmTokens, 1));
  check("push status logs the FCM attempt as 200", () => {
    const attempt = status1.data.lastAttempts.find((a) => a.kind === "fcm");
    assert.ok(attempt, `no fcm attempt in ${JSON.stringify(status1.data.lastAttempts)}`);
    assert.equal(attempt.status, 200);
  });

  // 6. An uninstalled app (404 / NOT_FOUND) must drop the token, not retry forever.
  const goneToken = `devTOKEN_gone_${crypto.randomBytes(6).toString("hex")}`;
  await api("/api/push/subscribe", { method: "POST", body: { fcmToken: goneToken } }, recipient.cookie);
  check("both tokens stored", () => assert.equal(tokensFor(recipient.id).length, 2));

  await api(
    `/api/conversations/${convId}/messages`,
    { method: "POST", body: { content: "Second message, one device is gone" } },
    sender.cookie
  );
  const after = tokensFor(recipient.id);
  check("404 deleted only the dead token", () => {
    assert.equal(after.length, 1);
    assert.equal(after[0].token, deviceToken);
  });

  const db = openTestDb();
  db.prepare("DELETE FROM post_media WHERE id = ?").run(postMediaId);
  db.prepare("DELETE FROM conversation_members WHERE conversation_id = ?").run(convId);
  db.prepare("DELETE FROM messages WHERE conversation_id = ?").run(convId);
  db.prepare("DELETE FROM conversations WHERE id = ?").run(convId);
  db.close();

  if (failures > 0) throw new Error(`${failures} FCM check(s) failed`);
  console.log("\nANDROID (FCM) PUSH DELIVERY VERIFIED");
} finally {
  cleanup();
  stub.close();
}
