/**
 * The blur-up: a tiny thumbnail of the photo, made on the phone at pick time
 * and stored beside the asset, so the reserved box shows a soft blurred preview
 * of *this* photo instead of a flat colour or a grey slab.
 *
 * The rules that make it safe to ship:
 *   • the server decides what a thumbnail IS — a data URL of a raster image,
 *     under a hard byte budget. Anything else stores as empty and the wash /
 *     skeleton takes over;
 *   • the client never dictates it: a post, a message and a status inherit the
 *     thumbnail from the ASSET their media_url points at;
 *   • a thumbnail that cannot decode must step down quietly, not sit there
 *     broken.
 *
 * Layers:
 *   A — the validator as units (no DOM)
 *   B — the encoder degrades instead of throwing (real DOM, no canvas export)
 *   C — PostMedia paints it, retires it, and survives a bad one (real DOM)
 *   D — it travels through the live API
 *   E — pins: the surfaces that must keep passing it
 *
 * Run: npm run test:lqip   (layer D needs a server on :3000)
 */

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import { register } from "node:module";

register("./lib/tsx-loader.mjs", import.meta.url);

const { withDb } = await import("./lib/testdb.mjs");

const BASE = "http://127.0.0.1:3000";
// createDom() installs jsdom's File/Blob/FormData over the globals, and undici
// cannot serialise a jsdom Blob — the body never completes and the server
// answers 408. Hold the real ones for layer D.
const NativeFormData = globalThis.FormData;
const NativeBlob = globalThis.Blob;

const readIf = (rel) => {
  const u = new URL(rel, import.meta.url);
  return existsSync(u) ? readFileSync(u, "utf8") : "";
};
const dbSrc = readIf("../src/lib/db.ts");
const appSrc = readIf("../src/components/ElskuApp.tsx");
const chatSrc = readIf("../src/components/WhatsAppChat.tsx");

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
    console.log(`        ${err.message.split("\n").slice(0, 6).join("\n        ")}`);
  }
};

const db = withDb;
const rid = (p) => `${p}_${Math.random().toString(36).slice(2, 10)}`;

