import { NextRequest, NextResponse } from "next/server";
import { getDb, newId, getCloudflareBindings } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

export async function GET() {
  const bindings = (await getCloudflareBindings()) as Record<string, unknown>;
  const vapidPublicKey = String(
    bindings.VAPID_PUBLIC_KEY ||
      bindings.NEXT_PUBLIC_VAPID_PUBLIC_KEY ||
      process.env.VAPID_PUBLIC_KEY ||
      process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ||
      ""
  );
  return NextResponse.json({
    vapidPublicKey,
  });
}

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const db = await getDb();

  // Native Android FCM registration token (from the Elsku Android APK)
  const fcmToken = String(body.fcmToken || "").trim();
  if (fcmToken) {
    if (fcmToken.length > 4096) {
      return NextResponse.json({ error: "Invalid FCM token" }, { status: 400 });
    }
    await db.run(
      `CREATE TABLE IF NOT EXISTS push_tokens (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        token TEXT NOT NULL UNIQUE,
        platform TEXT NOT NULL DEFAULT 'android',
        created_at INTEGER NOT NULL
      )`
    );
    await db.run(
      `INSERT INTO push_tokens (id, user_id, token, platform, created_at)
       VALUES (?, ?, ?, 'android', ?)
       ON CONFLICT(token) DO UPDATE SET user_id = excluded.user_id, platform = 'android'`,
      newId("ptok"),
      user.id,
      fcmToken,
      Date.now()
    );
    return NextResponse.json({ ok: true });
  }

  // Browser Web Push subscription (VAPID)
  const endpoint = String(body.endpoint || "").trim();
  const p256dh = String(body.keys?.p256dh || "").trim();
  const auth = String(body.keys?.auth || "").trim();
  if (!endpoint || !p256dh || !auth) {
    return NextResponse.json({ error: "Invalid push subscription" }, { status: 400 });
  }

  // The table is created by the schema (src/lib/db.ts), not here: a table that
  // only exists once somebody has subscribed does not exist for the readers that
  // ask "can this person be reached?" — which is the question the re-engagement
  // job and the push diagnostics both need answered before anybody subscribes.

  await db.run(
    `INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, created_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh,
       auth = excluded.auth, created_at = excluded.created_at`,
    newId("psub"),
    user.id,
    endpoint,
    p256dh,
    auth,
    Math.floor(Date.now() / 1000)
  );

  return NextResponse.json({ ok: true });
}
