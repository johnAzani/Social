import { NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

/**
 * POST /api/analytics — record one product event.
 *
 * No third-party analytics: this is the minimum needed to answer "where do new
 * users fall out?" (signup → first post → first follow → first purchase). The
 * event name is validated against a fixed list so the table can't be used as
 * arbitrary key-value storage, and no free-form payload is accepted.
 */
const EVENTS = [
  "app_open",
  "signup_complete",
  "post_created",
  "comment_created",
  "follow_created",
  "story_created",
  "message_sent",
  "store_created",
  "product_created",
  "purchase_completed",
  "pro_purchased",
  "tip_sent",
  "report_created",
] as const;

type EventName = (typeof EVENTS)[number];

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ ok: false }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const name = String(body.event || "").trim() as EventName;
  if (!EVENTS.includes(name)) {
    return NextResponse.json({ error: "Unknown event" }, { status: 400 });
  }

  // A single platform string is enough for device-mix questions; no fingerprinting.
  const platform = String(body.platform || "").slice(0, 20);

  try {
    const db = await getDb();
    await db.run(
      "INSERT INTO analytics_events (id, user_id, event, platform, created_at) VALUES (?, ?, ?, ?, ?)",
      newId("evt"),
      user.id,
      name,
      platform,
      Date.now()
    );
  } catch {
    // analytics must never break a user action
  }

  return NextResponse.json({ ok: true });
}
