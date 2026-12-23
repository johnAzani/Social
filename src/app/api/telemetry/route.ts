import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { edgeGeography, snapshotCloudflareCf } from "@/lib/edge-geography";
import { parseDevice } from "@/lib/device";

/**
 * POST /api/telemetry — latest per-user device, geography and complete
 * Cloudflare request.cf snapshot for the admin analytics mix.
 *
 * What arrives here and why each piece is honest:
 *   - the complete serializable Cloudflare `request.cf` object, including any
 *     geolocation, network, bot-management, TLS, or fingerprint properties the
 *     runtime supplies. This can include IP-derived coordinates; it never
 *     requests browser GPS. The snapshot is admin-only and stored as JSON.
 *   - normalized country / region / city columns from that object (with
 *     cf-ipcountry as the country fallback) for existing aggregates.
 *   - platform / OS version / browser / phone-tablet-desktop parsed from the
 *     User-Agent the request carries anyway (src/lib/device.ts).
 *   - screen, pixel ratio, language, timezone, connection class and app mode
 *     (web / installed PWA / APK WebView) — things only the client knows, sent
 *     as capped scalars, never free-form.
 *   - browser-GPS lat/lng ONLY when `users.share_precise_location` is on,
 *     checked HERE, where the row is written. Those coordinates are rounded to
 *     ~11 m and opting out (in /api/users/me) deletes the dedicated GPS fields.
 *
 * One row per user, rewritten at most once per rate window unless a GPS fix,
 * missing geography, or first full cf snapshot is being filled in, so a busy
 * app cannot cause a write storm.
 */

const RATE_WINDOW_MS = 5 * 60 * 1000;
const ROUND = 1e4; // ~11 m — enough to answer "where", not "which door"

