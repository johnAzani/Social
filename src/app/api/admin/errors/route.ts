import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

/**
 * GET /api/admin/errors — recent tracked errors for the admin console.
 * Admin-only; errors never expose themselves to ordinary users.
 */
export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (user.role !== "admin") return NextResponse.json({ error: "Admins only" }, { status: 403 });

  const limit = Math.min(100, Math.max(10, Number(new URL(req.url).searchParams.get("limit") || 50)));
  const db = await getDb();

  const errors = await db.all<{
    id: string;
    source: string;
    message: string;
    detail: string;
    method: string;
    path: string;
    user_id: string;
    created_at: number;
    hits: number;
  }>(
    `SELECT id, source, message, detail, method, path, user_id, created_at, hits
     FROM error_events
     ORDER BY created_at DESC
     LIMIT ?`,
    limit
  );

  // Grouping by message shows what is actually breaking vs. one-off noise.
  const byMessage = await db.all<{ message: string; count: number; last_seen: number }>(
    `SELECT message, COUNT(*) as count, MAX(created_at) as last_seen
     FROM error_events
     WHERE created_at > ?
     GROUP BY message
     ORDER BY count DESC
     LIMIT 20`,
    Date.now() - 7 * 24 * 60 * 60 * 1000
  );

  return NextResponse.json({ errors, grouped: byMessage });
}
