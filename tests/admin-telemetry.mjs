// Admin analytics answered "where are my users?" with one column: country,
// backfilled from the Cloudflare `cf-ipcountry` header. The ask: "can you get
// up to the users community or precise location, devices they are using etc —
// as much as you can get."
//
// As much as you can get, without turning the app into a surveillance device:
//
//   * GEOGRAPHY — country (existing) plus REGION and CITY from Cloudflare's
//     per-request `cf` geolocation. IP-level, never GPS.
//   * DEVICES — platform, OS version, browser, phone/tablet/desktop, screen,
//     pixel ratio, language, timezone, connection class, and how the app is
//     running (web / installed PWA / APK WebView). Parsed from the User-Agent
//     the server already receives plus hints the client already knows. No
//     fingerprinting: nothing entropy-harvesting, no canvas, no fonts.
//   * COMMUNITIES — which communities the user base actually belongs to, as a
//     top-membership aggregate beside the device mix.
//   * PRECISE LOCATION — the one thing that needs permission TWICE: the
//     browser's geolocation prompt AND an in-app opt-in column the server
//     checks before it stores a single coordinate. Opt out and the stored
//     coordinates are deleted, not hidden.
//
// Pinned here at three layers: the UA parser as units, the live endpoint +
// admin aggregates against a running server, and source pins for the wiring
// (boot send, settings toggle, server-side consent gate, migration).
//
// Run: npm run test:admin-telemetry   (needs a server on :3000)

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import { register } from "node:module";

register("./lib/tsx-loader.mjs", import.meta.url);

const { openTestDb } = await import("./lib/testdb.mjs");
const { edgeGeography, snapshotCloudflareCf } = await import("../src/lib/edge-geography.ts");

const BASE = process.env.KORA_BASE || "http://127.0.0.1:3000";
const readIf = (rel) => {
  const u = new URL(rel, import.meta.url);
  return existsSync(u) ? readFileSync(u, "utf8") : "";
};
const dbSrc = readIf("../src/lib/db.ts");
const appSrc = readIf("../src/components/ElskuApp.tsx");
const adminOverviewSrc = readIf("../src/components/AdminOverview.tsx");
const telemetryRoute = readIf("../src/app/api/telemetry/route.ts");
const overviewRoute = readIf("../src/app/api/admin/overview/route.ts");
const cfTelemetryRoute = readIf("../src/app/api/admin/telemetry/cf/route.ts");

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

