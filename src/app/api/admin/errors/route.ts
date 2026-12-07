import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser, logAudit } from "@/lib/auth";

/**
 * GET /api/admin/errors — tracked errors for the admin console.
 *
 * Grouped by a normalised fingerprint, not a raw count of rows: one row can be
 * thousands of occurrences, and the interesting question is "which failures are
 * happening and are they new", not "how many times was this logged".
 *
 * Query params:
 *   status  open (default) | resolved | all
 *   limit   rows, 10–100 (default 50)
 *
 * Admin-only; errors never expose themselves to ordinary users.
 */
export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (user.role !== "admin") return NextResponse.json({ error: "Admins only" }, { status: 403 });

  const url = new URL(req.url);
  const limit = Math.min(100, Math.max(10, Number(url.searchParams.get("limit") || 50)));
  const statusParam = String(url.searchParams.get("status") || "open");
  const status = ["open", "resolved", "all"].includes(statusParam) ? statusParam : "open";
  const db = await getDb();

  const statusClause = status === "all" ? "" : "WHERE status = ?";
  const params: Array<string | number> = status === "all" ? [limit] : [status, limit];

  const errors = await db.all<{
    id: string;
    source: string;
    message: string;
    detail: string;
    method: string;
    path: string;
    user_id: string;
    created_at: number;
    last_seen_at: number;
    hits: number;
    status: string;
    fingerprint: string;
  }>(
    `SELECT id, source, message, detail, method, path, user_id, created_at, last_seen_at,
            hits, status, fingerprint
     FROM error_events
     ${statusClause}
     ORDER BY last_seen_at DESC, created_at DESC
     LIMIT ?`,
    ...params
  );

  // Grouping by fingerprint shows what is actually breaking vs. one-off noise,
  // counting every occurrence inside the group (not just the newest row).
  const byGroup = await db.all<{ fingerprint: string; group: string; occurrences: number; last_seen: number }>(
    `SELECT fingerprint, message as "group", SUM(hits) as occurrences, MAX(last_seen_at) as last_seen
     FROM error_events
     WHERE created_at > ? ${status === "all" ? "" : "AND status = ?"}
     GROUP BY fingerprint
     ORDER BY occurrences DESC
     LIMIT 20`,
    ...(status === "all" ? [Date.now() - 7 * 24 * 60 * 60 * 1000] : [Date.now() - 7 * 24 * 60 * 60 * 1000, status])
  );

  const openCount = Number(
    (await db.get<{ c: number }>("SELECT COUNT(*) as c FROM error_events WHERE status = 'open'"))?.c || 0
  );

  return NextResponse.json({ errors, grouped: byGroup, open_count: openCount, status });
}

/**
 * PATCH /api/admin/errors — resolve or reopen groups.
 *
 * Body: { ids: string[] } | { all: true }, plus { status: "resolved" | "open" }.
 * Resolving is a human judgement ("we fixed it"), so it is never automatic; the
 * logger reopens a resolved group if it fires again.
 */
export async function PATCH(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (user.role !== "admin") return NextResponse.json({ error: "Admins only" }, { status: 403 });

  const body = await req.json().catch(() => ({}));
  const nextStatus = body.status === "open" ? "open" : "resolved";
  const db = await getDb();

  if (body.all === true) {
    const res = await db.run("UPDATE error_events SET status = ? WHERE status = 'open'", nextStatus);
    await logAudit(user.id, `error.mass_${nextStatus}`, "error_events", "", `${res.changes} rows`);
    return NextResponse.json({ ok: true, updated: res.changes });
  }

  const ids = Array.isArray(body.ids)
    ? body.ids.map((v: unknown) => String(v || "")).filter((v: string) => v.length > 0 && v.length <= 64).slice(0, 200)
    : [];
  if (ids.length === 0) return NextResponse.json({ error: "No ids given" }, { status: 400 });

  let updated = 0;
  for (const id of ids) {
    const res = await db.run("UPDATE error_events SET status = ? WHERE id = ?", nextStatus, id);
    updated += res.changes;
  }
  await logAudit(user.id, `error.${nextStatus}`, "error_events", ids.slice(0, 10).join(","), `${updated} rows`);
  return NextResponse.json({ ok: true, updated });
}

/**
 * DELETE /api/admin/errors — clear the feed.
 *
 * A full wipe with no per-row delete: grouping means one row can stand for
 * thousands of occurrences, so "delete this one" is not a thing an operator can
 * reason about. If an error is still happening it comes straight back.
 */
export async function DELETE() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (user.role !== "admin") return NextResponse.json({ error: "Admins only" }, { status: 403 });

  const db = await getDb();
  const res = await db.run("DELETE FROM error_events");
  await logAudit(user.id, "error.clear", "error_events", "", `${res.changes} rows`);
  return NextResponse.json({ ok: true, cleared: res.changes });
}
