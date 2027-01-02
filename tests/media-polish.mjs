/**
 * The two layers of polish over the reserved media box (PR #297):
 *
 *   1. A dominant-colour WASH behind the skeleton, measured from the photo's
 *      own pixels at upload time, so the placeholder matches the palette
 *      instead of being a grey slab — and so the wash can never be a client
 *      injection (the server validates the hex it stores).
 *   2. Reserved boxes on the story surfaces, which still sized themselves
 *      after load: the full-screen status viewer popped and pushed its caption.
 *
 * Layers:
 *   A — the colour is measured from pixels (pure functions, no DOM)
 *   B — PostMedia paints the wash and can letterbox (real DOM)
 *   C — the colour and geometry travel through the live API
 *   D — pins: the surfaces that must keep using the reserved stage
 *
 * Run: npm run test:media-polish   (layer C needs a server on :3000)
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
// answers 408. Hold the real ones for layer C.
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

/** A conversation both people are in, so the messages API will talk to us. */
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

async function upload(user, { w = 1200, h = 1500, bg = "#ff8800", purpose = "post" } = {}) {
  const fd = new NativeFormData();
  fd.append("file", new NativeBlob([PNG_1x1], { type: "image/png" }), "one.png");
  fd.append("purpose", purpose);
  fd.append("w", String(w));
  fd.append("h", String(h));
  if (bg !== null) fd.append("bg", bg);
  const r = await fetch(`${BASE}/api/media/upload`, { method: "POST", body: fd, headers: { Cookie: user.cookie } });
  const d = await r.json().catch(() => null);
  assert.equal(r.status, 201, `upload said ${r.status}: ${JSON.stringify(d)?.slice(0, 160)}`);
  return d.asset;
}

// ── Layer A: the colour is measured from pixels, not guessed ────────────────
let dominantColorHex = null;
let normalizeHexColor = null;
let colorImportError = null;
try {
  ({ dominantColorHex, normalizeHexColor } = await import("../src/lib/dominant-color.ts"));
} catch (err) {
  colorImportError = err;
}

/** An RGBA buffer of `count` pixels of one colour, optionally followed by others. */
function pixels(specs) {
  const total = specs.reduce((n, s) => n + s.count, 0);
  const data = new Uint8ClampedArray(total * 4);
  let i = 0;
  for (const s of specs) {
    for (let k = 0; k < s.count; k++) {
      data[i * 4] = s.rgb[0];
      data[i * 4 + 1] = s.rgb[1];
      data[i * 4 + 2] = s.rgb[2];
      data[i * 4 + 3] = s.rgb.length > 3 ? s.rgb[3] : 255;
      i++;
    }
  }
  return { data, total };
}

await check("the colour module loads", () => {
  assert.equal(colorImportError, null, `dominant-color did not load: ${colorImportError?.message}`);
  assert.equal(typeof dominantColorHex, "function");
  assert.equal(typeof normalizeHexColor, "function");
});

await check("a solid photo washes in its own colour", () => {
  const { data, total } = pixels([{ count: 16, rgb: [255, 136, 0] }]);
  assert.equal(dominantColorHex(data, 4, 4, total), "#ff8800");
});

await check("the majority colour wins over a few loud pixels", () => {
  const { data, total } = pixels([
    { count: 60, rgb: [16, 84, 150] },
    { count: 4, rgb: [255, 0, 255] },
  ]);
  assert.equal(dominantColorHex(data, 8, 8, total), "#105496", "a handful of magenta pixels must not own the wash");
});

await check("a tie goes to the colour with more life in it, not to grey", () => {
  const { data, total } = pixels([
    { count: 5, rgb: [128, 128, 128] },
    { count: 5, rgb: [220, 40, 20] },
  ]);
  assert.equal(dominantColorHex(data, 10, 1, total), "#dc2814");
});