const db = () => openTestDb();
function makeUser(prefix, role = "user") {
  const h = db();
  try {
    const id = `usr_${prefix}_${Math.random().toString(36).slice(2, 8)}`;
    const username = `${prefix}_${Math.random().toString(36).slice(2, 6)}`;
    const now = Date.now();
    h.exec(
      `INSERT INTO users (id, username, display_name, email, password_hash, role, created_at, updated_at)
       VALUES ('${id}', '${username}', '${prefix}', '${username}@example.com', 'x', '${role}', ${now}, ${now})`
    );
    const raw = `tok_${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
    h.exec(
      `INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at)
       VALUES ('ses_${prefix}_${Math.random().toString(36).slice(2, 8)}', '${id}', '${createHash("sha256").update(raw).digest("hex")}', ${now}, ${now + 86400000})`
    );
    return { id, username, cookie: `kora_session=${raw}` };
  } finally {
    h.close();
  }
}
const api = async (path, opts = {}, cookie = "", extraHeaders = {}) => {
  const res = await fetch(`${BASE}${path}`, {
    ...opts,
    headers: {
      ...(opts.body ? { "Content-Type": "application/json" } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...extraHeaders,
    },
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
};

// ── Layer 1: the UA parser, as units ────────────────────────────────────────
let parseDevice = null;
let importError = null;
try {
  ({ parseDevice } = await import("../src/lib/device.ts"));
} catch (err) {
  importError = err;
}

await check("the device parser exists", () => {
  assert.equal(importError, null, `src/lib/device.ts did not load: ${importError?.message}`);
  assert.equal(typeof parseDevice, "function");
});

await check("an Android phone reads as android / mobile / chrome, with its OS version", () => {
  const d = parseDevice(
    "Mozilla/5.0 (Linux; Android 13; SM-G991B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.6099.43 Mobile Safari/537.36"
  );
  assert.equal(d.platform, "android");
  assert.equal(d.device_kind, "mobile");
  assert.equal(d.browser, "chrome");
  assert.equal(d.os_version, "13");
});

await check("an iPhone reads as ios / mobile / safari, an iPad as tablet", () => {
  const phone = parseDevice(
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Mobile/15E148 Safari/604.1"
  );
  assert.equal(phone.platform, "ios");
  assert.equal(phone.device_kind, "mobile");
  assert.equal(phone.browser, "safari");
  assert.equal(phone.os_version, "17.1");
  const pad = parseDevice(
    "Mozilla/5.0 (iPad; CPU OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1"
  );
  assert.equal(pad.device_kind, "tablet");
});

await check("desktops read as desktops, with their browser and OS", () => {
  const win = parseDevice(
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
  );
  assert.equal(win.platform, "windows");
  assert.equal(win.device_kind, "desktop");
  assert.equal(win.browser, "chrome");
  const mac = parseDevice(
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15"
  );
  assert.equal(mac.platform, "macos");
  assert.equal(mac.browser, "safari");
  const lin = parseDevice("Mozilla/5.0 (X11; Linux x86_64; rv:121.0) Gecko/20100101 Firefox/121.0");
  assert.equal(lin.platform, "linux");
  assert.equal(lin.browser, "firefox");
});

await check("an in-app WebView reads as the APK mode's home: android + webview", () => {
  const wv = parseDevice(
    "Mozilla/5.0 (Linux; Android 12; Pixel 5 Build/SQ3A.220605.009.A1; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.6099.43 Mobile Safari/537.36"
  );
  assert.equal(wv.platform, "android");
  assert.equal(wv.browser, "webview");
});

await check("an empty or nonsense UA degrades to unknowns, never a crash", () => {
  const d = parseDevice("");
  assert.equal(d.platform, "unknown");
  assert.equal(d.device_kind, "unknown");
  assert.equal(d.browser, "unknown");
});

await check("Cloudflare cf geography normalizes city and region; region code is the fallback", () => {
  assert.deepEqual(
    edgeGeography({ country: "ng", region: "Federal Capital Territory", regionCode: "FC", city: "Abuja" }),
    { country: "NG", region: "Federal Capital Territory", city: "Abuja" }
  );
  assert.deepEqual(
    edgeGeography({ country: "NG", region: "  ", regionCode: "FC" }),
    { country: "NG", region: "FC", city: "" }
  );
});

await check("the raw Cloudflare snapshot retains every nested and unknown cf property", () => {
  const cf = {
    city: "Abuja",
    latitude: "9.0579",
    longitude: "7.4951",
    asn: 328608,
    botManagement: { score: 91, verifiedBot: false, ja3Hash: "sample-ja3" },
    tlsClientAuth: { certPresented: "0", certSerial: "" },
    tlsExportedAuthenticator: { clientHandshake: "client-hello", serverHandshake: "server-hello" },
    hostMetadata: { tenant: "edge-test", futureExtension: { enabled: true } },
  };
  assert.deepEqual(JSON.parse(snapshotCloudflareCf(cf)), cf);
  assert.equal(snapshotCloudflareCf(undefined), "{}");
});

// ── Layer 2: the live endpoint, the consent gate, the admin aggregates ──────
const ANDROID_UA =
  "Mozilla/5.0 (Linux; Android 13; SM-G991B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.6099.43 Mobile Safari/537.36";
const CF = { "cf-ipcountry": "NG", "cf-region": "Federal Capital Territory", "cf-city": "Abuja" };
const EXPECT_CLOUDFLARE_GEO = process.env.KORA_ADMIN_TELEMETRY_GEO_SOURCE === "cloudflare";
const expectedRequestGeo = (cfProperties) =>
  EXPECT_CLOUDFLARE_GEO
    ? edgeGeography(cfProperties, { country: CF["cf-ipcountry"] })
    : edgeGeography(undefined, CF);
let expectedCityInMix = "";

await check("telemetry refuses anonymous callers", async () => {
  const res = await api("/api/telemetry", { method: "POST", body: JSON.stringify({}) }, "", { "User-Agent": ANDROID_UA });
  assert.equal(res.status, 401);
});

await check("one signed-in send records device, geography and hints", async () => {
  const me = makeUser("tele");
  const res = await api(
    "/api/telemetry",
    { method: "POST", body: JSON.stringify({ w: 1080, h: 2400, dpr: 2.5, lang: "en-NG", tz: "Africa/Lagos", conn: "4g", save: false, mode: "web" }) },
    me.cookie,
    { "User-Agent": ANDROID_UA, ...CF }
  );
  assert.equal(res.status, 200, `telemetry said ${res.status}`);
  const h = db();
  let cfSnapshotForExport;
  try {
    const row = h.prepare("SELECT * FROM user_telemetry WHERE user_id = ?").get(me.id);
    assert.ok(row, "no user_telemetry row was written");
    assert.equal(row.platform, "android");
    assert.equal(row.browser, "chrome");
    assert.equal(row.device_kind, "mobile");
    cfSnapshotForExport = JSON.parse(row.cf_properties_json);
    assert.ok(Object.keys(cfSnapshotForExport).length > 0, "the complete request.cf snapshot must be stored");
    assert.equal(typeof cfSnapshotForExport.city, "string", "Cloudflare cf properties should be preserved without a field allowlist");
    const expectedGeo = expectedRequestGeo(cfSnapshotForExport);
    assert.equal(row.city, expectedGeo.city, "city must come from the active Cloudflare or local-test geography source");
    assert.equal(row.region, expectedGeo.region);
    assert.equal(row.country, expectedGeo.country);
    expectedCityInMix = expectedGeo.city;
    assert.equal(row.screen, "1080x2400");
    assert.equal(row.tz, "Africa/Lagos");
    assert.equal(row.conn, "4g");
    const u = h.prepare("SELECT country_code FROM users WHERE id = ?").get(me.id);
    assert.equal(u.country_code || "", expectedGeo.country, "an empty users.country_code must be backfilled from the active geography source");
  } finally {
    h.close();
  }
  const exported = await api("/api/users/me/export", {}, me.cookie);
  assert.equal(exported.status, 200);
  assert.deepEqual(exported.data?.telemetry?.cf_properties, cfSnapshotForExport, "the account export must include the full cf snapshot");
});

await check("precise coordinates are dropped while the opt-in is off", async () => {
  const me = makeUser("nope");
  const res = await api(
    "/api/telemetry",
    { method: "POST", body: JSON.stringify({ precise: { lat: 9.07654321, lng: 7.39861234, accuracy: 12 } }) },
    me.cookie,
    { "User-Agent": ANDROID_UA, ...CF }
  );
  assert.equal(res.status, 200);
  const h = db();
  try {
    const row = h.prepare("SELECT lat, lng FROM user_telemetry WHERE user_id = ?").get(me.id);
    assert.equal(row.lat, null, "coordinates stored without consent");
    assert.equal(row.lng, null);
  } finally {
    h.close();
  }
});

await check("with the opt-in on, coordinates are stored rounded; opt-out deletes them", async () => {
  const me = makeUser("yesp");
  const on = await api("/api/users/me", { method: "PATCH", body: JSON.stringify({ share_precise_location: true }) }, me.cookie);
  assert.equal(on.status, 200, `opt-in PATCH said ${on.status}`);
  const sent = await api(
    "/api/telemetry",
    { method: "POST", body: JSON.stringify({ precise: { lat: 9.07654321, lng: 7.39861234, accuracy: 12 } }) },
    me.cookie,
    { "User-Agent": ANDROID_UA, ...CF }
  );
  assert.equal(sent.status, 200);
  const h = db();
  try {
    let row = h.prepare("SELECT lat, lng, loc_accuracy FROM user_telemetry WHERE user_id = ?").get(me.id);
    assert.equal(row.lat, 9.0765, "coordinates must be rounded to ~11 m, not stored at full precision");
    assert.equal(row.lng, 7.3986);
    assert.equal(row.loc_accuracy, 12);
    const off = await api("/api/users/me", { method: "PATCH", body: JSON.stringify({ share_precise_location: false }) }, me.cookie);
    assert.equal(off.status, 200);
    row = h.prepare("SELECT lat, lng, loc_at FROM user_telemetry WHERE user_id = ?").get(me.id);
    assert.equal(row.lat, null, "opting out must DELETE stored coordinates, not hide them");
    assert.equal(row.loc_at, 0);
  } finally {
    h.close();
  }
});

await check("a second send inside the rate window is skipped, not stacked", async () => {
  const me = makeUser("rate");
  await api("/api/telemetry", { method: "POST", body: JSON.stringify({ lang: "en-NG" }) }, me.cookie, { "User-Agent": ANDROID_UA, ...CF });
  const h = db();
  let first;
  try {
    first = h.prepare("SELECT updated_at FROM user_telemetry WHERE user_id = ?").get(me.id);
  } finally {
    h.close();
  }
  const again = await api("/api/telemetry", { method: "POST", body: JSON.stringify({ lang: "yo-NG" }) }, me.cookie, { "User-Agent": ANDROID_UA, ...CF });
  assert.equal(again.status, 200);
  const h2 = db();
  try {
    const second = h2.prepare("SELECT updated_at, lang FROM user_telemetry WHERE user_id = ?").get(me.id);
    assert.equal(second.updated_at, first.updated_at, "the rate window must skip the rewrite");
    assert.equal(second.lang, "en-NG");
  } finally {
    h2.close();
  }
});

await check("new edge geography fills existing blanks despite the rate window", async () => {
  const me = makeUser("geofill");
  await api("/api/telemetry", { method: "POST", body: JSON.stringify({ lang: "en-NG" }) }, me.cookie, { "User-Agent": ANDROID_UA });
  const h = db();
  try {
    h.prepare("UPDATE user_telemetry SET country = ?, region = '', city = '', updated_at = ? WHERE user_id = ?")
      .run("NG", Date.now(), me.id);
  } finally {
    h.close();
  }

  const refreshed = await api("/api/telemetry", { method: "POST", body: JSON.stringify({ lang: "ha-NG" }) }, me.cookie, { "User-Agent": ANDROID_UA, ...CF });
  assert.equal(refreshed.status, 200);
  const h2 = db();
  try {
    const row = h2.prepare("SELECT country, region, city, lang, cf_properties_json FROM user_telemetry WHERE user_id = ?").get(me.id);
    const expectedGeo = expectedRequestGeo(JSON.parse(row.cf_properties_json));
    assert.equal(row.country, expectedGeo.country);
    assert.equal(row.region, expectedGeo.region);
    assert.equal(row.city, expectedGeo.city);
    assert.equal(row.lang, "ha-NG", "the row should have been rewritten immediately");
  } finally {
    h2.close();
  }
});

await check("first full cf snapshot bypasses the existing telemetry rate window", async () => {
  const me = makeUser("cfsnapshot");
  await api("/api/telemetry", { method: "POST", body: JSON.stringify({}) }, me.cookie, { "User-Agent": ANDROID_UA });
  const h = db();
  try {
    h.prepare("UPDATE user_telemetry SET region = ?, city = ?, cf_properties_json = '{}', updated_at = ? WHERE user_id = ?")
      .run("Federal Capital Territory", "Abuja", Date.now(), me.id);
  } finally {
    h.close();
  }

  const refreshed = await api("/api/telemetry", { method: "POST", body: JSON.stringify({}) }, me.cookie, { "User-Agent": ANDROID_UA, ...CF });
  assert.equal(refreshed.status, 200);
  const h2 = db();
  try {
    const row = h2.prepare("SELECT cf_properties_json FROM user_telemetry WHERE user_id = ?").get(me.id);
    assert.ok(Object.keys(JSON.parse(row.cf_properties_json)).length > 0, "newly available request.cf fields should be stored immediately");
  } finally {
    h2.close();
  }
});

await check("account deletion removes the stored raw Cloudflare snapshot", async () => {
  const me = makeUser("cfdelete");
  const sent = await api("/api/telemetry", { method: "POST", body: JSON.stringify({}) }, me.cookie, { "User-Agent": ANDROID_UA });
  assert.equal(sent.status, 200);
  const removed = await api("/api/users/me", { method: "DELETE" }, me.cookie);
  assert.equal(removed.status, 200, `account deletion said ${removed.status}`);
  const h = db();
  try {
    const row = h.prepare("SELECT user_id FROM user_telemetry WHERE user_id = ?").get(me.id);
    assert.equal(row, undefined, "the per-user Cloudflare snapshot must not survive account deletion");
  } finally {
    h.close();
  }
});

await check("admin overview gains regions, cities, devices and communities", async () => {
  const admin = makeUser("boss", "admin");
  const res = await api("/api/admin/overview", {}, admin.cookie);
  assert.equal(res.status, 200, `overview said ${res.status}`);
  const top = res.data?.top;
  assert.ok(top, "no top block");
  assert.ok(Array.isArray(top.devices), "top.devices missing");
  assert.ok(Array.isArray(top.regions), "top.regions missing");
  assert.ok(Array.isArray(top.cities), "top.cities missing");
  assert.ok(Array.isArray(top.communities), "top.communities missing");
  const android = top.devices.find((d) => d.label === "android");
  assert.ok(android && android.users >= 1, "the android send above must show up in the device mix");
  if (expectedCityInMix) {
    const city = top.cities.find((c) => c.label === expectedCityInMix);
    assert.ok(city && city.users >= 1, `${expectedCityInMix} must show up in the city mix`);
  }

  const cfRes = await api("/api/admin/telemetry/cf?page=0", {}, admin.cookie);
  assert.equal(cfRes.status, 200, `raw cf telemetry said ${cfRes.status}`);
  assert.ok(Array.isArray(cfRes.data?.rows), "the full request.cf detail endpoint must return rows");
  assert.ok(
    cfRes.data.rows.some((row) => Object.keys(row.properties || {}).length > 0),
    "the admin detail endpoint must expose captured cf properties"
  );

  const regular = makeUser("cfdenied");
  const denied = await api("/api/admin/telemetry/cf", {}, regular.cookie);
  assert.equal(denied.status, 403, "raw request.cf data must stay behind overview.view permission");
});

// ── Layer 3: the wiring ────────────────────────────────────────────────────
await check("the shell sends telemetry once per tab session on boot", () => {
  assert.match(appSrc, /\/api\/telemetry/, "the shell never sends telemetry");
  assert.match(appSrc, /sendTelemetry|telemetrySent/, "the boot send must be named and guarded");
  assert.match(appSrc, /elsku_telemetry_sent_v3/, "the new full cf snapshot must be sent once after rollout");
});

await check("the settings sheet carries the precise-location opt-in", () => {
  assert.match(appSrc, /share_precise_location/, "no opt-in column reaches the settings UI");
  assert.match(appSrc, /getCurrentPosition/, "the opt-in must actually ask the browser for a position");
});

await check("the telemetry endpoint gates coordinates server-side", () => {
  assert.match(telemetryRoute, /share_precise_location/, "consent must be checked where the row is written, not only in the UI");
  assert.match(telemetryRoute, /getCloudflareContext/, "the route must read Cloudflare's per-request edge metadata");
  assert.match(telemetryRoute, /cfContext\?\.cf/, "the route must use the current request's cf properties");
  assert.match(telemetryRoute, /edgeGeography/, "edge geography must be normalized centrally");
  assert.match(telemetryRoute, /snapshotCloudflareCf/, "all request.cf fields must be saved as a complete snapshot");
});

await check("production never trusts caller-supplied Cloudflare region or city headers", () => {
  assert.match(telemetryRoute, /hasLocalGeoOverride\s*=\s*!isProduction\s*&&/);
  assert.match(telemetryRoute, /region:\s*isProduction\s*\?\s*""\s*:/);
  assert.match(telemetryRoute, /city:\s*isProduction\s*\?\s*""\s*:/);
});

await check("admin request.cf snapshots use a paged permission-gated detail route", () => {
  assert.match(cfTelemetryRoute, /requirePermission\("overview\.view"\)/, "raw request.cf must be admin-gated");
  assert.match(cfTelemetryRoute, /LIMIT \? OFFSET \?/, "the raw details should be paginated");
  assert.match(adminOverviewSrc, /api\/admin\/telemetry\/cf/, "the admin overview must expose the detailed snapshots");
  assert.match(adminOverviewSrc, /JSON\.stringify\(row\.properties, null, 2\)/, "the admin panel must display every stored property");
});

await check("the ledger and the consent column are additive migrations", () => {
  assert.match(dbSrc, /CREATE TABLE IF NOT EXISTS user_telemetry/, "user_telemetry must be created idempotently");
  assert.match(dbSrc, /ADD COLUMN cf_properties_json/, "the complete Cloudflare snapshot must migrate additively");
  assert.match(dbSrc, /ADD COLUMN share_precise_location/, "the GPS opt-in column must migrate additively");
});

await check("the admin overview reads the ledger, not the events table, for devices", () => {
  assert.match(overviewRoute, /user_telemetry/, "overview must aggregate user_telemetry");
});

console.log(`\n${passed}/${passed + failed} admin-telemetry checks passed`);
process.exit(failed ? 1 : 0);
