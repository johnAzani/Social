/**
 * Ad creative duration caps, end to end against a running server.
 *
 * The probe suite proves the parser can read a container; this one proves the cap
 * is actually enforced where a creative enters the platform, with the same
 * hand-built files:
 *
 *   - an upload declared as an ad creative is measured and refused when it is too
 *     long, before anything is stored;
 *   - an over-long file uploaded as an ordinary post is still refused when it is
 *     later offered as a creative — the cap follows the file, not the form field;
 *   - campaigns, A/B variants and admin-created campaigns all carry the measured
 *     length, and the console can see it;
 *   - an uploaded creative is publicly servable, which is what makes it usable as
 *     an ad at all.
 *
 * Needs the app running on :3000 (npm run dev, or npm start after a build).
 * Run: npm run test:ad-duration
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { existsSync, unlinkSync } from "node:fs";
import { withDb } from "./lib/testdb.mjs";
import { box, ftyp, mp3, mvhd, opusOgg, wav, webm } from "./lib/media-fixtures.mjs";

const BASE = "http://127.0.0.1:3000";
const TAG = `dur${crypto.randomBytes(3).toString("hex")}`;

let passed = 0;
let failed = 0;
const created = { users: [], assets: [], campaigns: [] };

function check(label, fn) {
  try {
    const out = fn();
    if (out instanceof Promise) throw new Error("check() must be synchronous — await inside run()");
    passed += 1;
    console.log(`  ok    ${label}`);
  } catch (err) {
    failed += 1;
    console.log(`  FAIL  ${label}\n        ${err.message}`);
  }
}
const say = (t) => console.log(`\n${t}`);

async function api(path, opts = {}, cookie = "") {
  const headers = { ...(opts.headers || {}) };
  if (cookie) headers.cookie = cookie;
  if (opts.body && !(opts.body instanceof FormData)) headers["content-type"] = "application/json";
  const res = await fetch(`${BASE}${path}`, { ...opts, headers });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

/** A user, a session with a real token hash, and the cookie that carries it. */
function makeUser(suffix, { role = "user", wallet = 0 } = {}) {
  const id = `${TAG}_${suffix}`;
  const username = `${TAG}_${suffix}`.slice(0, 28);
  const now = Date.now();
  const token = crypto.randomBytes(24).toString("hex");
  withDb((db) => {
    db.prepare(
      `INSERT INTO users (id, username, email, password_hash, display_name, role, wallet_balance_cents, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, username, `${username}@example.test`, "x", username, role, wallet, now, now);
    db.prepare("INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?)").run(
      `${TAG}_ses_${suffix}`,
      id,
      crypto.createHash("sha256").update(token).digest("hex"),
      now,
      now + 86_400_000
    );
  });
  created.users.push(id);
  return { id, username, cookie: `kora_session=${token}` };
}

async function upload(user, { bytes, type, name, purpose }) {
  const fd = new FormData();
  fd.append("file", new Blob([bytes], { type }), name);
  if (purpose) fd.append("purpose", purpose);
  const res = await fetch(`${BASE}/api/media/upload`, { method: "POST", body: fd, headers: { cookie: user.cookie } });
  const data = await res.json().catch(() => ({}));
  if (data?.asset?.id) created.assets.push(data.asset.id);
  return { status: res.status, data };
}

/** An MP4 whose mvhd declares the given length. */
const mp4 = (seconds, { withMoov = true } = {}) =>
  Buffer.concat([
    ftyp(),
    withMoov ? box("moov", box("mvhd", mvhd(1000, Math.round(seconds * 1000)))) : Buffer.alloc(0),
    box("mdat", Buffer.alloc(4096)),
  ]);

const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(96)]);

function assetRow(assetId) {
  return withDb((db) =>
    db
      .prepare("SELECT mime_type, purpose, COALESCE(duration_ms, 0) as duration_ms, storage_path FROM media_assets WHERE id = ?")
      .get(assetId)
  );
}

function campaignRow(campaignId) {
  return withDb((db) =>
    db
      .prepare("SELECT creative_type, creative_url, COALESCE(creative_duration_ms, 0) as creative_duration_ms, status FROM ad_campaigns WHERE id = ?")
      .get(campaignId)
  );
}

/**
 * A campaign row belonging to `ownerId`, written directly.
 *
 * /api/ads/create cannot complete inside this sandbox: right after the creative
 * check it scans the CTA landing page, and there is no outbound HTTPS here, so
 * every link comes back "unreachable". Writing the row is what the other ad
 * suites do for the same reason, and it leaves the endpoints that do not need the
 * network — the variant route and the console routes — free to be exercised for
 * real. The admin creation route is tested over HTTP below, because it does not
 * scan landing pages at all.
 */
function insertCampaign(ownerId, { creativeUrl, creativeType = "video", format = "video_preroll", durationMs = 0, status = "active" }) {
  const id = `${TAG}_camp_${crypto.randomBytes(3).toString("hex")}`;
  const now = Date.now();
  withDb((db) => {
    db.prepare(
      `INSERT INTO ad_campaigns (id, advertiser_name, format, status, creative_type, creative_url, creative_duration_ms,
         headline, cta_text, cta_url, budget_cents, spent_cents, cpv_cents, creator_share_pct, starts_at, ends_at,
         created_at, updated_at, created_by_user_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Visit', 'https://example.test/', 10000, 0, 2, 50, 0, 0, ?, ?, ?)`
    ).run(id, `${TAG} brand`, format, status, creativeType, creativeUrl, durationMs, "Duration test", now, now, ownerId);
  });
  created.campaigns.push(id);
  return id;
}

async function createCampaign(user, { creativeUrl, creativeType = "video", format = "video_preroll", budget = 1000 }) {
  return api(
    "/api/ads/create",
    {
      method: "POST",
      body: JSON.stringify({
        format,
        advertiser_name: `${TAG} brand`,
        headline: "Duration test",
        budget_cents: budget,
        cpv_cents: 2,
        creative_type: creativeType,
        creative_url: creativeUrl,
        cta_url: "https://example.test/landing",
      }),
    },
    user.cookie
  );
}

async function run() {
  const health = await api("/api/health");
  assert.equal(health.status, 200, "the app must be running on :3000");

  const uploader = makeUser("up");
  const advertiser = makeUser("adv", { wallet: 100_000 });
  const admin = makeUser("adm", { role: "admin" });

  /* ── uploads declared as ad creatives ──────────────────────────────────── */
  say("An upload destined for an ad is measured and capped");

  const short = await upload(uploader, { bytes: mp4(10), type: "video/mp4", name: "short.mp4", purpose: "ad" });
  check("a 10s video is accepted", () => assert.equal(short.status, 201, JSON.stringify(short.data)));
  check("its length is measured from the file and returned", () => assert.equal(short.data.asset.durationMs, 10000));
  check("the measurement is stored, not just reported", () => assert.equal(assetRow(short.data.asset.id).duration_ms, 10000));
  check("it is filed under the ad surface", () => assert.equal(assetRow(short.data.asset.id).purpose, "ad"));

  const long = await upload(uploader, { bytes: mp4(45), type: "video/mp4", name: "long.mp4", purpose: "ad" });
  check("a 45s video is refused", () => assert.equal(long.status, 400, JSON.stringify(long.data)));
  check("the refusal names the actual length", () => assert.match(String(long.data.error), /0:45/));
  check("the refusal names the cap", () => assert.match(String(long.data.error), /30s maximum/));

  const exact = await upload(uploader, { bytes: mp4(30), type: "video/mp4", name: "exact.mp4", purpose: "ad" });
  check("exactly 30s is accepted — the cap is inclusive", () => assert.equal(exact.status, 201, JSON.stringify(exact.data)));

  const justOver = await upload(uploader, { bytes: mp4(30.4), type: "video/mp4", name: "justover.mp4", purpose: "ad" });
  check("30.4s is refused: a fraction of a second over is still over", () => assert.equal(justOver.status, 400, JSON.stringify(justOver.data)));

  /* ── every audio container the uploader allows ─────────────────────────── */
  say("The cap holds for every audio container allowed");

  const longWav = await upload(uploader, { bytes: wav({ seconds: 45 }), type: "audio/wav", name: "long.wav", purpose: "ad" });
  check("a 45s WAV is refused", () => assert.equal(longWav.status, 400, JSON.stringify(longWav.data)));

  const longOpus = await upload(uploader, { bytes: opusOgg({ seconds: 45 }), type: "audio/ogg", name: "long.ogg", purpose: "ad" });
  check("a 45s Opus/OGG is refused", () => assert.equal(longOpus.status, 400, JSON.stringify(longOpus.data)));

  const longWebmAudio = await upload(uploader, { bytes: webm({ seconds: 45 }), type: "audio/webm", name: "long.weba", purpose: "ad" });
  check("a 45s WebM audio is refused", () => assert.equal(longWebmAudio.status, 400, JSON.stringify(longWebmAudio.data)));

  const longMp3 = await upload(uploader, { bytes: mp3({ totalMs: 45000 }), type: "audio/mpeg", name: "long.mp3", purpose: "ad" });
  check("a 45s MP3 is refused", () => assert.equal(longMp3.status, 400, JSON.stringify(longMp3.data)));

  const shortMp3 = await upload(uploader, { bytes: mp3({ totalMs: 20000 }), type: "audio/mpeg", name: "short.mp3", purpose: "ad" });
  check("a 20s MP3 is accepted", () => assert.equal(shortMp3.status, 201, JSON.stringify(shortMp3.data)));
  check("an MP3's Xing frame count is what got measured", () =>
    assert.ok(Math.abs(assetRow(shortMp3.data.asset.id).duration_ms - 20000) <= 60, String(assetRow(shortMp3.data.asset.id).duration_ms)));

  const longWebmVideo = await upload(uploader, { bytes: webm({ seconds: 90 }), type: "video/webm", name: "long.webm", purpose: "ad" });
  check("a 90s WebM video is refused", () => assert.equal(longWebmVideo.status, 400, JSON.stringify(longWebmVideo.data)));

  /* ── unknown length fails closed for ads ───────────────────────────────── */
  say("A file whose length cannot be read is not waved through");

  const noDuration = await upload(uploader, { bytes: mp4(0, { withMoov: false }), type: "video/mp4", name: "nodur.mp4", purpose: "ad" });
  check("an MP4 with no moov box is refused", () => assert.equal(noDuration.status, 400, JSON.stringify(noDuration.data)));
  check("the advertiser is told how to fix it", () => assert.match(String(noDuration.data.error), /Could not read how long/));

  /* ── images have no length ─────────────────────────────────────────────── */
  say("Images are unaffected");

  const image = await upload(uploader, { bytes: png, type: "image/png", name: "creative.png", purpose: "ad" });
  check("an image creative is accepted", () => assert.equal(image.status, 201, JSON.stringify(image.data)));
  check("it carries no duration", () => assert.equal(image.data.asset.durationMs, null));

  /* ── ordinary uploads are not capped, but the cap follows the file ─────── */
  say("The cap follows the file, not the form field");

  const asPost = await upload(advertiser, { bytes: mp4(45), type: "video/mp4", name: "post.mp4", purpose: "post" });
  check("a 45s video is still fine as an ordinary post", () => assert.equal(asPost.status, 201, JSON.stringify(asPost.data)));
  check("its length is recorded anyway", () => assert.equal(assetRow(asPost.data.asset.id).duration_ms, 45000));

  const sneak = await createCampaign(advertiser, { creativeUrl: asPost.data.asset.url });
  check("but it is refused when offered as an ad creative", () => assert.equal(sneak.status, 400, JSON.stringify(sneak.data)));
  check("and the reason is the length", () => assert.match(String(sneak.data.error), /too long/));

  /* ── the creative is judged before anything else can stop a campaign ───── */
  say("The creative is checked before the landing page is");

  const validCreative = await createCampaign(advertiser, { creativeUrl: short.data.asset.url });
  check("a valid uploaded creative is not what stops the campaign", () => {
    // No outbound HTTPS here, so the landing-page scan that runs *after* the
    // creative check cannot reach example.test. The point is which check fired.
    assert.equal(validCreative.status, 400, JSON.stringify(validCreative.data));
    assert.match(String(validCreative.data.error), /Landing page/, "the creative should have passed by then");
  });

  /* ── campaigns store and expose the measurement ────────────────────────── */
  say("A campaign records what its creative measured");

  const campaignId = insertCampaign(advertiser.id, { creativeUrl: short.data.asset.url, durationMs: 10000 });
  check("the stored length is readable from the campaign row", () => assert.equal(campaignRow(campaignId).creative_duration_ms, 10000));

  const audioCampaignId = insertCampaign(advertiser.id, {
    creativeUrl: shortMp3.data.asset.url,
    creativeType: "audio",
    format: "audio_preroll",
    durationMs: assetRow(shortMp3.data.asset.id).duration_ms,
  });
  check("an audio campaign carries its own measured length", () =>
    assert.ok(campaignRow(audioCampaignId).creative_duration_ms > 19000, String(campaignRow(audioCampaignId).creative_duration_ms)));

  const kindMismatch = await createCampaign(advertiser, { creativeUrl: shortMp3.data.asset.url, creativeType: "video" });
  check("an audio file cannot stand in for a video creative", () => assert.equal(kindMismatch.status, 400, JSON.stringify(kindMismatch.data)));
  check("and that is caught before the landing page is scanned", () =>
    assert.match(String(kindMismatch.data.error), /audio media|needs a video creative/i));

  const linked = await createCampaign(advertiser, { creativeUrl: "https://cdn.example.test/clip.mp4" });
  check("a linked creative is still scanned rather than trusted", () => assert.equal(linked.status, 400, JSON.stringify(linked.data)));

  const junk = await createCampaign(advertiser, { creativeUrl: "javascript:alert(1)" });
  check("a non-URL, non-asset creative is refused", () => assert.equal(junk.status, 400, JSON.stringify(junk.data)));
  check("with a message that says what is allowed", () =>
    assert.match(String(junk.data.error), /https link or a file uploaded to Elsku/));

  /* ── A/B variants ─────────────────────────────────────────────────────── */
  say("A variant is a creative in its own right");

  const longVariant = await upload(advertiser, { bytes: mp4(60), type: "video/mp4", name: "variant.mp4", purpose: "ad" });
  check("a 60s variant file is refused at upload", () => assert.equal(longVariant.status, 400, JSON.stringify(longVariant.data)));

  const variant = await api(
    "/api/ads/creatives",
    { method: "POST", body: JSON.stringify({ campaign_id: campaignId, creative_url: exact.data.asset.url, headline: "Variant A" }) },
    advertiser.cookie
  );
  check("a 30s variant joins the test", () => assert.equal(variant.status, 201, JSON.stringify(variant.data)));
  const variantDuration = withDb((db) =>
    db.prepare("SELECT COALESCE(duration_ms, 0) as duration_ms FROM ad_creatives WHERE id = ?").get(variant.data.id)?.duration_ms
  );
  check("the variant stores its measured length", () => assert.equal(variantDuration, 30000));
  check("and the response carries the scan that produced it", () =>
    assert.equal(variant.data.creative_scan?.durationMs, 30000));

  const longLinkedVariant = await api(
    "/api/ads/creatives",
    { method: "POST", body: JSON.stringify({ campaign_id: campaignId, creative_url: asPost.data.asset.url }) },
    advertiser.cookie
  );
  check("a 45s post asset is refused as a variant too", () => assert.equal(longLinkedVariant.status, 400, JSON.stringify(longLinkedVariant.data)));
  check("because it is over the cap, not because of its purpose", () =>
    assert.match(String(longLinkedVariant.data.error), /too long/));

  const audioVariantOnVideo = await api(
    "/api/ads/creatives",
    { method: "POST", body: JSON.stringify({ campaign_id: campaignId, creative_url: shortMp3.data.asset.url }) },
    advertiser.cookie
  );
  check("an audio variant cannot join a video campaign", () => assert.equal(audioVariantOnVideo.status, 400, JSON.stringify(audioVariantOnVideo.data)));

  const strangerVariant = await api(
    "/api/ads/creatives",
    { method: "POST", body: JSON.stringify({ campaign_id: campaignId, creative_url: exact.data.asset.url }) },
    uploader.cookie
  );
  check("somebody else's campaign cannot be given a variant", () => assert.equal(strangerVariant.status, 404, String(strangerVariant.status)));

  /* ── the admin path is not exempt ─────────────────────────────────────── */
  say("Creating a campaign in the console meets the same cap");

  const adminOk = await api(
    "/api/admin/ads",
    {
      method: "POST",
      body: JSON.stringify({
        advertiser_name: `${TAG} house`,
        format: "video_preroll",
        creative_type: "video",
        creative_url: short.data.asset.url,
        cta_url: "https://example.test/house",
        budget_cents: 1000,
        cpv_cents: 2,
      }),
    },
    admin.cookie
  );
  check("an admin can create a campaign from a 10s uploaded creative", () => assert.equal(adminOk.status, 200, JSON.stringify(adminOk.data)));
  check("and its length is stored", () => assert.equal(campaignRow(adminOk.data.campaignId).creative_duration_ms, 10000));

  const adminLong = await api(
    "/api/admin/ads",
    {
      method: "POST",
      body: JSON.stringify({
        advertiser_name: `${TAG} house`,
        format: "video_preroll",
        creative_type: "video",
        creative_url: asPost.data.asset.url,
        cta_url: "https://example.test/house",
        budget_cents: 1000,
        cpv_cents: 2,
      }),
    },
    admin.cookie
  );
  check("an admin cannot create one from a 45s creative", () => assert.equal(adminLong.status, 400, JSON.stringify(adminLong.data)));
  check("and is told it is the length", () => assert.match(String(adminLong.data.error), /too long/));

  const list = await api("/api/admin/ads", {}, admin.cookie);
  check("the console's campaign list can read the length", () => {
    assert.equal(list.status, 200, JSON.stringify(list.data).slice(0, 200));
    const row = list.data.campaigns.find((c) => c.id === adminOk.data.campaignId);
    assert.equal(Number(row.creative_duration_ms), 10000);
  });

  const drill = await api(`/api/admin/ads/${adminOk.data.campaignId}?days=7`, {}, admin.cookie);
  check("the drill-down carries it too", () => assert.equal(Number(drill.data.campaign.creative_duration_ms), 10000));

  const overview = await api("/api/admin/overview?days=7", {}, admin.cookie);
  check("the console states the caps as platform rules in force", () => {
    assert.equal(overview.data.config.max_ad_video_seconds, 30);
    assert.equal(overview.data.config.max_ad_audio_seconds, 30);
  });

  const asAdvertiser = await api("/api/admin/ads", {}, advertiser.cookie);
  check("an ordinary user still cannot read the console", () => assert.equal(asAdvertiser.status, 403, String(asAdvertiser.status)));
}

/** Remove every row and file this suite made. */
function cleanup() {
  const files = [];
  withDb((db) => {
    for (const id of created.assets) {
      const row = db.prepare("SELECT storage_path FROM media_assets WHERE id = ?").get(id);
      if (row?.storage_path && !String(row.storage_path).startsWith("r2://")) files.push(String(row.storage_path));
    }
    const like = `${TAG}%`;
    for (const stmt of [
      "DELETE FROM ad_creatives WHERE campaign_id IN (SELECT id FROM ad_campaigns WHERE advertiser_name LIKE ?)",
      "DELETE FROM ad_campaigns WHERE advertiser_name LIKE ?",
      "DELETE FROM media_assets WHERE uploader_id LIKE ?",
      "DELETE FROM transactions WHERE user_id LIKE ?",
      "DELETE FROM notifications WHERE user_id LIKE ?",
      "DELETE FROM audit_logs WHERE actor_id LIKE ?",
      "DELETE FROM sessions WHERE user_id LIKE ?",
      "DELETE FROM users WHERE id LIKE ?",
    ]) {
      try {
        db.prepare(stmt).run(like);
      } catch {
        // a table this suite did not touch
      }
    }
  });
  // Uploads land on local disk in this deployment; take the files with the rows.
  for (const file of files) {
    try {
      if (existsSync(file)) unlinkSync(file);
    } catch {
      // best effort
    }
  }
}

run()
  .then(() => {
    console.log(`\n${passed}/${passed + failed} ad-duration checks passed`);
    if (failed > 0) {
      console.log(`${failed} FAILED`);
      process.exitCode = 1;
    } else {
      console.log("\nAD DURATION CAPS VERIFIED");
    }
  })
  .catch((err) => {
    console.error("❌ AD DURATION SUITE FAILED:", err);
    process.exitCode = 1;
  })
  .finally(() => {
    try {
      cleanup();
    } catch (err) {
      console.error("cleanup failed:", err);
    }
  });