function makeUser(prefix) {
  return db((h) => {
    const id = rid("usr");
    const username = `${prefix}_${Math.random().toString(36).slice(2, 6)}`;
    const now = Date.now();
    h.exec(
      `INSERT INTO users (id, username, display_name, email, password_hash, role, created_at, updated_at)
       VALUES ('${id}', '${username}', '${prefix}', '${username}@example.com', 'x', 'user', ${now}, ${now})`
    );
    const raw = `tok_${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
    h.exec(
      `INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at)
       VALUES ('${rid("ses")}', '${id}', '${createHash("sha256").update(raw).digest("hex")}', ${now}, ${now + 86400000})`
    );
    return { id, username, cookie: `kora_session=${raw}` };
  });
}

function makeConversation(a, b) {
  return db((h) => {
    const conv = rid("cnv");
    const now = Date.now();
    h.prepare("INSERT INTO conversations (id, created_at, updated_at) VALUES (?, ?, ?)").run(conv, now, now);
    for (const u of [a, b]) {
      h.prepare("INSERT INTO conversation_members (conversation_id, user_id, last_read_at) VALUES (?, ?, 0)").run(conv, u);
    }
    return conv;
  });
}

const PNG_1x1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
);

/** A syntactically valid thumbnail of a given payload length. */
const thumb = (bodyChars = 200, mime = "image/jpeg") =>
  `data:${mime};base64,${"A".repeat(Math.max(0, bodyChars))}`;

async function upload(user, { w = 1200, h = 1500, bg = "#ff8800", lqip = thumb(), purpose = "post" } = {}) {
  const fd = new NativeFormData();
  fd.append("file", new NativeBlob([PNG_1x1], { type: "image/png" }), "one.png");
  fd.append("purpose", purpose);
  fd.append("w", String(w));
  fd.append("h", String(h));
  if (bg !== null) fd.append("bg", bg);
  if (lqip !== null) fd.append("lqip", lqip);
  const r = await fetch(`${BASE}/api/media/upload`, { method: "POST", body: fd, headers: { Cookie: user.cookie } });
  const d = await r.json().catch(() => null);
  assert.equal(r.status, 201, `upload said ${r.status}: ${JSON.stringify(d)?.slice(0, 160)}`);
  return d.asset;
}

// ── Layer A: the validator ──────────────────────────────────────────────────
let normalizeLqip = null;
let LQIP_MAX_CHARS = 0;
let lqipImportError = null;
try {
  ({ normalizeLqip, LQIP_MAX_CHARS } = await import("../src/lib/lqip.ts"));
} catch (err) {
  lqipImportError = err;
}

await check("the thumbnail validator loads, with a byte budget", () => {
  assert.equal(lqipImportError, null, `lqip.ts did not load: ${lqipImportError?.message}`);
  assert.equal(typeof normalizeLqip, "function");
  assert.ok(Number(LQIP_MAX_CHARS) > 0, "the budget must be a real cap, not infinity");
  assert.ok(Number(LQIP_MAX_CHARS) <= 4000, `a placeholder must stay tiny — budget is ${LQIP_MAX_CHARS}`);
});

await check("a real raster thumbnail passes through untouched", () => {
  const jpeg = thumb(120);
  assert.equal(normalizeLqip(jpeg), jpeg);
  assert.equal(normalizeLqip(thumb(120, "image/webp")), thumb(120, "image/webp"));
  assert.equal(normalizeLqip(thumb(120, "image/png")), thumb(120, "image/png"));
});

await check("anything that is not a raster thumbnail is refused", () => {
  for (const bad of [
    "data:image/svg+xml;base64,PHN2Zz48c2NyaXB0PmFsZXJ0KDEpPC9zY3JpcHQ+PC9zdmc+", // svg can carry script
    "data:text/html;base64,PGgxPmhpPC9oMT4=",
    "javascript:alert(1)",
    "https://evil.example/tiny.jpg",
    "/api/media/med_123",
    "data:image/jpeg;base64,not base64!!",
    "",
    null,
    undefined,
    42,
    {},
  ]) {
    assert.equal(normalizeLqip(bad), "", `${JSON.stringify(bad)?.slice(0, 48)} must not reach an <img src>`);
  }
});

await check("the budget is enforced at the character, not approximately", () => {
  const prefix = "data:image/jpeg;base64,";
  const exact = prefix + "A".repeat(LQIP_MAX_CHARS - prefix.length);
  assert.equal(exact.length, LQIP_MAX_CHARS);
  assert.equal(normalizeLqip(exact), exact, "a thumbnail exactly at the budget is allowed");
  assert.equal(normalizeLqip(exact + "A"), "", "one character over the budget is refused");
});

// ── Layer B/C: the encoder and the stage, in a real DOM ─────────────────────
const { createDom } = await import("./lib/dom.mjs");
const dom = await createDom();
const React = dom.React;

let PostMedia = null;
let readMediaGeometry = null;
let postMediaError = null;
try {
  ({ PostMedia, readMediaGeometry } = await import("../src/components/PostMedia.tsx"));
} catch (err) {
  postMediaError = err;
}

const mountMedia = async (props) => dom.mount(React.createElement(PostMedia || "div", props));
const stageOf = (view) => {
  const stage = view.q("[data-post-media]");
  assert.ok(stage, "no reserved media stage");
  return stage;
};

await check("the picker measures a thumbnail, and degrades instead of throwing", async () => {
  assert.equal(postMediaError, null, `PostMedia did not load: ${postMediaError?.message}`);
  assert.equal(typeof readMediaGeometry, "function");
  // jsdom has no canvas encoder, which is exactly the "browser cannot help"
  // case: the promise must still resolve, with an empty thumbnail.
  const geo = await readMediaGeometry("/api/media/x", "image/jpeg");
  assert.deepEqual(Object.keys(geo).sort(), ["bg", "h", "lqip", "w"], "geometry must carry the thumbnail");
  assert.equal(geo.lqip, "", "no encoder means no thumbnail, never a crash");
  const notAnImage = await readMediaGeometry("/api/media/x", "audio/ogg");
  assert.equal(notAnImage.lqip, "", "a voice note has nothing to blur");
});

await check("the thumbnail paints the box before the photo arrives", async () => {
  const blur = thumb(140);
  const view = await mountMedia({
    url: "/api/media/x",
    mime: "image/jpeg",
    alt: "a",
    width: 1080,
    height: 1350,
    lqip: blur,
  });
  const stage = stageOf(view);
  assert.equal(stage.getAttribute("data-media-lqip"), "true", "the stage must say it has a thumbnail");
  const layer = view.q("[data-lqip-layer]");
  assert.ok(layer, "the blurred thumbnail must be mounted");
  assert.equal(layer.getAttribute("src"), blur);
  assert.match(String(layer.getAttribute("style") || ""), /blur\(/, "a thumbnail shown sharp is a mosaic, not a preview");
  assert.equal(stage.getAttribute("data-media-loaded"), "false");
});

await check("the thumbnail retires when the real photo lands, without resizing", async () => {
  const view = await mountMedia({
    url: "/api/media/x",
    mime: "image/jpeg",
    alt: "a",
    width: 1080,
    height: 1350,
    lqip: thumb(140),
  });
  const before = parseFloat(String(stageOf(view).style.aspectRatio));
  const img = view.q("[data-post-media] img:not([data-lqip-layer])");
  assert.ok(img, "the real image must be in the stage");
  await dom.act(async () => {
    img.dispatchEvent(new dom.window.Event("load"));
  });
  await dom.flush();
  assert.equal(stageOf(view).getAttribute("data-media-loaded"), "true");
  assert.equal(view.q("[data-lqip-layer]"), null, "the blur must leave once the photo is in");
  assert.ok(Math.abs(parseFloat(String(stageOf(view).style.aspectRatio)) - before) < 0.001, "loading must not move the box");
});

await check("a thumbnail that cannot decode steps down to the skeleton", async () => {
  const view = await mountMedia({
    url: "/api/media/x",
    mime: "image/jpeg",
    alt: "a",
    width: 1080,
    height: 1350,
    lqip: thumb(140),
  });
  const layer = view.q("[data-lqip-layer]");
  assert.ok(layer, "precondition: the thumbnail is showing");
  await dom.act(async () => {
    layer.dispatchEvent(new dom.window.Event("error"));
  });
  await dom.flush();
  assert.equal(view.q("[data-lqip-layer]"), null, "a broken thumbnail must not sit there broken");
  assert.ok(view.q("[data-media-skeleton]"), "the skeleton must take back over");
});

await check("no thumbnail means the skeleton, exactly as before", async () => {
  const view = await mountMedia({ url: "/api/media/x", mime: "image/jpeg", alt: "a", width: 1080, height: 1350 });
  assert.equal(stageOf(view).getAttribute("data-media-lqip"), "false");
  assert.ok(view.q("[data-media-skeleton]"));
});

await check("a hostile thumbnail prop is never painted", async () => {
  const view = await mountMedia({
    url: "/api/media/x",
    mime: "image/jpeg",
    alt: "a",
    width: 1080,
    height: 1350,
    lqip: "javascript:alert(1)",
  });
  assert.equal(stageOf(view).getAttribute("data-media-lqip"), "false");
  assert.equal(view.q("[data-lqip-layer]"), null);
  assert.ok(view.q("[data-media-skeleton]"), "refusing a thumbnail must leave a placeholder behind");
});

await check("a contained stage letterboxes its thumbnail too", async () => {
  const view = await mountMedia({
    url: "/api/media/x",
    mime: "image/jpeg",
    alt: "status",
    width: 0,
    height: 0,
    fit: "contain",
    fallbackRatio: 9 / 16,
    lqip: thumb(140),
  });
  const layer = view.q("[data-lqip-layer]");
  assert.ok(layer);
  assert.match(String(layer.className), /object-contain/, "the blur must match the fit of the photo it stands in for");
});

// ── Layer D: it travels through the live API ────────────────────────────────
await check("an upload stores its thumbnail on the asset", async () => {
  const me = makeUser("lqip");
  const sent = thumb(180);
  const asset = await upload(me, { lqip: sent });
  assert.equal(asset.lqip, sent, "the uploader should see the thumbnail it sent");
  db((h) => {
    const row = h.prepare("SELECT lqip FROM media_assets WHERE id = ?").get(asset.id);
    assert.ok(row, "the asset must exist");
    assert.equal(row.lqip, sent);
  });
});

await check("a hostile thumbnail is stored empty", async () => {
  const me = makeUser("lqip");
  for (const bad of [
    "data:image/svg+xml;base64,PHN2Zy8+",
    "data:text/html;base64,PGgxLz4=",
    "javascript:alert(1)",
  ]) {
    const asset = await upload(me, { lqip: bad });
    assert.equal(asset.lqip, "", `${bad.slice(0, 32)}… must not be stored`);
    db((h) => {
      const row = h.prepare("SELECT lqip FROM media_assets WHERE id = ?").get(asset.id);
      assert.equal(row.lqip, "");
    });
  }
});

await check("an oversized thumbnail is stored empty", async () => {
  const me = makeUser("lqip");
  const asset = await upload(me, { lqip: thumb(LQIP_MAX_CHARS + 400) });
  assert.equal(asset.lqip, "", "a placeholder that costs more than a photo defeats the purpose");
  db((h) => {
    const row = h.prepare("SELECT lqip FROM media_assets WHERE id = ?").get(asset.id);
    assert.equal(row.lqip, "");
  });
});

await check("a post inherits the thumbnail from the asset, server-side", async () => {
  const me = makeUser("lqip");
  const sent = thumb(200);
  const asset = await upload(me, { lqip: sent });
  const created = await fetch(`${BASE}/api/posts`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: me.cookie },
    // No dimensions, no colour and no thumbnail in the body: all three must
    // come from the asset the media_url points at.
    body: JSON.stringify({ content: "blur-up check", media_url: `/api/media/${asset.id}`, media_mime: "image/png" }),
  });
  const createdData = await created.json().catch(() => null);
  assert.ok(created.status === 200 || created.status === 201, `publish said ${created.status}`);

  const feed = await fetch(`${BASE}/api/feed?tab=foryou`, { headers: { Cookie: me.cookie } });
  const feedData = await feed.json().catch(() => null);
  const row = (feedData?.posts || []).find((p) => p.id === createdData?.id);
  assert.ok(row, "the new post must be in the feed");
  assert.equal(row.media_lqip, sent, "the feed row must carry the asset's thumbnail");
  assert.equal(row.media_bg_color, "#ff8800", "the wash must survive alongside it");
  assert.equal(row.media_width, 1200);
});

await check("a chat photo carries its thumbnail to the recipient", async () => {
  const me = makeUser("lqip");
  const peer = makeUser("peer");
  const conv = makeConversation(me.id, peer.id);
  const sent = thumb(220);
  const asset = await upload(me, { w: 900, h: 1600, lqip: sent, purpose: "chat" });

  const res = await fetch(`${BASE}/api/conversations/${conv}/messages`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: me.cookie },
    body: JSON.stringify({ content: "", media_url: `/api/media/${asset.id}`, media_mime: "image/png" }),
  });
  assert.ok(res.status === 200 || res.status === 201, `send said ${res.status}`);

  const list = await fetch(`${BASE}/api/conversations/${conv}/messages`, { headers: { Cookie: peer.cookie } });
  const listData = await list.json().catch(() => null);
  const msg = (listData?.messages || []).find((m) => String(m.media_url || "").endsWith(asset.id));
  assert.ok(msg, "the recipient must see the photo message");
  assert.equal(msg.media_lqip, sent, "the bubble must blur up the same photo");
  assert.equal(msg.media_width, 900);
});

await check("a status carries its thumbnail", async () => {
  const me = makeUser("lqip");
  const sent = thumb(240);
  const asset = await upload(me, { w: 1080, h: 1920, lqip: sent, purpose: "story" });
  const created = await fetch(`${BASE}/api/stories`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: me.cookie },
    body: JSON.stringify({ content: "", media_url: `/api/media/${asset.id}`, media_mime: "image/png", bg_color: "#7c3aed" }),
  });
  assert.ok(created.status === 200 || created.status === 201, `story said ${created.status}`);
  const createdData = await created.json().catch(() => null);

  const list = await fetch(`${BASE}/api/stories`, { headers: { Cookie: me.cookie } });
  const listData = await list.json().catch(() => null);
  const story = (listData?.stories || []).find((s) => String(s.media_url || "").endsWith(asset.id));
  assert.ok(story, "my status must be in the rail");
  assert.equal(story.media_lqip, sent, "the full-screen viewer must blur up before the photo lands");
  assert.equal(story.media_height, 1920);

  const replacementLqip = thumb(280);
  const replacement = await upload(me, { w: 720, h: 1280, lqip: replacementLqip, purpose: "story" });
  const edited = await fetch(`${BASE}/api/stories/${createdData.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Cookie: me.cookie },
    body: JSON.stringify({ media_url: `/api/media/${replacement.id}`, media_mime: "image/png" }),
  });
  assert.equal(edited.status, 200, `replacing story media said ${edited.status}`);
  const afterEdit = await fetch(`${BASE}/api/stories`, { headers: { Cookie: me.cookie } });
  const afterData = await afterEdit.json().catch(() => null);
  const editedStory = (afterData?.stories || []).find((s) => s.id === createdData.id);
  assert.equal(editedStory?.media_lqip, replacementLqip, "editing media must replace the rail's old frame with the new asset's thumbnail");
  assert.equal(editedStory?.media_width, 720, "editing media must reserve the replacement asset's width");
  assert.equal(editedStory?.media_height, 1280, "editing media must reserve the replacement asset's height");
});

