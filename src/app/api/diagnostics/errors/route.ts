import { NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { getDb } from "@/lib/db";
import { BUILD_ID } from "@/generated/build-id";

/**
 * The server's own words, through the same keyed door the courier already uses.
 *
 * Why this exists: the pulse diary could say what a *phone* saw — `GET /api/feed
 * 500 7562ms` — and nothing could say what the *server* thought while it failed.
 * `onRequestError` (src/instrumentation.ts) already writes every unhandled 500
 * into `error_events` with a message and a stack head, but its only readers are
 * `/api/admin/errors` and `/api/admin/overview`, both admin-gated: the courier
 * cannot sign in, so the eyes read one side of every conversation. A report with
 * one side missing is half a report, and half a report invites a theory where a
 * sentence should be.
 *
 * The same rules the pulse door keeps, for the same reasons:
 *   - the key is checked as a SHA-256 hash; the cleartext lives only in the
 *     courier workflow, never in the deployed bundle;
 *   - `user_id` is not selected, so identity stays in the ledger and never
 *     travels into a public issue. Messages may still carry the app's own opaque
 *     ids (`usr_…`, `med_…`) — the diary already prints those, and they are
 *     meaningless without the ledger;
 *   - `detail` is a *stack head*, not a stack: two lines, clipped. The first
 *     frame says where it died; the rest is our own public source tree.
 *
 * One deliberate asymmetry with the pulse door: a missing row here is itself
 * evidence. `logError` writes through `getDb()`, so if the database is the
 * dependency that hung, the failure to answer and the failure to record are the
 * same failure — and the digest is required to print that absence rather than
 * stay quiet about it.
 */
const READ_KEY_HASH = "7e094c3abbf8b68aea027ccaffd37908ad903939fc976b5a1bb506d6f79e0f6c";
/** The logger's own grouping window: repeats inside it collapse into one row. */
const WINDOW_MS = 24 * 3_600_000;
const MAX_ROWS = 60;
const STACK_LINES = 2;
const DETAIL_MAX = 220;

type Row = {
  source: string;
  message: string;
  detail: string;
  method: string;
  path: string;
  hits: number;
  status: string;
  last_seen_at: number;
  created_at: number;
};

/** Two frames, one line: where it died and who called it. */
function stackHead(detail: string): string {
  const lines = String(detail || "")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("at async NextServer"))
    .slice(0, STACK_LINES);
  const t = lines.join(" | ").replace(/\s+/g, " ");
  return t.length > DETAIL_MAX ? `${t.slice(0, DETAIL_MAX - 1)}…` : t;
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const key = url.searchParams.get("key") || "";
  if (!key || createHash("sha256").update(key).digest("hex") !== READ_KEY_HASH) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const sinceRaw = Number(url.searchParams.get("since") || 0);
  // `last_seen_at` and not `created_at`: a wall of nine identical failures is one
  // grouped row whose hits climbed, and the lift must see it because it happened
  // inside this window even though the group was opened earlier.
  const since = Number.isFinite(sinceRaw) && sinceRaw > 0 ? Math.round(sinceRaw) : Date.now() - WINDOW_MS;
  const db = await getDb();
  const rows = await db.all<Row>(
    `SELECT source, message, detail, method, path, hits, status, last_seen_at, created_at
       FROM error_events
      WHERE last_seen_at > ?
      ORDER BY last_seen_at ASC
      LIMIT ${MAX_ROWS}`,
    since
  );
  return NextResponse.json({
    build: BUILD_ID,
    since,
    errors: (rows || []).map((r) => ({
      source: r.source,
      message: String(r.message || "").slice(0, 300),
      stack: stackHead(r.detail),
      method: r.method,
      // The path portion only: a query string is the caller's business, and a
      // digest that matched on it would never match anything.
      path: String(r.path || "").split("?")[0].slice(0, 200),
      hits: Number(r.hits) || 1,
      status: r.status,
      last_seen_at: Number(r.last_seen_at) || 0,
      created_at: Number(r.created_at) || 0,
    })),
  });
}
