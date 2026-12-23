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
 *   - admin Free/Paid modes work on every supported format, with wallet funding,
 *     creator-only payouts, viewer-reward exclusions and unspent-budget refunds;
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

const BASE = process.env.KORA_BASE || "http://127.0.0.1:3000";
const TAG = `dur${crypto.randomBytes(3).toString("hex")}`;

let passed = 0;
let failed = 0;
const created = { users: [], assets: [], campaigns: [], posts: [] };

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
      .prepare("SELECT format, creative_type, creative_url, COALESCE(creative_duration_ms, 0) as creative_duration_ms, status, payment_mode, created_by_user_id, budget_cents, spent_cents, refunded_cents, creator_share_pct, post_id FROM ad_campaigns WHERE id = ?")
      .get(campaignId)
  );
}

function walletBalance(userId) {
  return withDb((db) => Number(db.prepare("SELECT wallet_balance_cents FROM users WHERE id = ?").get(userId)?.wallet_balance_cents || 0));
}

function createPost(authorId) {
  const id = `${TAG}_post_${crypto.randomBytes(4).toString("hex")}`;
  const now = Date.now();
  withDb((db) => db.prepare("INSERT INTO posts (id, author_id, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run(id, authorId, "A creator post", now, now));
  created.posts.push(id);
  return id;
}

function createServe(campaignId, { userId = null, postId = null, format = "video_preroll", priceCents = 100, costCents = 0, createdAt = Date.now(), charged = 0 } = {}) {
  const id = `${TAG}_serve_${crypto.randomBytes(4).toString("hex")}`;
  const viewerKey = userId || `${TAG}_ip_${crypto.randomBytes(4).toString("hex")}`;
  withDb((db) => {
    db.prepare(
      `INSERT INTO ad_impressions (id, campaign_id, user_id, post_id, format, cost_cents, creator_share_cents,
         viewer_key, created_at, charged, price_cents)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`
    ).run(id, campaignId, userId, postId, format, costCents, viewerKey, createdAt, charged, priceCents);
  });
  return id;
}

async function verifiedView(serveId, ipSuffix) {
  return api("/api/ads/view", {
    method: "POST",
    body: JSON.stringify({ serveId }),
    headers: { "Content-Type": "application/json", "x-forwarded-for": `10.23.0.${ipSuffix}` },
  });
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
  const admin = makeUser("adm", { role: "admin", wallet: 2500 });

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
  check("admin-created campaigns default to Free without a wallet debit", () => {
    assert.equal(campaignRow(adminOk.data.campaignId).payment_mode, "free");
    assert.equal(walletBalance(admin.id), 2500);
  });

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
  check("the drill-down carries the measured length and Free mode", () => {
    assert.equal(Number(drill.data.campaign.creative_duration_ms), 10000);
    assert.equal(drill.data.campaign.payment_mode, "free");
  });

  const overview = await api("/api/admin/overview?days=7", {}, admin.cookie);
  check("the console states the caps as platform rules in force", () => {
    assert.equal(overview.data.config.max_ad_video_seconds, 30);
    assert.equal(overview.data.config.max_ad_audio_seconds, 30);
  });

  const asAdvertiser = await api("/api/admin/ads", {}, advertiser.cookie);
  check("an ordinary user still cannot read the console", () => assert.equal(asAdvertiser.status, 403, String(asAdvertiser.status)));

  /* ── Free/Paid is available on every admin ad format ─────────────────── */
  say("Free and Paid choices work across every supported admin ad format");

  const modeAdmin = makeUser("modes", { role: "admin", wallet: 20_000 });
  const formatCases = [
    { format: "video_preroll", creative_type: "video", creative_url: short.data.asset.url },
    { format: "audio_preroll", creative_type: "audio", creative_url: shortMp3.data.asset.url },
    { format: "image_banner", creative_type: "image", creative_url: image.data.asset.url },
    { format: "sponsored_poll" },
    { format: "story_interstitial", creative_type: "video", creative_url: short.data.asset.url },
    { format: "rewarded_video", creative_type: "video", creative_url: short.data.asset.url },
  ];
  const modeCampaigns = { free: {}, paid: {} };

  async function createModeCampaign(mode, formatCase, budget = 1000) {
    const body = {
      advertiser_name: `${TAG} ${mode} ${formatCase.format}`,
      payment_mode: mode,
      format: formatCase.format,
      headline: `${mode} ${formatCase.format}`,
      budget_cents: budget,
      cpv_cents: 100,
      creator_share_pct: 30,
      cta_url: "https://example.test/house",
      ...formatCase,
    };
    if (formatCase.format === "sponsored_poll") {
      body.question = `Question for ${mode}`;
      body.options = ["First", "Second"];
    }
    const result = await api(
      "/api/admin/ads",
      { method: "POST", body: JSON.stringify(body) },
      modeAdmin.cookie
    );
    if (result.data.campaignId) created.campaigns.push(result.data.campaignId);
    if (result.data.postId) created.posts.push(result.data.postId);
    return result;
  }

  for (const mode of ["free", "paid"]) {
    for (const formatCase of formatCases) {
      const result = await createModeCampaign(mode, formatCase);
      modeCampaigns[mode][formatCase.format] = result.data.campaignId;
      check(`${mode} campaigns support ${formatCase.format}`, () => {
        assert.equal(result.status, 200, JSON.stringify(result.data));
        assert.equal(result.data.payment_mode, mode);
        assert.equal(Number(result.data.funded_cents), mode === "paid" ? 1000 : 0);
        const campaign = campaignRow(result.data.campaignId);
        assert.equal(campaign.format, formatCase.format);
        assert.equal(campaign.payment_mode, mode);
        assert.equal(Number(campaign.budget_cents), 1000);
        assert.equal(Number(campaign.creator_share_pct), 30);
        assert.equal(campaign.created_by_user_id, mode === "paid" ? modeAdmin.id : null);
        if (formatCase.format === "sponsored_poll") assert.equal(campaign.post_id, result.data.postId);
      });
    }
  }

  check("only Paid campaigns debit the admin wallet, in full, up front", () => {
    assert.equal(walletBalance(modeAdmin.id), 14_000);
    const totals = withDb((db) => db.prepare(
      "SELECT COUNT(*) AS n, COALESCE(SUM(amount_cents), 0) AS cents FROM transactions WHERE user_id = ? AND type = 'ad_spend'"
    ).get(modeAdmin.id));
    assert.equal(Number(totals.n), 6);
    assert.equal(Number(totals.cents), 6_000);
  });
  const modeList = await api("/api/admin/ads", {}, modeAdmin.cookie);
  check("the console list exposes both payment modes", () => {
    assert.equal(modeList.status, 200, JSON.stringify(modeList.data));
    assert.equal(modeList.data.campaigns.find((c) => c.id === modeCampaigns.free.video_preroll).payment_mode, "free");
    assert.equal(modeList.data.campaigns.find((c) => c.id === modeCampaigns.paid.video_preroll).payment_mode, "paid");
  });

  const selfServeAds = await api("/api/ads/mine", {}, modeAdmin.cookie);
  check("admin House Ads stay out of the self-serve advertiser dashboard", () => {
    assert.equal(selfServeAds.status, 200, JSON.stringify(selfServeAds.data));
    assert.equal(selfServeAds.data.campaigns.length, 0);
    assert.equal(Number(selfServeAds.data.lifetime_spend_cents), 0);
  });
  const selfServeVariants = await api(
    `/api/ads/creatives?campaign_id=${modeCampaigns.paid.video_preroll}`,
    {},
    modeAdmin.cookie
  );
  check("self-serve creative tools cannot access an admin Paid campaign", () => assert.equal(selfServeVariants.status, 404));
  const balanceBeforeSelfServeEnd = walletBalance(modeAdmin.id);
  const selfServeEnd = await api(
    `/api/ads/${modeCampaigns.paid.video_preroll}`,
    { method: "PATCH", body: JSON.stringify({ action: "end" }) },
    modeAdmin.cookie
  );
  check("admin Paid campaigns can only be ended from the admin console", () => {
    assert.equal(selfServeEnd.status, 404, JSON.stringify(selfServeEnd.data));
    assert.equal(walletBalance(modeAdmin.id), balanceBeforeSelfServeEnd);
    assert.equal(campaignRow(modeCampaigns.paid.video_preroll).status, "active");
  });

  const freeAttempt = makeUser("freeattempt");
  const selfServeFreeCreate = await api(
    "/api/ads/create",
    {
      method: "POST",
      body: JSON.stringify({
        payment_mode: "free",
        format: "sponsored_poll",
        advertiser_name: `${TAG} self-serve Free attempt`,
        headline: "Free campaign?",
        question: "Can a user create a Free house ad?",
        options: ["Yes", "No"],
        budget_cents: 1000,
        cpv_cents: 100,
      }),
    },
    freeAttempt.cookie
  );
  check("self-serve advertisers cannot select the admin-only Free mode", () => {
    assert.equal(selfServeFreeCreate.status, 400, JSON.stringify(selfServeFreeCreate.data));
    assert.match(String(selfServeFreeCreate.data.error), /only be set from the admin console/);
    assert.equal(walletBalance(freeAttempt.id), 0);
  });

  const poorAdmin = makeUser("poormode", { role: "admin", wallet: 50 });
  const unaffordable = await api("/api/admin/ads", {
    method: "POST",
    body: JSON.stringify({
      advertiser_name: `${TAG} unaffordable Paid poll`,
      payment_mode: "paid",
      format: "sponsored_poll",
      question: "Can this admin fund the budget?",
      options: ["Yes", "No"],
      budget_cents: 500,
      cpv_cents: 100,
      creator_share_pct: 30,
    }),
  }, poorAdmin.cookie);
  check("an underfunded admin cannot create a Paid campaign or lose wallet funds", () => {
    assert.equal(unaffordable.status, 402, JSON.stringify(unaffordable.data));
    assert.equal(walletBalance(poorAdmin.id), 50);
    const count = withDb((db) => db.prepare(
      "SELECT COUNT(*) AS n FROM transactions WHERE user_id = ? AND type = 'ad_spend'"
    ).get(poorAdmin.id).n);
    assert.equal(Number(count), 0);
  });

  const paidCreator = makeUser("paidcreator");
  const paidPost = createPost(paidCreator.id);
  const paidServe = createServe(modeCampaigns.paid.video_preroll, {
    postId: paidPost,
    format: "video_preroll",
    priceCents: 100,
  });
  const paidView = await verifiedView(paidServe, 51);
  check("a Paid verified view pays only the content creator at the configured share", () => {
    assert.equal(paidView.status, 200, JSON.stringify(paidView.data));
    assert.equal(paidView.data.charged, true);
    assert.equal(walletBalance(paidCreator.id), 30);
    assert.equal(walletBalance(modeAdmin.id), 14_000, "creator payout comes from campaign escrow, not a second wallet debit");
    const impression = withDb((db) => db.prepare(
      "SELECT cost_cents, creator_share_cents, charged FROM ad_impressions WHERE id = ?"
    ).get(paidServe));
    assert.equal(Number(impression.cost_cents), 100);
    assert.equal(Number(impression.creator_share_cents), 30);
    assert.equal(Number(impression.charged), 1);
    const revenue = withDb((db) => db.prepare(
      "SELECT user_id, recipient_id, creator_earning_cents FROM transactions WHERE type = 'ad_revenue' AND post_id = ?"
    ).get(paidPost));
    assert.equal(revenue.user_id, modeAdmin.id);
    assert.equal(revenue.recipient_id, paidCreator.id);
    assert.equal(Number(revenue.creator_earning_cents), 30);
  });

  const paidPollId = modeCampaigns.paid.sponsored_poll;
  const paidPollPostId = campaignRow(paidPollId).post_id;
  const paidPollImpression = await api("/api/ads/impression", {
    method: "POST",
    body: JSON.stringify({ campaignId: paidPollId, postId: paidPollPostId }),
    headers: { "x-forwarded-for": "10.23.1.53" },
  });
  check("a Paid Sponsored Poll charges its campaign but does not pay its own admin-authored post", () => {
    assert.equal(paidPollImpression.status, 200, JSON.stringify(paidPollImpression.data));
    assert.equal(paidPollImpression.data.charged, true);
    const impression = withDb((db) => db.prepare(
      "SELECT cost_cents, creator_share_cents FROM ad_impressions WHERE campaign_id = ? AND post_id = ? ORDER BY created_at DESC LIMIT 1"
    ).get(paidPollId, paidPollPostId));
    assert.equal(Number(impression.cost_cents), 100);
    assert.equal(Number(impression.creator_share_cents), 0);
    const payoutCount = withDb((db) => db.prepare(
      "SELECT COUNT(*) AS n FROM transactions WHERE type = 'ad_revenue' AND post_id = ?"
    ).get(paidPollPostId).n);
    assert.equal(Number(payoutCount), 0);
  });

  const freeCreator = makeUser("freecreator");
  const freePost = createPost(freeCreator.id);
  const freeServe = createServe(modeCampaigns.free.image_banner, {
    postId: freePost,
    format: "image_banner",
    priceCents: 100,
  });
  const freeView = await verifiedView(freeServe, 52);
  check("a Free verified view does not pay the content creator", () => {
    assert.equal(freeView.status, 200, JSON.stringify(freeView.data));
    assert.equal(freeView.data.charged, true);
    assert.equal(walletBalance(freeCreator.id), 0);
    const impression = withDb((db) => db.prepare(
      "SELECT cost_cents, creator_share_cents FROM ad_impressions WHERE id = ?"
    ).get(freeServe));
    assert.equal(Number(impression.cost_cents), 0, "Free delivery is not recorded as paid ad revenue");
    assert.equal(Number(impression.creator_share_cents), 0);
    assert.equal(Number(campaignRow(modeCampaigns.free.image_banner).spent_cents), 100, "the delivery cap still advances");
  });

  const rewardViewer = makeUser("rewardviewer");
  for (const mode of ["free", "paid"]) {
    const serveId = createServe(modeCampaigns[mode].rewarded_video, {
      userId: rewardViewer.id,
      format: "rewarded_video",
      priceCents: 100,
      costCents: 100,
      createdAt: Date.now() - 20_000,
      charged: 1,
    });
    const denied = await api(
      "/api/ads/reward",
      { method: "POST", body: JSON.stringify({ serveId }) },
      rewardViewer.cookie
    );
    check(`${mode} admin campaigns never pay viewers`, () => {
      assert.equal(denied.status, 400, JSON.stringify(denied.data));
      assert.equal(walletBalance(rewardViewer.id), 0);
      const row = withDb((db) => db.prepare("SELECT rewarded FROM ad_impressions WHERE id = ?").get(serveId));
      assert.equal(Number(row.rewarded), 0);
    });
  }

  const standardRewardCampaign = insertCampaign(modeAdmin.id, {
    creativeUrl: image.data.asset.url,
    creativeType: "image",
    format: "rewarded_video",
  });
  const selfServeWithStandard = await api("/api/ads/mine", {}, modeAdmin.cookie);
  check("standard advertiser campaigns remain visible in self-serve ads", () => {
    assert.equal(selfServeWithStandard.status, 200, JSON.stringify(selfServeWithStandard.data));
    assert.ok(selfServeWithStandard.data.campaigns.some((c) => c.id === standardRewardCampaign));
    assert.equal(Number(selfServeWithStandard.data.lifetime_spend_cents), 10_000);
  });
  const standardServe = createServe(standardRewardCampaign, {
    userId: rewardViewer.id,
    format: "rewarded_video",
    priceCents: 100,
    costCents: 100,
    createdAt: Date.now() - 20_000,
    charged: 1,
  });
  const standardReward = await api(
    "/api/ads/reward",
    { method: "POST", body: JSON.stringify({ serveId: standardServe }) },
    rewardViewer.cookie
  );
  check("the existing advertiser-funded viewer-reward flow still works", () => {
    assert.equal(standardReward.status, 200, JSON.stringify(standardReward.data));
    assert.equal(Number(standardReward.data.reward_cents), 50);
    assert.equal(walletBalance(rewardViewer.id), 50);
  });

  const adminOverview = await api("/api/admin/overview?days=7", {}, modeAdmin.cookie);
  const expectedOverviewMoney = withDb((db) => ({
    escrow: db.prepare(
      "SELECT COALESCE(SUM(MAX(0, budget_cents - spent_cents - COALESCE(refunded_cents, 0))), 0) AS cents FROM ad_campaigns WHERE status = 'active' AND COALESCE(payment_mode, 'standard') != 'free'"
    ).get().cents,
    spent: db.prepare(
      "SELECT COALESCE(SUM(spent_cents), 0) AS cents FROM ad_campaigns WHERE COALESCE(payment_mode, 'standard') != 'free'"
    ).get().cents,
    revenue: db.prepare(
      "SELECT COALESCE(SUM(i.cost_cents), 0) AS cents FROM ad_impressions i JOIN ad_campaigns c ON c.id = i.campaign_id WHERE i.created_at >= ? AND i.charged = 1 AND COALESCE(c.payment_mode, 'standard') != 'free'"
    ).get(Date.now() - 7 * 86_400_000).cents,
  }));
  check("Free delivery budgets are excluded from the console's financial escrow and revenue totals", () => {
    assert.equal(adminOverview.status, 200, JSON.stringify(adminOverview.data));
    assert.equal(Number(adminOverview.data.kpis.ad_escrow_held_cents), Number(expectedOverviewMoney.escrow));
    assert.equal(Number(adminOverview.data.kpis.ad_spent_lifetime_cents), Number(expectedOverviewMoney.spent));
    assert.equal(Number(adminOverview.data.kpis.ad_revenue_cents), Number(expectedOverviewMoney.revenue));
  });

  const beforeEnd = walletBalance(modeAdmin.id);
  withDb((db) => db.prepare("UPDATE ad_campaigns SET spent_cents = 300 WHERE id = ?").run(modeCampaigns.paid.sponsored_poll));
  const ended = await api(
    `/api/admin/ads/${modeCampaigns.paid.sponsored_poll}`,
    { method: "PATCH", body: JSON.stringify({ status: "ended" }) },
    modeAdmin.cookie
  );
  check("ending a Paid campaign refunds only its unspent budget", () => {
    assert.equal(ended.status, 200, JSON.stringify(ended.data));
    assert.equal(Number(ended.data.refunded_cents), 700);
    assert.equal(walletBalance(modeAdmin.id), beforeEnd + 700);
    const campaign = campaignRow(modeCampaigns.paid.sponsored_poll);
    assert.equal(Number(campaign.spent_cents), 300);
    assert.equal(Number(campaign.refunded_cents), 700);
    assert.equal(campaign.status, "ended");
    const refund = withDb((db) => db.prepare(
      "SELECT amount_cents FROM transactions WHERE user_id = ? AND type = 'ad_refund' AND recipient_id = ?"
    ).get(modeAdmin.id, modeAdmin.id));
    assert.equal(Number(refund.amount_cents), 700);
  });
  const afterEnd = walletBalance(modeAdmin.id);
  const repeatedEnd = await api(
    `/api/admin/ads/${modeCampaigns.paid.sponsored_poll}`,
    { method: "PATCH", body: JSON.stringify({ status: "ended" }) },
    modeAdmin.cookie
  );
  check("repeating the end action never refunds the same Paid budget twice", () => {
    assert.equal(repeatedEnd.status, 200, JSON.stringify(repeatedEnd.data));
    assert.equal(Number(repeatedEnd.data.refunded_cents), 0);
    assert.equal(walletBalance(modeAdmin.id), afterEnd);
  });

  const rejectedCampaign = await createModeCampaign("paid", { format: "sponsored_poll" }, 500);
  const rejectedId = rejectedCampaign.data.campaignId;
  withDb((db) => db.prepare("UPDATE ad_campaigns SET spent_cents = 125 WHERE id = ?").run(rejectedId));
  const beforeReject = walletBalance(modeAdmin.id);
  const rejected = await api(
    `/api/admin/ads/${rejectedId}`,
    { method: "PATCH", body: JSON.stringify({ status: "rejected", reason: "Test rejection" }) },
    modeAdmin.cookie
  );
  check("rejecting a Paid campaign refunds only its unspent budget", () => {
    assert.equal(rejected.status, 200, JSON.stringify(rejected.data));
    assert.equal(Number(rejected.data.refunded_cents), 375);
    assert.equal(walletBalance(modeAdmin.id), beforeReject + 375);
    assert.equal(Number(campaignRow(rejectedId).refunded_cents), 375);
  });

  const beforeFreeEnd = walletBalance(modeAdmin.id);
  const freeEnded = await api(
    `/api/admin/ads/${modeCampaigns.free.sponsored_poll}`,
    { method: "PATCH", body: JSON.stringify({ status: "ended" }) },
    modeAdmin.cookie
  );
  check("ending a Free campaign never creates a wallet refund", () => {
    assert.equal(freeEnded.status, 200, JSON.stringify(freeEnded.data));
    assert.equal(Number(freeEnded.data.refunded_cents), 0);
    assert.equal(Number(campaignRow(modeCampaigns.free.sponsored_poll).refunded_cents), 0);
    assert.equal(walletBalance(modeAdmin.id), beforeFreeEnd);
  });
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
      "DELETE FROM ad_impressions WHERE campaign_id IN (SELECT id FROM ad_campaigns WHERE advertiser_name LIKE ?)",
      "DELETE FROM ad_campaigns WHERE advertiser_name LIKE ?",
      "DELETE FROM posts WHERE id LIKE ?",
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