await check("a fully transparent photo offers no wash at all", () => {
  const { data, total } = pixels([{ count: 9, rgb: [255, 0, 0, 0] }]);
  assert.equal(dominantColorHex(data, 3, 3, total), "", "nothing to measure must mean no colour, not black");
  const empty = dominantColorHex(new Uint8ClampedArray(0), 0, 0, 0);
  assert.equal(empty, "");
});

await check("the stored hex is validated, so a client cannot inject a style", () => {
  assert.equal(normalizeHexColor("#abc"), "#aabbcc");
  assert.equal(normalizeHexColor("#A1B2C3"), "#a1b2c3");
  assert.equal(normalizeHexColor("  #ff8800 "), "#ff8800");
  assert.equal(normalizeHexColor("ff8800"), "#ff8800", "a bare hex is still a hex");
  for (const bad of ["javascript:alert(1)", "#1234567", "rgb(1,2,3)", "", null, undefined, 12345, "#gggggg"]) {
    assert.equal(normalizeHexColor(bad), "", `${JSON.stringify(bad)} must not reach a style attribute`);
  }
});

// ── Layer B: the wash and the letterbox, in a real DOM ──────────────────────
const { createDom } = await import("./lib/dom.mjs");
const dom = await createDom();
const React = dom.React;

let PostMedia = null;
let mediaAspectRatio = null;
let postMediaError = null;
try {
  ({ PostMedia, mediaAspectRatio } = await import("../src/components/PostMedia.tsx"));
} catch (err) {
  postMediaError = err;
}

const mountMedia = async (props) => dom.mount(React.createElement(PostMedia || "div", props));
const stageOf = (view) => {
  const stage = view.q("[data-post-media]");
  assert.ok(stage, "no reserved media stage");
  return stage;
};

await check("PostMedia still loads, and its ratio helper takes a fallback", () => {
  assert.equal(postMediaError, null, `PostMedia did not load: ${postMediaError?.message}`);
  assert.equal(typeof mediaAspectRatio, "function");
  assert.ok(Math.abs(mediaAspectRatio(0, 0) - 0.8) < 0.001, "the feed fallback must stay 4:5");
  assert.ok(Math.abs(mediaAspectRatio(0, 0, 9 / 16) - 0.5625) < 0.001, "a story must be able to fall back to 9:16");
});

await check("the wash paints the box before a single byte arrives", async () => {
  const view = await mountMedia({
    url: "/api/media/x",
    mime: "image/jpeg",
    alt: "a",
    width: 1080,
    height: 1350,
    bgColor: "#ff8800",
  });
  const stage = stageOf(view);
  assert.equal(stage.getAttribute("data-media-wash"), "true", "a measured colour must be declared");
  assert.match(String(stage.style.backgroundColor || ""), /255,\s*136,\s*0/, "the stage must actually wear the colour");
  assert.ok(view.q("[data-media-skeleton]"), "the skeleton still promises the media is coming");
  assert.equal(stage.getAttribute("data-media-loaded"), "false");
});

await check("no measured colour means the neutral skeleton, never a guess", async () => {
  const view = await mountMedia({ url: "/api/media/x", mime: "image/jpeg", alt: "a", width: 1080, height: 1350 });
  const stage = stageOf(view);
  assert.equal(stage.getAttribute("data-media-wash"), "false");
  assert.equal(String(stage.style.backgroundColor || ""), "", "an unknown palette must stay the neutral slate");
  assert.ok(view.q("[data-media-skeleton]"));
});

await check("the story viewer letterboxes; the feed still fills", async () => {
  const contained = await mountMedia({
    url: "/api/media/x",
    mime: "image/jpeg",
    alt: "status",
    width: 0,
    height: 0,
    fit: "contain",
    fallbackRatio: 9 / 16,
  });
  const cStage = stageOf(contained);
  assert.ok(Math.abs(parseFloat(String(cStage.style.aspectRatio)) - 0.5625) < 0.001, "a status with no dimensions reserves 9:16");
  const cImg = contained.q("[data-post-media] img");
  assert.match(String(cImg.className), /object-contain/, "a full-screen status must never be cropped");

  const filled = await mountMedia({ url: "/api/media/y", mime: "image/jpeg", alt: "a", width: 1000, height: 1000 });
  assert.match(String(filled.q("[data-post-media] img").className), /object-cover/, "the feed box still fills");
});