// ── Layer E: pins ───────────────────────────────────────────────────────────
await check("every media surface passes its thumbnail to the stage", () => {
  assert.match(appSrc, /lqip=\{post\.media_lqip/, "the feed card must blur up");
  assert.match(appSrc, /lqip=\{activeStory\.media_lqip/, "the status viewer must blur up");
  assert.match(chatSrc, /lqip=\{m\.media_lqip/, "a chat bubble must blur up");
});

await check("both composers send the thumbnail they made", () => {
  assert.match(appSrc, /fd\.append\("lqip"/, "the post composer must upload its thumbnail");
  assert.match(chatSrc, /fd\.append\("lqip"/, "the chat composer must upload its thumbnail");
});

await check("every new column migrates additively", () => {
  for (const w of [
    "ALTER TABLE media_assets ADD COLUMN lqip",
    "ALTER TABLE posts ADD COLUMN media_lqip",
    "ALTER TABLE messages ADD COLUMN media_lqip",
    "ALTER TABLE stories ADD COLUMN media_lqip",
  ]) {
    assert.ok(dbSrc.includes(w), `missing migration: ${w}`);
  }
  assert.ok(!/ALTER TABLE .*DROP COLUMN/i.test(dbSrc), "migrations must never drop a column");
});

console.log(`\n${passed}/${passed + failed} lqip-blurup checks passed`);
if (failed) process.exitCode = 1;
