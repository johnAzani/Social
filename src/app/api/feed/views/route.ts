import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { rateLimit } from "@/lib/rate-limit";

// Reach tracking for creator insights. The client pings once per post it
// actually rendered in a signed-in feed (deduped per session), so a "view"
// means "appeared on a member's screen", not "row was selected by a query".
// Fire-and-forget by design: a failed ping must never surface in the UI, and
// the upsert makes retries harmless.
export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = (await req.json().catch(() => ({}))) as { ids?: unknown };
  const raw = Array.isArray(body.ids) ? body.ids : [];
  const ids = [...new Set(raw.map((x) => String(x || "").trim()).filter(Boolean))].slice(0, 50);
  if (ids.length === 0) return NextResponse.json({ ok: true, recorded: 0 });

  // A feed page is at most 50 posts, so 24 pings a minute is generous headroom
  // for fast scrolling and retries, and it keeps a scripted client from
  // inflating somebody's reach numbers.
  const limit = await rateLimit(`feedview:${user.id}`, 24, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many requests" },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
    );
  }

  const db = await getDb();
  const now = Date.now();
  for (const id of ids) {
    await db.run(
      `INSERT INTO post_views (post_id, user_id, first_seen_at, last_seen_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT (post_id, user_id) DO UPDATE SET last_seen_at = excluded.last_seen_at`,
      id,
      user.id,
      now,
      now
    );
  }
  return NextResponse.json({ ok: true, recorded: ids.length });
}