const cap = (v: unknown, n: number) => String(v ?? "").trim().slice(0, n);

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ ok: false }, { status: 401 });

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const dev = parseDevice(req.headers.get("user-agent") || "");

  const cfContext = await getCloudflareContext({ async: true }).catch(() => null);
  const currentCfPropertiesJson = snapshotCloudflareCf(cfContext?.cf);
  const cfGeo = cfContext?.cf as {
    country?: unknown;
    region?: unknown;
    regionCode?: unknown;
    city?: unknown;
  } | undefined;
  const isProduction = process.env.NODE_ENV === "production";
  const hasLocalGeoOverride =
    !isProduction &&
    ["cf-ipcountry", "cf-region", "cf-city"].some((name) => req.headers.has(name));
  const geo = edgeGeography(hasLocalGeoOverride ? undefined : cfGeo, {
    // Cloudflare overwrites its country header. Region/city are taken from
    // request.cf in production; custom headers are only a local test seam. A
    // supplied local header set takes precedence over Wrangler's fixed sample
    // cf properties so the live route tests can model different locations.
    country: req.headers.get("cf-ipcountry"),
    region: isProduction ? "" : req.headers.get("cf-region"),
    city: isProduction ? "" : req.headers.get("cf-city"),
  });
  const { country, region, city } = geo;

  const w = Math.min(99999, Math.max(0, Math.round(Number(body.w) || 0)));
  const h = Math.min(99999, Math.max(0, Math.round(Number(body.h) || 0)));
  const screen = w && h ? `${w}x${h}` : "";
  const dpr = Math.min(9, Math.max(0, Number(body.dpr) || 0));
  const lang = cap(body.lang, 35);
  const tz = cap(body.tz, 40);
  const connRaw = cap(body.conn, 8);
  const conn = body.save ? `${connRaw}+save` : connRaw;
  const modeRaw = cap(body.mode, 8);
  const app_mode = modeRaw === "web" || modeRaw === "pwa" || modeRaw === "apk" ? modeRaw : "";

  const precise = body.precise as { lat?: unknown; lng?: unknown; accuracy?: unknown } | undefined;
  const latIn = Number(precise?.lat);
  const lngIn = Number(precise?.lng);
  const hasPrecise = precise !== undefined && Number.isFinite(latIn) && Number.isFinite(lngIn);

  const db = await getDb();
  const me = await db.get<{ share_precise_location?: number | null; country_code?: string | null }>(
    "SELECT share_precise_location, country_code FROM users WHERE id = ?",
    user.id
  );
  const consent = Number(me?.share_precise_location || 0) === 1;

  const existing = await db.get<{
    updated_at: number;
    lat: number | null;
    lng: number | null;
    loc_accuracy: number | null;
    country: string;
    region: string;
    city: string;
    cf_properties_json: string;
  }>(
    "SELECT updated_at, lat, lng, loc_accuracy, country, region, city, cf_properties_json FROM user_telemetry WHERE user_id = ?",
    user.id
  );
  const storedCfPropertiesJson =
    currentCfPropertiesJson !== "{}" ? currentCfPropertiesJson : existing?.cf_properties_json || "{}";
  const now = Date.now();

  // A precise fix always writes (it is the point of the call). Also allow a
  // newly available edge location to fill blanks immediately after rollout;
  // otherwise the five-minute throttle would keep these rows as "—" until the
  // next telemetry window even though this request now has the missing data.
  const geographyFilledIn = Boolean(
    existing && ((!existing.country && country) || (!existing.region && region) || (!existing.city && city))
  );
  const cfSnapshotFilledIn = Boolean(
    existing && (!existing.cf_properties_json || existing.cf_properties_json === "{}") && currentCfPropertiesJson !== "{}"
  );
  if (
    existing &&
    !hasPrecise &&
    !geographyFilledIn &&
    !cfSnapshotFilledIn &&
    now - Number(existing.updated_at || 0) < RATE_WINDOW_MS
  ) {
    return NextResponse.json({ ok: true, skipped: "recent" });
  }

  const lat = consent && hasPrecise ? Math.round(latIn * ROUND) / ROUND : consent ? (existing?.lat ?? null) : null;
  const lng = consent && hasPrecise ? Math.round(lngIn * ROUND) / ROUND : consent ? (existing?.lng ?? null) : null;
  const loc_accuracy =
    consent && hasPrecise
      ? Math.min(99999, Math.max(0, Math.round(Number(precise?.accuracy) || 0)))
      : consent
        ? (existing?.loc_accuracy ?? null)
        : null;
  const loc_at = lat !== null ? (consent && hasPrecise ? now : Number(existing?.updated_at || 0) || now) : 0;

  if (existing) {
    await db.run(
      `UPDATE user_telemetry SET country = ?, region = ?, city = ?, cf_properties_json = ?, platform = ?, os_version = ?, browser = ?,
       device_kind = ?, app_mode = ?, screen = ?, dpr = ?, lang = ?, tz = ?, conn = ?, lat = ?, lng = ?,
       loc_accuracy = ?, loc_at = ?, updated_at = ? WHERE user_id = ?`,
      country, region, city, storedCfPropertiesJson, dev.platform, dev.os_version, dev.browser, dev.device_kind, app_mode, screen, dpr,
      lang, tz, conn, lat, lng, loc_accuracy, loc_at, now, user.id
    );
  } else {
    await db.run(
      `INSERT INTO user_telemetry (user_id, country, region, city, cf_properties_json, platform, os_version, browser, device_kind,
       app_mode, screen, dpr, lang, tz, conn, lat, lng, loc_accuracy, loc_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      user.id, country, region, city, storedCfPropertiesJson, dev.platform, dev.os_version, dev.browser, dev.device_kind, app_mode, screen,
      dpr, lang, tz, conn, lat, lng, loc_accuracy, loc_at, now
    );
  }

  // The country column the feed and admin already read, backfilled from the
  // same edge header, so a user who never opens the feed still counts.
  if (country && !String(me?.country_code || "")) {
    await db.run("UPDATE users SET country_code = ? WHERE id = ?", country, user.id);
  }

  return NextResponse.json({ ok: true });
}
