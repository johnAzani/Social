import { NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { getCurrentUser } from "@/lib/auth";
import { getDb, newId } from "@/lib/db";
import { rateLimit } from "@/lib/rate-limit";
import { BUILD_ID } from "@/generated/build-id";

/**
 * The pulse inbox: batches from src/lib/pulse.ts land here, and the courier
 * reads them back through the same key the video confessions use.
 *
 * What this route promises:
 *   - anybody may pulse (a signed-out phone's black screen is still truth),
 *     but a coarse key — the session, or the edge's forwarded address — is
 *     rate limited so the ledger is a diary, not a flood target;
 *   - payloads are capped (240 events, 160-char details) and re-clipped here,
 *     because a client that forgot to clip must not become a storage bill;
 *   - rows live 48 hours; every ingest prunes its own elders, so the table
 *     bounds itself without a cron;
 *   - the read door is a SHA-256 key check, exactly like the video report's:
 *     the cleartext lives only in the courier workflow.
 */
const READ_KEY_HASH = "7e094c3abbf8b68aea027ccaffd37908ad903939fc976b5a1bb506d6f79e0f6c";
const KEEP_MS = 48 * 3_600_000;
/**
 * How much of a window one lift may carry.
 *
 * The query reads OLDEST first and the courier's marker advances to the newest
 * event it was handed, so a window wider than this is not lost — it is carried
 * into the next lift. What must not happen is the digest printing "400 events
 * since the last lift" as though that were the whole window: a busy twenty
 * minutes is exactly when the diary matters most, and §28.5's law is that a
 * section which cannot show everything says so out loud.
 */
const READ_LIMIT = 400;
const MAX_EVENTS = 240;
const DETAIL_MAX = 160;
const KIND_MAX = 40;

const clip = (s: unknown, max: number): string => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

export async function POST(req: Request) {
  const user = await getCurrentUser();
  const fwd = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim();
  const limit = await rateLimit(`pulse:${user?.id || `anon:${fwd || "local"}`}`, 120, 3_600_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "The diary is full for this hour; the ring keeps what it can.", retry_after: limit.retryAfterSeconds },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
    );
  }

  let body: { events?: unknown; build?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Bad request" }, { status: 400 });
  }
  const raw = Array.isArray(body.events) ? body.events : [];
  if (raw.length === 0) return NextResponse.json({ ok: true, kept: 0 });
  const now = Date.now();
  const events = raw.slice(0, MAX_EVENTS).map((e) => {
    const ev = (e || {}) as { k?: unknown; d?: unknown; at?: unknown };
    const at = Number(ev.at);
    return {
      k: clip(ev.k, KIND_MAX) || "unknown",
      d: clip(ev.d, DETAIL_MAX),
      // A clock that lies is clamped to the last 48 h window rather than
      // poisoning the diary's ordering forever.
      at: Number.isFinite(at) && at > now - KEEP_MS && at <= now + 60_000 ? Math.round(at) : now,
    };
  });

  const ua = clip(req.headers.get("user-agent") || "", 200);
  // The build that SAW these events, not the build serving this request: the
  // digest is only evidence if every line can be attributed. An old shell
  // serving a cached bundle reports old behaviour, and without this column a
  // new deploy looks guilty of an old phone's failures.
  const build = clip(body.build, 40);
  const db = await getDb();
  for (const ev of events) {
    await db.run(
      "INSERT INTO pulse_events (id, user_id, kind, detail, ua, build, at) VALUES (?,?,?,?,?,?,?)",
      newId("pul_"),
      user?.id || "",
      ev.k,
      ev.d,
      ua,
      build,
      ev.at
    );
  }
  await db.run("DELETE FROM pulse_events WHERE at < ?", now - KEEP_MS);
  return NextResponse.json({ ok: true, kept: events.length });
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const key = url.searchParams.get("key") || "";
  if (!key || createHash("sha256").update(key).digest("hex") !== READ_KEY_HASH) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const sinceRaw = Number(url.searchParams.get("since") || 0);
  const since = Number.isFinite(sinceRaw) && sinceRaw > 0 ? Math.round(sinceRaw) : Date.now() - KEEP_MS;
  const db = await getDb();
  // Identity stays in the ledger and never travels: the digest counts kinds and
  // reads details, and a diary that named its witnesses would be a liability
  // the moment it was lifted into a public issue.
  // Ask for one more than the limit: "did the window overflow?" has to be an
  // answer, not a guess. `rows.length >= READ_LIMIT` would report a cut on a
  // window that happened to hold exactly 400 events and no more.
  const fetched =
    (await db.all<{ kind: string; detail: string; build: string; at: number }>(
      `SELECT kind, detail, build, at FROM pulse_events WHERE at > ? ORDER BY at ASC LIMIT ${READ_LIMIT + 1}`,
      since
    )) || [];
  const truncated = fetched.length > READ_LIMIT;
  const rows = truncated ? fetched.slice(0, READ_LIMIT) : fetched;
  // The last known boot lines, from the whole retention window and not just this
  // lift's slice. A boot happens once per session, so a window that opens
  // mid-session carries no boot line at all — and the r227 lift proved the cost:
  // eleven events, `seen by builds: 890f0e9=11`, and no way to say whether that
  // phone was a data-saver phone, which is the fact the app forks on (§25). The
  // digest marks these as last known rather than passing them off as this
  // window's own.
  const sessions = await db.all<{ detail: string; build: string; at: number }>(
    "SELECT detail, build, at FROM pulse_events WHERE kind = 'boot' AND detail <> '' AND at > ? ORDER BY at DESC LIMIT 6",
    Date.now() - KEEP_MS
  );
  return NextResponse.json({
    build: BUILD_ID,
    events: rows,
    sessions: sessions || [],
    /**
     * Additive, so an older courier reading `events` alone still works. What it
     * lets the digest do is say when a window was cut, and let any other reader
     * know that "oldest first" is the order — a caller who asks with no `since`
     * and expects the latest 400 gets the *earliest* 400 of the last two days,
     * which is the carry-over shape the courier needs and a surprise to everybody
     * else. The suite that found this read it without a window and could not find
     * the events it had just posted.
     */
    window: {
      since,
      limit: READ_LIMIT,
      returned: rows.length,
      truncated,
      oldest_at: rows.length ? Number(rows[0].at) : null,
      newest_at: rows.length ? Number(rows[rows.length - 1].at) : null,
      order: "asc",
    },
  });
}