// ── Layer C: the colour and geometry travel through the live API ────────────
await check("an upload stores its measured colour on the asset", async () => {
  const me = makeUser("wash");
  const asset = await upload(me, { bg: "#105496" });
  db((h) => {
    const row = h.prepare("SELECT bg_color FROM media_assets WHERE id = ?").get(asset.id);
    assert.ok(row, "the asset must exist");
    assert.equal(row.bg_color, "#105496");
  });
});

await check("a hostile colour value is stored empty, not painted", async () => {
  const me = makeUser("wash");
  const asset = await upload(me, { bg: "javascript:alert(1)" });
  db((h) => {
    const row = h.prepare("SELECT bg_color FROM media_assets WHERE id = ?").get(asset.id);
    assert.equal(row.bg_color, "", "the server must refuse anything that is not a hex colour");
  });
});

await check("a post inherits the wash from the asset, server-side", async () => {
  const me = makeUser("wash");
  const asset = await upload(me, { w: 1200, h: 1500, bg: "#ff8800" });
  const created = await fetch(`${BASE}/api/posts`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: me.cookie },
    body: JSON.stringify({ content: "wash check", media_url: `/api/media/${asset.id}`, media_mime: "image/png" }),
  });
  const createdData = await created.json().catch(() => null);
  assert.ok(created.status === 200 || created.status === 201, `publish said ${created.status}`);

  const feed = await fetch(`${BASE}/api/feed?tab=foryou`, { headers: { Cookie: me.cookie } });
  const feedData = await feed.json().catch(() => null);
  const row = (feedData?.posts || []).find((p) => p.id === createdData?.id);
  assert.ok(row, "the new post must be in the feed");
  assert.equal(row.media_bg_color, "#ff8800", "the feed row must carry the asset's colour, not the post body's");
  assert.equal(row.media_width, 1200);
  assert.equal(row.media_height, 1500);
});

await check("a chat photo carries its geometry and wash into the bubble", async () => {
  const me = makeUser("wash");
  const peer = makeUser("peer");
  const conv = makeConversation(me.id, peer.id);
  const asset = await upload(me, { w: 900, h: 1600, bg: "#22c55e", purpose: "chat" });

  const sent = await fetch(`${BASE}/api/conversations/${conv}/messages`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: me.cookie },
    body: JSON.stringify({ content: "", media_url: `/api/media/${asset.id}`, media_mime: "image/png" }),
  });
  assert.ok(sent.status === 200 || sent.status === 201, `send said ${sent.status}`);

  const list = await fetch(`${BASE}/api/conversations/${conv}/messages`, { headers: { Cookie: peer.cookie } });
  const listData = await list.json().catch(() => null);
  const msg = (listData?.messages || []).find((m) => String(m.media_url || "").endsWith(asset.id));
  assert.ok(msg, "the recipient must see the photo message");
  assert.equal(msg.media_width, 900, "a chat bubble must reserve the exact box, not a 4:5 guess");
  assert.equal(msg.media_height, 1600);
  assert.equal(msg.media_bg_color, "#22c55e");
});

await check("a status inherits its geometry, so the viewer can reserve 9:16 or better", async () => {
  const me = makeUser("wash");
  const asset = await upload(me, { w: 1080, h: 1920, bg: "#7c3aed", purpose: "story" });
  const created = await fetch(`${BASE}/api/stories`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: me.cookie },
    body: JSON.stringify({ content: "", media_url: `/api/media/${asset.id}`, media_mime: "image/png", bg_color: "#7c3aed" }),
  });
  assert.ok(created.status === 200 || created.status === 201, `story said ${created.status}`);

  const list = await fetch(`${BASE}/api/stories`, { headers: { Cookie: me.cookie } });
  const listData = await list.json().catch(() => null);
  const story = (listData?.stories || []).find((s) => String(s.media_url || "").endsWith(asset.id));
  assert.ok(story, "my status must be in the rail");
  assert.equal(story.media_width, 1080);
  assert.equal(story.media_height, 1920);
});

