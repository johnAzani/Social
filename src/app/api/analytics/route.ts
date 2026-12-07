import { NextResponse } from "next/server";
import { getDb, newId } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { EVENTS, isEventName } from "@/lib/analytics";

/**
 * POST /api/analytics — record one product event from the client.
 *
 * No third-party analytics: this is the minimum needed to answer "where do new
 * users fall out?". The event name is validated against the shared whitelist in
 * `src/lib/analytics.ts` (unknown name → 400) and no free-form payload is
 * accepted, so the table cannot be used as arbitrary key-value storage.
 *
 * The server also records events itself at the point an action really happens;
 * this endpoint only exists for things only the client can know (app opened).
 */
export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ ok: false }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const name = String(body.event || "").trim();
  if (!isEventName(name)) {
    return NextResponse.json({ error: "Unknown event", allowed: EVENTS }, { status: 400 });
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
