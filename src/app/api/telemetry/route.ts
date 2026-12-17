import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { parseDevice } from "@/lib/device";

/**
 * POST /api/telemetry — one device + geography snapshot per user, for the
 * admin analytics mix ("as much as you can get" without a surveillance
 * device).
 *
 * What arrives here and why each piece is honest:
 *   - country / region / city from the Cloudflare edge headers Workers already
 *     sets (cf-ipcountry, cf-region, cf-city). IP-level, never GPS.
 *   - platform / OS version / browser / phone-tablet-desktop parsed from the
 *     User-Agent the request carries anyway (src/lib/device.ts).
 *   - screen, pixel ratio, language, timezone, connection class and app mode
 *     (web / installed PWA / APK WebView) — things only the client knows, sent
 *     as capped scalars, never free-form.
 *   - precise lat/lng ONLY when `users.share_precise_location` is on, checked
 *     HERE, where the row is written — a UI toggle alone would be a promise
 *     the server could break. Coordinates are rounded to ~11 m and opting out
 *     (in /api/users/me) deletes what was stored.
 *
 * One row per user, rewritten at most once per rate window unless a precise
 * fix is in flight, so a busy app cannot turn the ledger into a write storm.
 */

const RATE_WINDOW_MS = 5 * 60 * 1000;
const ROUND = 1e4; // ~11 m — enough to answer "where", not "which door"

const cap = (v: unknown, n: number) => String(v ?? "").trim().slice(0, n);

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ ok: false }, { status: 401 });

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const dev = parseDevice(req.headers.get("user-agent") || "");

  const country = (req.headers.get("cf-ipcountry") || "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 2);
  const region = cap(req.headers.get("cf-region"), 80);
  const city = cap(req.headers.get("cf-city"), 80);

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

  const existing = await db.get<{ updated_at: number; lat: number | null; lng: number | null; loc_accuracy: number | null }>(
    "SELECT updated_at, lat, lng, loc_accuracy FROM user_telemetry WHERE user_id = ?",
    user.id
  );
  const now = Date.now();

  // A precise fix always writes (it is the point of the call); anything else
  // inside the rate window is a no-op so the ledger stays one row per user
  // without becoming a write storm.
  if (existing && !hasPrecise && now - Number(existing.updated_at || 0) < RATE_WINDOW_MS) {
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
      `UPDATE user_telemetry SET country = ?, region = ?, city = ?, platform = ?, os_version = ?, browser = ?,
       device_kind = ?, app_mode = ?, screen = ?, dpr = ?, lang = ?, tz = ?, conn = ?, lat = ?, lng = ?,
       loc_accuracy = ?, loc_at = ?, updated_at = ? WHERE user_id = ?`,
      country, region, city, dev.platform, dev.os_version, dev.browser, dev.device_kind, app_mode, screen, dpr,
      lang, tz, conn, lat, lng, loc_accuracy, loc_at, now, user.id
    );
  } else {
    await db.run(
      `INSERT INTO user_telemetry (user_id, country, region, city, platform, os_version, browser, device_kind,
       app_mode, screen, dpr, lang, tz, conn, lat, lng, loc_accuracy, loc_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      user.id, country, region, city, dev.platform, dev.os_version, dev.browser, dev.device_kind, app_mode, screen,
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
