/**
 * Push notifications wear a face and a picture — and know which pictures they
 * may not use.
 *
 * The request: "I want the push notifications to have the profile photo of the
 * sender, it can have the post video or photo." The server push was the surface
 * that could not do it: `sendWebPush` hardcoded `icon: "/icons/icon-192.png"`,
 * so every like, comment, follow and message arrived wearing the same logo, and
 * the tray could not say who knocked without being read. The client's own local
 * alerts already passed `senderAvatar`, which is how the gap stayed invisible —
 * with the app open it looked done.
 *
 * This suite pins the three rules that keep a rich notification honest, because
 * each one is a way it goes wrong in production rather than in a demo:
 *
 *   1. a push image must be a URL the phone can fetch with NO session, so a
 *      gated `chat` or `store` asset can never be offered as one;
 *   2. a video is not a picture — there is no server-side poster frame in this
 *      repo, and inventing a blurred placeholder would promise a preview and
 *      deliver fog;
 *   3. bytes are never inlined, because the payload is encrypted, size-capped by
 *      the push service and paid for on a metered radio.
 *
 * The behavioural half (a real notification arriving with a real face in it) is
 * pinned in tests/push-delivery.mjs, which decrypts the bytes a stub push
 * service receives, and in tests/reengage-live.mjs.
 *
 * Run: npm run test:push-visuals   (no server needed)
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";

register("./lib/tsx-loader.mjs", import.meta.url);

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

const { absoluteMediaUrl } = await import("../src/lib/push-visuals.ts");
const { PUBLIC_ORIGIN } = await import("../src/lib/brand.ts");

await check("a picture offered to a phone is an absolute https URL, or it is not offered at all", async () => {
  assert.equal(absoluteMediaUrl("/api/media/med_abc123"), `${PUBLIC_ORIGIN}/api/media/med_abc123`,
    "a stored path becomes absolute: FCM's own fetcher retrieves the image and has no idea what our origin is");
  assert.equal(absoluteMediaUrl("https://elsku.com/api/media/med_abc123"), "https://elsku.com/api/media/med_abc123");
  assert.equal(absoluteMediaUrl("https://lh3.googleusercontent.com/a/xyz=s192-c"), "https://lh3.googleusercontent.com/a/xyz=s192-c",
    "an imported Google avatar travels as it is stored");
  assert.equal(absoluteMediaUrl("http://elsku.com/x.png"), "",
    "plain http on an https app is mixed content the phone refuses, so it is dropped rather than sent");
  assert.equal(absoluteMediaUrl(""), "", "nothing stored, nothing offered");
  assert.equal(absoluteMediaUrl(null), "");
  assert.equal(absoluteMediaUrl(undefined), "");
  assert.equal(absoluteMediaUrl("ftp://elsku.com/x.png"), "", "a scheme we do not know is refused, not guessed at");
  assert.equal(absoluteMediaUrl("//cdn.example.com/x.png"), "", "and so is a protocol-relative URL: a wrong host is a dead image");
});

await check("bytes are never inlined into a payload that is encrypted, capped and metered", async () => {
  const lqip = `data:image/jpeg;base64,${"A".repeat(1600)}`;
  assert.equal(absoluteMediaUrl(lqip), "",
    "post_media.lqip is a data URL up to 1600 characters; a Web Push payload has a size ceiling the push service enforces, and a metered radio pays for it");
});

await check("a gated asset is never offered as a push picture, and a video is never offered as one either", async () => {
  const src = readFileSync("src/lib/push-visuals.ts", "utf8");
  assert.match(src, /mime LIKE 'image\/%'/, "only an image asset is chosen from a multi-photo post");
  assert.match(src, /String\(single\.media_mime \|\| ""\)\.startsWith\("image\/"\)/,
    "and the legacy single-media column is checked for its mime too: a video URL handed to Chrome's `image` decodes to nothing, so the notification shows a hole where the picture should be");
  // Prose wraps, so this reads the facts rather than one sentence of them.
  assert.match(src, /gated on purpose/, "the reason a chat photo can never be a push picture is written down…");
  assert.ok(src.includes("`store`") && src.includes("`chat`"), "…naming both gated purposes, so the next reader knows which assets those are");
  assert.match(src, /renders? as nothing|render as nothing|hole where the picture/,
    "and says what actually goes wrong: the gate holds so nothing leaks, the image simply fails to load, and a hole where a picture should be looks broken rather than modest");
  assert.match(src, /POST_ENTITY_TYPES = new Set/, "only post-shaped events get a picture at all");
});

await check("the server push wears the sender's face, and falls back to the brand only when there is none", async () => {
  const wp = readFileSync("src/lib/webpush.ts", "utf8");
  assert.match(wp, /icon: payload\.icon \|\| "\/icons\/icon-192\.png"/,
    "the icon is the sender's when there is one — this line used to be a hardcoded logo, which is why every notification looked like every other");
  assert.match(wp, /image: payload\.image/, "and the post's picture rides along as the big image");
  assert.match(wp, /icon\?: string/, "through a payload type that allows it");

  const auth = readFileSync("src/lib/auth.ts", "utf8");
  assert.match(auth, /visualsFor\(\{ actorId: params\.actorId, type: params\.type, entityId: params\.entityId \}\)/,
    "resolved once, in the one funnel every notification goes through, so no caller has to remember");
  assert.match(auth, /\.\.\.\(visuals\.icon \? \{ icon: visuals\.icon \} : \{\}\)/, "and handed to both senders");
  assert.ok(/catch \{\}/.test(auth), "best-effort: a decoration that fails must still leave the notification itself intact");

  const fcm = readFileSync("src/lib/fcm.ts", "utf8");
  assert.match(fcm, /notification: \{ title, body: body \|\| title, \.\.\.\(data\.image \? \{ image: data\.image \} : \{\}\) \}/,
    "FCM renders the big picture from notification.image, not from data");
  assert.match(fcm, /android: \{[\s\S]*?channel_id: "elsku_alerts"[\s\S]*?\.\.\.\(data\.image \? \{ image: data\.image \} : \{\}\)/,
    "and android.notification.image too, which is the block the tray actually reads on a phone");
});

await check("the alert the app raises for itself wears the same face and the same picture", async () => {
  const route = readFileSync("src/app/api/notifications/route.ts", "utf8");
  assert.match(route, /as entity_image/, "the bell rows carry their picture, so an open app and a closed one notify identically");
  assert.match(route, /n\.type IN \('like','repost','comment','post_flagged','comeback_follow','comeback_trending'\)/,
    "for post-shaped rows only — a message row's media is a gated chat asset and must not be offered");
  const app = readFileSync("src/components/ElskuApp.tsx", "utf8");
  assert.match(app, /image: newest\.entity_image \|\| undefined/, "the summary alert uses it");
  assert.match(app, /image: n\.entity_image \|\| undefined/, "and so does the per-event one");
  const types = readFileSync("src/components/types.ts", "utf8");
  assert.match(types, /entity_image\?: string \| null;/, "declared on the row type, so the compiler keeps the two ends together");
  const client = readFileSync("src/components/ElskuApp.tsx", "utf8");
  assert.match(client, /icon: opts\.senderAvatar \|\| "\/icons\/icon-192\.png"/, "and the client's local alert still puts the sender's face in the icon slot");
});

await check("opening Activity clears the old badge, while later notifications can count again", async () => {
  const route = readFileSync("src/app/api/notifications/route.ts", "utf8");
  assert.match(route, /UPDATE notifications SET is_read = 1 WHERE user_id = \? AND type != 'message' AND is_read = 0 AND created_at <= \?/,
    "opening Activity must acknowledge the notifications that existed at the tap without swallowing later arrivals");
  assert.match(route, /UPDATE notifications SET is_read = 1 WHERE id = \? AND user_id = \? AND type != 'message'/,
    "clicking a single row must mark just that account's notification as read");
  const app = readFileSync("src/components/ElskuApp.tsx", "utf8");
  assert.match(app, /else if \(view === "notifications"\) \{\s*void markAllNotificationsRead\(\);/,
    "entering Activity does not acknowledge the existing unread items");
  assert.match(app, /if \(!n\.is_read\) void markNotificationRead\(n\)/,
    "clicking an unread row does not clear its badge");
  assert.match(app, /setUnreadCount\(data\.unread_count \|\| 0\)/,
    "new unread notifications will not refresh the count after the clear");
  assert.match(app, /reqId !== notifReqIdRef\.current/,
    "a stale poll can overwrite the read action and resurrect the old count");
  assert.match(app, /if \(notifReadMutationsRef\.current > 0\) return;/,
    "a poll that starts while the read request is in flight can briefly restore the old count");
  assert.match(route, /u\.is_verified as actor_verified/,
    "notification rows omit the actor verification status needed by the refreshed profile line");
  assert.match(route, /f\.follower_id = n\.user_id AND f\.following_id = n\.actor_id/,
    "the People you follow filter cannot distinguish followed accounts from other actors");
  for (const label of ["People you follow", "Comments", "Follows"]) {
    assert.ok(app.includes(label), `the Activity filter row is missing ${label}`);
  }
  assert.match(app, /n\.entity_image && \(/,
    "post notifications have no visual preview thumbnail");
  assert.match(app, /routeNotificationLink\(target\.slice\(queryIndex\)\)/,
    "opening a notification does not route to its related post or profile");
  assert.match(app, /setSettingsPage\("notifications"\)/,
    "the notifications header has no route to notification preferences");
});

console.log(
  failed
    ? `\n${passed}/${passed + failed} push-visuals checks passed\nPUSH VISUALS BROKEN`
    : `\n${passed}/${passed + failed} push-visuals checks passed\nPUSH VISUALS VERIFIED`
);
process.exit(failed ? 1 : 0);
