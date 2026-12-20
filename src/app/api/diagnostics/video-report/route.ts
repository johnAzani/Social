import { NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { getCurrentUser } from "@/lib/auth";
import { dbInitStats, getDb, newId } from "@/lib/db";
import { ringSnapshot } from "@/lib/serverRing";
import { rateLimit } from "@/lib/rate-limit";

/**
 * The inbox door for device autopsies.
 *
 * WRITE (POST, session required, rate-limited): a phone whose video stage
 * stalled, errored, or received a tap that never became playback posts its
 * confession here. Stored in device_reports, capped at 8 KB, no credentials —
 * only the device's own words: element attributes, computed opacity, the event
 * ring, the play() refusal name, the tap audit, the range probes.
 *
 * READ (GET, keyed): the scheduled GitHub workflow lifts recent reports into
 * the repo's inbox issue, because that is the one channel the sandbox can
 * read. The key travels in the workflow file and is verified here as a SHA-256
 * hash, so the repository never holds the cleartext and the endpoint is not a
 * public diary: without the key, 403. Reports are identity-stripped on the way
 * out — the user id stays in the ledger, never in the response.
 */

/** SHA-256 of the courier's read key. The cleartext lives only in the workflow. */
const READ_KEY_HASH = "7e094c3abbf8b68aea027ccaffd37908ad903939fc976b5a1bb506d6f79e0f6c";
/** How far back the courier may read, in hours. */
const READ_WINDOW_HOURS = 48;
const PAYLOAD_CAP = 8000;

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const limit = await rateLimit(`diagnostics:${user.id}`, 6, 3_600_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many reports. The inbox is patient; try again later.", retry_after: limit.retryAfterSeconds },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
    );
  }

  let raw = "";
  try {
    raw = await req.text();
  } catch {
    return NextResponse.json({ error: "Bad request" }, { status: 400 });
  }
  if (!raw || raw.length > PAYLOAD_CAP) {
    return NextResponse.json({ error: "Report too large" }, { status: 413 });
  }

  const db = await getDb();
  await db.run(
    "INSERT INTO device_reports (id, user_id, payload, created_at) VALUES (?,?,?,?)",
    newId("rep_"),
    user.id,
    raw,
    Date.now()
  );
  return NextResponse.json({ ok: true });
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const key = url.searchParams.get("key") || "";
  if (!key || createHash("sha256").update(key).digest("hex") !== READ_KEY_HASH) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  // The ring and the init stats ride EVERY answer, including a degraded one:
  // this door used to call getDb() before saying anything, so during the very
  // episodes it exists to describe it 500'd like everything else and the
  // courier lifted silence (§38).
  const since = Date.now() - READ_WINDOW_HOURS * 3_600_000;
  let rows: { id: string; payload: string; created_at: number }[] = [];
  let dbNote = "";
  try {
    const db = await getDb();
    rows =
      (await db.all<{ id: string; payload: string; created_at: number }>(
        "SELECT id, payload, created_at FROM device_reports WHERE created_at > ? ORDER BY created_at DESC LIMIT 20",
        since
      )) || [];
  } catch (err) {
    dbNote = `db unreachable: ${String((err as Error)?.message || err).slice(0, 200)}`;
  }
  return NextResponse.json({
    reports: rows,
    serverRing: ringSnapshot().slice(-40),
    dbInit: dbInitStats(),
    ...(dbNote ? { dbNote } : {}),
  });
}