// ── Layer D: pins ───────────────────────────────────────────────────────────
await check("the full-screen status viewer renders the reserved stage", () => {
  assert.ok(!/alt="Status"/.test(appSrc), "the bare max-h-full status <img> must be gone");
  assert.match(appSrc, /fit="contain"/, "the viewer must letterbox through PostMedia");
  assert.match(appSrc, /STORY_RATIO|9 \/ 16|0\.5625/, "the viewer must fall back to a portrait box");
});

await check("the composer and the chat both send their measured colour", () => {
  assert.match(appSrc, /fd\.append\("bg"/, "the post composer must send the wash it measured");
  assert.match(chatSrc, /fd\.append\("bg"/, "the chat composer must send the wash it measured");
  assert.match(appSrc, /readMediaGeometry/, "the composer must measure pixels, not guess");
  assert.match(chatSrc, /readMediaGeometry/, "the chat must measure pixels, not guess");
});

await check("the feed card and the bubbles wear the colour they were given", () => {
  assert.match(appSrc, /bgColor=\{post\.media_bg_color/, "the feed card must paint the ledger's wash");
  assert.match(chatSrc, /bgColor=\{m\.media_bg_color/, "a chat bubble must paint the ledger's wash");
});

await check("every new column migrates additively", () => {
  const wanted = [
    "ALTER TABLE media_assets ADD COLUMN bg_color",
    "ALTER TABLE posts ADD COLUMN media_bg_color",
    "ALTER TABLE messages ADD COLUMN media_width",
    "ALTER TABLE messages ADD COLUMN media_height",
    "ALTER TABLE messages ADD COLUMN media_bg_color",
    "ALTER TABLE stories ADD COLUMN media_width",
    "ALTER TABLE stories ADD COLUMN media_height",
  ];
  for (const w of wanted) assert.ok(dbSrc.includes(w), `missing migration: ${w}`);
  assert.ok(!/ALTER TABLE .*DROP COLUMN/i.test(dbSrc), "migrations must never drop a column");
});

// ── Layer E: an interrupted upload retries free ─────────────────────────────
// A lost response used to mint a second asset and charge the bytes twice. The
// retry now recognises its own first attempt — same uploader, same bytes, same
// declared shape (purpose + dimensions + wash) — and answers with the asset
// already written. A different shape is a different intent and stays a
// different asset (the layers above depend on that), and dedupe never crosses
// between members.
console.log("\nLayer E — interrupted-upload recovery");
const recoveryUser = makeUser("rec");
const recoveryHash = createHash("sha256").update(PNG_1x1).digest("hex");
let firstAsset = null;
await check("re-uploading the same bytes the same way returns the same asset", async () => {
  const a = await upload(recoveryUser, { purpose: "chat" });
  const b = await upload(recoveryUser, { purpose: "chat" });
  firstAsset = a;
  assert.equal(b.id, a.id, "a retry must not mint a second asset");
});
await check("...and exactly one ledger row holds those bytes for that member", () => {
  const row = db((h) =>
    h.prepare("SELECT COUNT(*) as c FROM media_assets WHERE uploader_id = ? AND content_hash = ?").get(recoveryUser.id, recoveryHash)
  );
  assert.equal(Number(row.c), 1, `expected 1 asset row, found ${row.c}`);
});
await check("the same bytes from a different member are still their own asset", async () => {
  const other = makeUser("rec2");
  const c = await upload(other, { purpose: "chat" });
  assert.notEqual(c.id, firstAsset?.id, "dedupe is per-uploader, never across members");
});

console.log(`\n${passed}/${passed + failed} media-polish checks passed`);
if (failed) process.exitCode = 1;
