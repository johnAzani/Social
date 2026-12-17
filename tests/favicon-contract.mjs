// The favicon contract: what a crawler (and a browser tab) can actually fetch.
//
// This suite exists because Google showed the generic globe next to elsku.com
// results. The logo files were fine — the OFFER was not: the only favicon
// links came from Next's app-dir file convention (a content-hashed query URL
// that changes on every re-encode, and an asset path the edge may not serve),
// and `/favicon.ico` did not exist at the domain root, so crawlers probing
// the root hit a 404. Google's favicon rules are concrete, and each check
// below is one of them:
//
//   * the home page must LINK the favicon — explicitly, in metadata, not only
//     by file convention, and at stable hash-free public/ URLs;
//   * the file must be crawlable: robots.ts may not disallow /icons or the
//     root .ico;
//   * square and at least 48x48 — offered at 96/192/512 so the crawler picks
//     the sharpest, plus a real ICO (ICONDIR magic, PNG-compressed) for
//     legacy root probes;
//   * every URL the metadata, the manifest and the service worker precache
//     promise must exist on disk — a dead icon URL is exactly the globe.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const root = new URL("..", import.meta.url);
const read = (p) => readFileSync(new URL(p, root));
const layoutSource = read("src/app/layout.tsx").toString("utf8");
const robotsSource = read("src/app/robots.ts").toString("utf8");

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

/** [width, height] from a PNG's IHDR chunk. */
function pngSize(buf) {
  assert.ok(buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), "not a PNG");
  return [buf.readUInt32BE(16), buf.readUInt32BE(20)];
}

check("the home page links favicons explicitly, at stable hash-free URLs", () => {
  for (const url of ["/favicon.ico", "/icons/icon-96.png", "/icons/icon-192.png", "/icons/icon-512.png"]) {
    assert.match(layoutSource, new RegExp(`url: "${url.replace("/", "\\/")}"`), `metadata must link ${url}`);
  }
  assert.match(layoutSource, /sizes: "96x96"/, "the 96 icon must declare its size");
  assert.ok(!/url: "\/icon\.png\?/.test(layoutSource), "hashed query URLs are not stable URLs");
});

check("no app-dir file-convention icon can outrank them with a hashed URL", () => {
  assert.ok(!existsSync(new URL("src/app/icon.png", root)), "src/app/icon.png ships a hashed-query link");
  assert.ok(!existsSync(new URL("src/app/favicon.ico", root)), "src/app/favicon.ico would double-offer");
});

check("every promised icon file exists, square and at least 48px", () => {
  for (const [path, size] of [
    ["public/icons/icon-96.png", 96],
    ["public/icons/icon-192.png", 192],
    ["public/icons/icon-512.png", 512],
    ["public/icons/apple-180.png", 180],
  ]) {
    const [w, h] = pngSize(read(path));
    assert.equal(w, size, `${path} width is ${w}`);
    assert.equal(h, size, `${path} height is ${h}`);
    assert.ok(w >= 48, `${path} is below Google's 48px floor`);
  }
});

check("a real ICO answers root probes: ICONDIR magic wrapping a PNG", () => {
  const ico = read("public/favicon.ico");
  assert.equal(ico.readUInt16LE(0), 0, "ICONDIR reserved word must be 0");
  assert.equal(ico.readUInt16LE(2), 1, "ICONDIR type must be 1 (icon)");
  assert.ok(ico.readUInt16LE(4) >= 1, "ICONDIR must carry at least one image");
  const [w, h] = pngSize(ico.subarray(22));
  assert.ok(w >= 48 && h >= 48, `the ICO's image is ${w}x${h}, below the 48px floor`);
});

check("robots.ts leaves every icon path crawlable", () => {
  assert.ok(!/disallow[^]*?\/icons/.test(robotsSource), "robots disallows /icons");
  assert.ok(!/disallow[^]*?favicon/.test(robotsSource), "robots disallows the favicon");
});

check("manifest and service worker only promise icons that exist", () => {
  const manifest = JSON.parse(read("public/manifest.json").toString("utf8"));
  for (const entry of manifest.icons) {
    assert.ok(existsSync(new URL(`public${entry.src}`, root)), `manifest promises missing ${entry.src}`);
  }
  const sw = read("public/sw.js").toString("utf8");
  for (const m of sw.matchAll(/"\/(icons\/[^"]+|manifest\.json)"/g)) {
    assert.ok(existsSync(new URL(`public/${m[1]}`, root)), `service worker precaches missing /${m[1]}`);
  }
});

// ── The served contract ─────────────────────────────────────────────────────
// Everything above reads the repository. But Googlebot never sees the
// repository — it sees what the built app answers over HTTP. A metadata export
// can stop rendering its links, an edge can rewrite a content type, a deploy
// can drop public/: each of those turns the logo back into the globe with
// every file on disk still perfect. So the same rules are re-asserted against
// a running server. Needs `npm start` (CI boots one before this suite).
const BASE = "http://127.0.0.1:3000";

let live = 0;
const liveCheck = async (label, fn) => {
  checks += 1;
  try {
    await fn();
    live += 1;
    console.log(`  ok  ${label}`);
  } catch (err) {
    failures += 1;
    console.log(`  FAIL  ${label}\n        ${err.message}`);
  }
};

const get = async (path) => {
  const res = await fetch(`${BASE}${path}`, { redirect: "manual" });
  const buf = Buffer.from(await res.arrayBuffer());
  return { res, buf, type: String(res.headers.get("content-type") || "") };
};

await liveCheck("the built app serves the root ICO as an icon, bytes intact", async () => {
  const { res, buf, type } = await get("/favicon.ico");
  assert.equal(res.status, 200, `GET /favicon.ico said ${res.status}`);
  assert.match(type, /^image\/(x-icon|vnd\.microsoft\.icon)/, `content type is ${type}`);
  assert.equal(buf.readUInt16LE(0), 0, "served bytes are not an ICONDIR");
  assert.equal(buf.readUInt16LE(2), 1, "served ICONDIR type must be 1");
  const [w, h] = pngSize(buf.subarray(22));
  assert.ok(w >= 48 && h >= 48, `served ICO image is ${w}x${h}`);
  assert.ok(buf.equals(read("public/favicon.ico")), "served ICO differs from the file on disk");
});

await liveCheck("every linked PNG is served as image/png, byte-identical", async () => {
  for (const path of ["/icons/icon-96.png", "/icons/icon-192.png", "/icons/icon-512.png", "/icons/apple-180.png"]) {
    const { res, buf, type } = await get(path);
    assert.equal(res.status, 200, `GET ${path} said ${res.status}`);
    assert.match(type, /^image\/png/, `${path} content type is ${type}`);
    assert.ok(buf.equals(read(`public${path}`)), `${path} served bytes differ from disk`);
  }
});

await liveCheck("the served head offers the icons, the apple icon and the manifest", async () => {
  const { res, buf } = await get("/");
  assert.equal(res.status, 200, `GET / said ${res.status}`);
  const html = buf.toString("utf8");
  for (const needle of [
    '<link rel="icon" href="/favicon.ico"',
    '/icons/icon-96.png" sizes="96x96"',
    '/icons/icon-512.png" sizes="512x512"',
    'rel="apple-touch-icon" href="/icons/apple-180.png"',
    'rel="manifest" href="/manifest.json"',
  ]) {
    assert.ok(html.includes(needle), `served head is missing ${needle}`);
  }
  assert.ok(!/href="\/icon\.png\?/.test(html), "served head offers a hashed icon URL");
});

await liveCheck("the served robots.txt leaves the icons crawlable", async () => {
  const { res, buf } = await get("/robots.txt");
  assert.equal(res.status, 200, `GET /robots.txt said ${res.status}`);
  const text = buf.toString("utf8");
  assert.ok(!/disallow:[^\n]*\/icons/i.test(text), "served robots disallows /icons");
  assert.ok(!/disallow:[^\n]*favicon/i.test(text), "served robots disallows the favicon");
});

await liveCheck("the served home page states its logo to machines", async () => {
  const { buf } = await get("/");
  const html = buf.toString("utf8");
  assert.ok(html.includes('type="application/ld+json"'), "no JSON-LD in the served head");
  assert.ok(
    html.includes('"logo":"https://elsku.com/icons/icon-512.png"'),
    "the Organization block must state the logo URL — it feeds knowledge panels"
  );
});

console.log(`\n${checks - failures}/${checks} favicon-contract checks passed (${live} against the served app)`);
if (failures > 0) process.exit(1);
